import type { Bindings } from "../env";

export interface Connection {
  handle: string;
  enabled: number;
  revision: number;
}

export function connection(db: D1Database, siteId: string) {
  return db
    .prepare("SELECT handle, enabled, revision FROM bluesky_accounts WHERE site_id = ?")
    .bind(siteId)
    .first<Connection>();
}

const utf8 = new TextEncoder();

async function passwordKey(env: Bindings, siteId: string) {
  const secret = await crypto.subtle.importKey(
    "raw",
    utf8.encode(env.SESSION_SECRET.trim()),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8.encode(siteId),
      info: utf8.encode("bluesky-app-password-v1"),
    },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function login(identifier: string, password: string) {
  const response = await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (!response.ok) throw new Error("Bluesky login failed");
  const session = await response.json<{ did: string; accessJwt: string; handle: string }>();
  if (!session.accessJwt || !session.did?.startsWith("did:") || !session.handle)
    throw new Error("Invalid Bluesky session");
  return session;
}

export async function saveConnection(env: Bindings, siteId: string, form: Record<string, unknown>) {
  const handle = String(form.handle ?? "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
  const password = String(form.app_password ?? "").trim();
  const enabled = form.enabled === "1" ? 1 : 0;
  const revision = Number(form.revision);
  const current = await connection(env.DB, siteId);
  const stale = "Syndication settings changed. Reload and try again.";
  if (revision !== (current?.revision ?? 0)) return stale;
  if (!password) {
    if (!current || current.handle !== handle) return "Enter a Bluesky handle and app password.";
    const result = await env.DB.prepare(
      "UPDATE bluesky_accounts SET enabled=?,revision=revision+1 WHERE site_id=? AND revision=?",
    )
      .bind(enabled, siteId, revision)
      .run();
    return result.meta.changes ? null : stale;
  }
  if (!/^[a-z0-9.-]{3,253}$/.test(handle) || !handle.includes(".") || password.length > 256)
    return "Enter a valid Bluesky handle and app password.";
  const session = await login(handle, password).catch(() => null);
  if (!session) return "Could not sign in to Bluesky. Check your handle and app password.";
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(session.did) },
    await passwordKey(env, siteId),
    utf8.encode(password),
  );
  const stored = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
  const result =
    await env.DB.prepare(`INSERT INTO bluesky_accounts(site_id,handle,did,encrypted_password,enabled)
    VALUES (?,?,?,?,?) ON CONFLICT(site_id) DO UPDATE SET handle=excluded.handle,did=excluded.did,
    encrypted_password=excluded.encrypted_password,enabled=excluded.enabled,revision=revision+1 WHERE revision=?`)
      .bind(siteId, session.handle, session.did, stored, enabled, revision)
      .run();
  return result.meta.changes ? null : stale;
}

export async function activeSession(env: Bindings, siteId: string, verifyOnly = false) {
  const account = await env.DB.prepare(
    "SELECT did,encrypted_password,revision FROM bluesky_accounts WHERE site_id=? AND (enabled=1 OR ?=1)",
  )
    .bind(siteId, verifyOnly ? 1 : 0)
    .first<{ did: string; encrypted_password: string; revision: number }>();
  if (!account) return null;
  const data = Uint8Array.from(atob(account.encrypted_password), (char) => char.charCodeAt(0));
  const password = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12), additionalData: utf8.encode(account.did) },
    await passwordKey(env, siteId),
    data.slice(12),
  );
  const session = await login(account.did, new TextDecoder().decode(password));
  if (session.did !== account.did) throw new Error("Bluesky account changed");
  return { ...session, revision: account.revision };
}

export async function verifyConnection(
  env: Bindings,
  siteId: string,
  form: Record<string, unknown>,
) {
  const current = await connection(env.DB, siteId);
  if (!current || current.revision !== Number(form.revision))
    return "Syndication settings changed. Reload and try again.";
  if (
    form.app_password ||
    form.handle !== current.handle ||
    (form.enabled === "1") !== Boolean(current.enabled)
  ) {
    return "Save your changes first. Saving a new app password also verifies it with Bluesky.";
  }
  const session = await activeSession(env, siteId, true).catch(() => null);
  if (!session)
    return "Could not verify the saved Bluesky connection. Try again or enter a new app password.";
  if (session.handle !== current.handle)
    return "Your Bluesky handle has changed. Save your current handle and app password.";
  return null;
}
