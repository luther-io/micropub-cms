import { randomBase64Url, sha256Hex } from "../crypto";
import type { Bindings } from "../env";
import { credentialKey } from "./credential";

const graph = "https://graph.threads.com";
const utf8 = new TextEncoder();
export const callbackPath = "/admin/threads/callback/";

export function threadsApp(env: Bindings) {
  const clientId = env.THREADS_APP_ID?.trim();
  const secret = env.THREADS_APP_SECRET?.trim();
  if (!clientId || !secret) return null;
  return { clientId, secret, redirectUri: new URL(callbackPath, env.SERVER_BASE_URL).href };
}

type App = NonNullable<ReturnType<typeof threadsApp>>;
export interface ThreadsConnection {
  instagram_stories: number;
  enabled: number;
  username: string;
  expires_at: number;
  revision: number;
}

export async function threadsConnection(env: Bindings, siteId: string) {
  if (!threadsApp(env)) return undefined;
  return env.DB.prepare(
    "SELECT username,expires_at,revision,enabled,instagram_stories FROM threads_accounts WHERE site_id=?",
  )
    .bind(siteId)
    .first<ThreadsConnection>();
}

const storyScope = "threads_share_to_instagram";

export async function authorizeThreads(
  env: Bindings,
  app: App,
  siteId: string,
  session: string,
  stories: boolean,
) {
  const state = randomBase64Url();
  await env.DB.prepare(`INSERT INTO threads_authorizations(site_id,state_hash,revision,expires_at)
    VALUES(?,?,COALESCE((SELECT revision FROM threads_accounts WHERE site_id=?),0),?)
    ON CONFLICT(site_id) DO UPDATE SET state_hash=excluded.state_hash,revision=excluded.revision,expires_at=excluded.expires_at`)
    .bind(siteId, await sha256Hex(`${session}:${state}`), siteId, Date.now() + 600000)
    .run();
  const params = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    scope: ["threads_basic", "threads_content_publish", ...(stories ? [storyScope] : [])].join(","),
    response_type: "code",
    state,
  });
  return `https://www.threads.com/oauth/authorize?${params}`;
}

export function consumeAuthorization(db: D1Database, session: string, state: string) {
  return sha256Hex(`${session}:${state}`).then((hash) =>
    db
      .prepare(`DELETE FROM threads_authorizations
    WHERE state_hash=? AND expires_at>? RETURNING site_id,revision`)
      .bind(hash, Date.now())
      .first<{ site_id: string; revision: number }>(),
  );
}

type Stage =
  | "code"
  | "exchange"
  | "refresh"
  | "profile"
  | "permissions"
  | "create"
  | "photo"
  | "carousel"
  | "status"
  | "publish"
  | "permalink";

export class ThreadsRequestError extends Error {
  readonly code?: number;
  readonly subcode?: number;
  constructor(
    readonly stage: Stage,
    readonly status?: number,
    code?: number,
    subcode?: number,
    readonly transient = false,
    /** Set when Meta did not answer in time, rather than refusing the connection. */
    readonly timeoutMs?: number,
  ) {
    const parts = ["failed", stage];
    for (const value of [status, code, subcode]) {
      if (!Number.isSafeInteger(value)) break;
      parts.push(String(value));
    }
    super(parts.join("-"));
    if (Number.isSafeInteger(code)) this.code = code;
    if (Number.isSafeInteger(subcode)) this.subcode = subcode;
  }
}

