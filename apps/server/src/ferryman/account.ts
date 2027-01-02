import { z } from "zod";
import { sha256Hex } from "../crypto";
import type { Bindings } from "../env";

const text = new TextEncoder();
const connections = z.object({
  platforms: z.array(
    z.object({
      platform: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
      connected: z.boolean(),
      username: z.string().nullish(),
      accounts: z.array(z.object({ id: z.string(), isPrimary: z.boolean().optional() })).nullish(),
    }),
  ),
});

// Derive a separate encryption key for each owner. Rotating SESSION_SECRET requires reconnecting.
async function accountKey(secret: string, userId: string) {
  const base = await crypto.subtle.importKey("raw", text.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: text.encode(userId),
      info: text.encode("ferryman-key-v1"),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(secret: string, userId: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await accountKey(secret, userId),
    text.encode(value),
  );
  const sealed = new Uint8Array(iv.length + encrypted.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(encrypted), iv.length);
  return sealed.buffer;
}

export async function savedKey(env: Bindings, userId: string, revision: string) {
  const row = await env.DB.prepare(
    "SELECT encrypted_key FROM ferryman_accounts WHERE user_id=? AND revision=?",
  )
    .bind(userId, revision)
    .first<{ encrypted_key: number[] }>();
  if (!row) return null;
  const sealed = new Uint8Array(row.encrypted_key);
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.slice(0, 12) },
    await accountKey(env.SESSION_SECRET, userId),
    sealed.slice(12),
  );
  return new TextDecoder().decode(bytes);
}

export type FerrymanSettings = { networks: string[]; dryRun: boolean; revision: string };

export async function settings(db: D1Database, userId: string): Promise<FerrymanSettings | null> {
  const row = await db
    .prepare("SELECT networks,dry_run,revision FROM ferryman_accounts WHERE user_id=?")
    .bind(userId)
    .first<{ networks: string; dry_run: number; revision: string }>();
  return (
    row && {
      networks: JSON.parse(row.networks) as string[],
      dryRun: row.dry_run !== 0,
      revision: row.revision,
    }
  );
}

export async function discover(key: string) {
  const response = await fetch("https://ferryman.io/api/v1/connections", {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Could not verify Ferryman connection.");
  }
  const { platforms } = connections.parse(await boundedJson(response));
  const active = platforms.filter((p) => p.connected);
  const networks = [...new Set(active.map((p) => p.platform))];
  const identities = active
    .map((p) => {
      const primary =
        p.accounts?.find((a) => a.isPrimary) ??
        (p.accounts?.length === 1 ? p.accounts[0] : undefined);
      return JSON.stringify([p.platform, primary?.id ?? p.username ?? null]);
    })
    .sort();
  return { networks, destinations: await sha256Hex(JSON.stringify(identities)) };
}

export async function boundedJson(response: Response) {
  if (!response.body) throw new Error("Missing response.");
  let size = 0;
  const bounded = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > 256 * 1024) throw new Error("Connection list too large.");
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(bounded).json();
}

export async function connect(env: Bindings, userId: string, key: string) {
  if (!/^[!-~]{1,512}$/.test(key)) return false;
  const result = await discover(key).catch(() => null);
  if (!result) return false;
  const encrypted = await seal(env.SESSION_SECRET, userId, key);
  await env.DB.prepare(`INSERT INTO ferryman_accounts (user_id, encrypted_key, networks, revision,destinations)
    VALUES (?, ?, ?, ?,?) ON CONFLICT(user_id) DO UPDATE SET encrypted_key=excluded.encrypted_key,
    destinations=excluded.destinations,
    networks=excluded.networks, dry_run=1, revision=excluded.revision`)
    .bind(
      userId,
      encrypted,
      JSON.stringify(result.networks),
      crypto.randomUUID(),
      result.destinations,
    )
    .run();
  return true;
}

export async function refresh(env: Bindings, userId: string, revision: string) {
  const key = await savedKey(env, userId, revision);
  if (!key) return false;
  const found = await discover(key).catch(() => null);
  if (!found) return false;
  const result = await env.DB.prepare(
    `UPDATE ferryman_accounts SET networks=?,revision=CASE WHEN destinations IS ? THEN revision ELSE ? END,
    destinations=? WHERE user_id=? AND revision=?`,
  )
    .bind(
      JSON.stringify(found.networks),
      found.destinations,
      crypto.randomUUID(),
      found.destinations,
      userId,
      revision,
    )
    .run();
  return result.meta.changes === 1;
}

export async function changeDryRun(
  db: D1Database,
  userId: string,
  revision: string,
  dryRun: boolean,
) {
  const result = await db
    .prepare(`UPDATE ferryman_accounts SET dry_run=?,revision=? WHERE user_id=? AND revision=?
      AND (?=1 OR destinations IS NOT NULL)`)
    .bind(dryRun ? 1 : 0, crypto.randomUUID(), userId, revision, dryRun ? 1 : 0)
    .run();
  return result.meta.changes === 1;
}