export async function request<T>(
  stage: Stage,
  path: string,
  init: RequestInit,
  timeoutMs = 10_000,
) {
  const timedOut = (error: unknown) => error instanceof Error && error.name === "TimeoutError";
  const response = await fetch(graph + path, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((error) => {
    throw new ThreadsRequestError(
      stage,
      undefined,
      undefined,
      undefined,
      false,
      timedOut(error) ? timeoutMs : undefined,
    );
  });
  const data = await response
    .json<{ error?: { code?: number; error_subcode?: number; is_transient?: boolean } }>()
    .catch((error) => {
      if (timedOut(error))
        throw new ThreadsRequestError(stage, undefined, undefined, undefined, false, timeoutMs);
      return null;
    });
  if (!response.ok || !data || data.error)
    throw new ThreadsRequestError(
      stage,
      response.status,
      data?.error?.code,
      data?.error?.error_subcode,
      data?.error?.is_transient,
    );
  return data as T;
}

async function profile(token: string) {
  const user = await request<{ id: string; username: string }>(
    "profile",
    "/v1.0/me?fields=id,username",
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (
    typeof user.id !== "string" ||
    !/^\d+$/.test(user.id) ||
    typeof user.username !== "string" ||
    !user.username.trim()
  )
    throw new ThreadsRequestError("profile");
  return user;
}

async function encryptToken(env: Bindings, siteId: string, accountId: string, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(accountId) },
    await credentialKey(env, siteId, "threads-access-token-v1"),
    utf8.encode(token),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function decryptToken(env: Bindings, siteId: string, accountId: string, stored: string) {
  const data = Uint8Array.from(atob(stored), (c) => c.charCodeAt(0));
  const token = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12), additionalData: utf8.encode(accountId) },
    await credentialKey(env, siteId, "threads-access-token-v1"),
    data.slice(12),
  );
  return new TextDecoder().decode(token);
}

async function longLivedToken(stage: "exchange" | "refresh", path: string) {
  const token = await request<{ access_token: string; expires_in: number }>(stage, path, {
    method: "GET",
  });
  if (!token.access_token || !Number.isSafeInteger(token.expires_in) || token.expires_in <= 0)
    throw new ThreadsRequestError(stage);
  return { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
}

export async function connectThreads(
  env: Bindings,
  app: App,
  siteId: string,
  revision: number,
  code: string,
) {
  const short = await request<{ access_token: string }>("code", "/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.secret,
      redirect_uri: app.redirectUri,
      grant_type: "authorization_code",
      code,
    }),
  });
  if (!short.access_token) throw new ThreadsRequestError("code");
  const query = new URLSearchParams({
    grant_type: "th_exchange_token",
    client_secret: app.secret,
    access_token: short.access_token,
  });
  const token = await longLivedToken("exchange", `/access_token?${query}`);
  const user = await profile(token.value);
  const stored = await encryptToken(env, siteId, user.id, token.value);
  const result =
    await env.DB.prepare(`INSERT INTO threads_accounts(site_id,account_id,username,encrypted_token,expires_at)
    VALUES(?,?,?,?,?) ON CONFLICT(site_id) DO UPDATE SET account_id=excluded.account_id,username=excluded.username,
    enabled=CASE WHEN account_id=excluded.account_id THEN enabled ELSE 0 END,
    instagram_stories=0,
    encrypted_token=excluded.encrypted_token,expires_at=excluded.expires_at,revision=revision+1 WHERE revision=?`)
      .bind(siteId, user.id, user.username, stored, token.expiresAt, revision)
      .run();
  return result.meta.changes > 0;
}

const day = 86_400_000;
const renewWithin = 30 * day;

// Renewal starts 30 days out, so this close to expiry it has failed for two weeks.
export function threadsRenewalFailing(expiresAt: number) {
  return expiresAt <= Date.now() + 14 * day;
}

/** Runs once a day from the five-minute cron, so a failing account is retried daily. */
export async function renewThreadsTokens(env: Bindings, scheduledTime: number) {
  if (scheduledTime % day >= 300_000 || !threadsApp(env)) return;
  const { results } = await env.DB.prepare(
    "SELECT site_id,account_id,encrypted_token FROM threads_accounts WHERE expires_at>? AND expires_at<=?",
  )
    .bind(Date.now(), Date.now() + renewWithin)
    .all<{ site_id: string; account_id: string; encrypted_token: string }>();
  for (const { site_id, account_id, encrypted_token } of results) {
    try {
      const query = new URLSearchParams({
        grant_type: "th_refresh_token",
        access_token: await decryptToken(env, site_id, account_id, encrypted_token),
      });
      const token = await longLivedToken("refresh", `/refresh_access_token?${query}`);
      // Match the old token so a reconnect wins. Keep the revision: the account
      // and its settings are unchanged, so queued posts and open forms stay valid.
      await env.DB.prepare(
        "UPDATE threads_accounts SET encrypted_token=?,expires_at=? WHERE site_id=? AND encrypted_token=?",
      )
        .bind(
          await encryptToken(env, site_id, account_id, token.value),
          token.expiresAt,
          site_id,
          encrypted_token,
        )
        .run();
    } catch (error) {
      console.error("Threads renewal failed", {
        siteId: site_id,
        reason: error instanceof ThreadsRequestError ? error.message : "failed",
      });
    }
  }
}

export async function threadsSession(env: Bindings, siteId: string, revision?: number) {
  if (!threadsApp(env)) return null;
  const account =
    await env.DB.prepare(`SELECT account_id,encrypted_token,revision,instagram_stories FROM threads_accounts
    WHERE site_id=? AND expires_at>? AND ((? IS NULL AND enabled=1) OR revision=?)`)
      .bind(siteId, Date.now(), revision ?? null, revision ?? null)
      .first<{
        account_id: string;
        encrypted_token: string;
        revision: number;
        instagram_stories: number;
      }>();
  if (!account) return null;
  const accessToken = await decryptToken(env, siteId, account.account_id, account.encrypted_token);
  const user = await profile(accessToken);
  if (user.id !== account.account_id) return null;
  return {
    ...user,
    token: accessToken,
    revision: account.revision,
    stories: Boolean(account.instagram_stories),
  };
}

export async function setThreadsEnabled(
  env: Bindings,
  siteId: string,
  revision: number,
  enabled: boolean,
  stories: boolean,
) {
  // Revoking just Story sharing must work even when Graph is unavailable.
  if (enabled && !stories) {
    const disabled = await env.DB.prepare(`UPDATE threads_accounts
      SET instagram_stories=0,revision=revision+1
      WHERE site_id=? AND revision=? AND enabled=1 AND instagram_stories=1`)
      .bind(siteId, revision)
      .run();
    if (disabled.meta.changes) return "saved";
  }
  if (enabled) {
    const session = await threadsSession(env, siteId, revision);
    const app = threadsApp(env);
    if (!session || !app) return "failed";
    // Meta permits user-token introspection only for testers. Use the app's
    // server-side credential for the caller, leaving the user token as input.
    const { data } = await request<{ data: { is_valid: boolean; scopes: string[] } }>(
      "permissions",
      `/debug_token?${new URLSearchParams({ input_token: session.token })}`,
      { headers: { Authorization: `Bearer TH|${app.clientId}|${app.secret}` } },
    );
    if (
      data?.is_valid !== true ||
      !Array.isArray(data.scopes) ||
      !data.scopes.includes("threads_content_publish")
    )
      return "failed-permissions";
    if (stories && !data.scopes.includes(storyScope)) return "failed-stories";
  }
  const result =
    await env.DB.prepare(`UPDATE threads_accounts SET enabled=?,instagram_stories=?,revision=revision+1
    WHERE site_id=? AND revision=? AND (?=0 OR expires_at>?)`)
      .bind(
        Number(enabled),
        Number(enabled && stories),
        siteId,
        revision,
        Number(enabled),
        Date.now(),
      )
      .run();
  return result.meta.changes ? "saved" : "failed-conflict";
}

export async function verifyThreads(env: Bindings, siteId: string, revision: number) {
  const user = await threadsSession(env, siteId, revision);
  if (!user) return false;
  const result = await env.DB.prepare(
    "UPDATE threads_accounts SET username=? WHERE site_id=? AND revision=?",
  )
    .bind(user.username, siteId, revision)
    .run();
  return result.meta.changes === 1;
}
