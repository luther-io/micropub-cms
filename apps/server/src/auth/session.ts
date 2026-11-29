import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { signPayload, verifyPayload } from "../crypto";
import type { AppConfig, Bindings } from "../env";
import { parseConfig } from "../env";
import { D1SessionRepository } from "./session-repo";
import { D1UserRepository, type UserRecord } from "./user-repo";
import { renderHtmlPage } from "../ui/html";

export const SESSION_COOKIE_NAME = "mpub_session";
export const OAUTH_STATE_COOKIE_NAME = "mpub_oauth_state";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const OAUTH_STATE_TTL_SECONDS = 60 * 10;
const ADMIN_CSRF_TTL_SECONDS = 60 * 60 * 12;

interface SessionPayload {
  purpose: "admin_session";
  sessionToken: string;
  userId: string;
  exp: number;
}

interface OAuthStatePayload {
  purpose: "oauth_state";
  state: string;
  returnTo: string;
  exp: number;
}

interface AdminCsrfPayload {
  purpose: "admin_csrf";
  userId: string;
  exp: number;
}

export interface SessionVariables {
  sessionUser: UserRecord;
}

export function sanitizeReturnTo(raw: string | undefined): string {
  if (
    !raw ||
    raw.trim() !== raw ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\")
  ) {
    return "/admin";
  }
  try {
    const parsed = new URL(raw, "https://local.invalid");
    if (parsed.origin !== "https://local.invalid") {
      return "/admin";
    }
    return raw;
  } catch {
    return "/admin";
  }
}

export async function setSessionCookie<E extends { Bindings: Bindings }>(
  c: Context<E>,
  userId: string,
  config: AppConfig,
): Promise<void> {
  const sessionRepo = new D1SessionRepository(c.env.DB);
  const { token: sessionToken } = await sessionRepo.createSession({
    userId,
    ttlSeconds: SESSION_TTL_SECONDS,
  });
  const token = await signPayload<SessionPayload>(
    {
      purpose: "admin_session",
      sessionToken,
      userId,
      exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    },
    config.sessionSecret,
  );
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: config.isHttps,
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context, config: AppConfig): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: "/",
    secure: config.isHttps,
    sameSite: "Lax",
  });
}

export async function revokeCurrentSession<E extends { Bindings: Bindings }>(
  c: Context<E>,
  config: AppConfig,
): Promise<void> {
  const raw = getCookie(c, SESSION_COOKIE_NAME);
  if (raw) {
    const payload = await verifyPayload<SessionPayload>(raw, config.sessionSecret);
    if (payload?.purpose === "admin_session" && payload.sessionToken) {
      await new D1SessionRepository(c.env.DB).revokeByToken(payload.sessionToken);
    }
  }
  clearSessionCookie(c, config);
}

export async function setOAuthStateCookie(
  c: Context,
  state: string,
  returnTo: string,
  config: AppConfig,
): Promise<void> {
  const signed = await signPayload<OAuthStatePayload>(
    {
      purpose: "oauth_state",
      state,
      returnTo: sanitizeReturnTo(returnTo),
      exp: Date.now() + OAUTH_STATE_TTL_SECONDS * 1000,
    },
    config.sessionSecret,
  );
  setCookie(c, OAUTH_STATE_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: config.isHttps,
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });
}

export async function readAndClearOAuthStateCookie(
  c: Context,
  config: AppConfig,
): Promise<OAuthStatePayload | null> {
  const raw = getCookie(c, OAUTH_STATE_COOKIE_NAME);
  deleteCookie(c, OAUTH_STATE_COOKIE_NAME, {
    path: "/",
    secure: config.isHttps,
    sameSite: "Lax",
  });
  if (!raw) return null;
  const payload = await verifyPayload<OAuthStatePayload>(raw, config.sessionSecret);
  if (!payload || payload.purpose !== "oauth_state") return null;
  return payload;
}

export async function getSessionUser<E extends { Bindings: Bindings }>(
  c: Context<E>,
  config: AppConfig,
): Promise<UserRecord | null> {
  const raw = getCookie(c, SESSION_COOKIE_NAME);
  if (!raw) return null;
  const payload = await verifyPayload<SessionPayload>(raw, config.sessionSecret);
  if (!payload || payload.purpose !== "admin_session" || !payload.userId || !payload.sessionToken) {
    return null;
  }

  const sessionRepo = new D1SessionRepository(c.env.DB);
  const session = await sessionRepo.findActiveByToken(payload.sessionToken);
  if (!session || session.userId !== payload.userId) return null;

  const repo = new D1UserRepository(c.env.DB);
  return repo.findById(session.userId);
}

export function prefersJson(c: Context): boolean {
  const accept = c.req.header("Accept") ?? "";
  return accept.includes("application/json");
}

export const requireAdminSession: MiddlewareHandler<{
  Bindings: Bindings;
  Variables: SessionVariables;
}> = async (c, next) => {
  const config = parseConfig(c.env);
  const user = await getSessionUser(c, config);
  if (!user) {
    if (prefersJson(c)) {
      return c.json({ error: "unauthorized", error_description: "Admin sign-in required" }, 401);
    }
    const url = new URL(c.req.url);
    const returnTo = `${url.pathname}${url.search}`;
    return c.redirect(`/login?return_to=${encodeURIComponent(returnTo)}`, 302);
  }
  c.set("sessionUser", user);
  return next();
};

export async function createAdminCsrfToken(userId: string, config: AppConfig): Promise<string> {
  return signPayload<AdminCsrfPayload>(
    {
      purpose: "admin_csrf",
      userId,
      exp: Date.now() + ADMIN_CSRF_TTL_SECONDS * 1000,
    },
    config.sessionSecret,
  );
}

export async function verifyAdminCsrfToken(
  token: string | undefined,
  userId: string,
  config: AppConfig,
): Promise<boolean> {
  if (!token) return false;
  const payload = await verifyPayload<AdminCsrfPayload>(token, config.sessionSecret);
  return Boolean(payload && payload.purpose === "admin_csrf" && payload.userId === userId);
}

export async function extractAdminCsrfToken(c: Context): Promise<string | undefined> {
  const headerToken = c.req.header("X-CSRF-Token")?.trim();
  if (headerToken) return headerToken;

  const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(await c.req.raw.clone().text());
      return params.get("csrf_token")?.trim() || undefined;
    }
    if (contentType.includes("multipart/form-data")) {
      const fd = await c.req.raw.clone().formData();
      const val = fd.get("csrf_token");
      return typeof val === "string" ? val.trim() || undefined : undefined;
    }
    if (contentType.includes("application/json")) {
      const json = (await c.req.raw.clone().json()) as { csrf_token?: unknown };
      return typeof json?.csrf_token === "string" ? json.csrf_token.trim() || undefined : undefined;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function adminCsrfForbiddenResponse(c: Context): Response {
  const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
  if (prefersJson(c) || contentType.includes("application/json") || c.req.method === "DELETE") {
    return c.json(
      { error: "invalid_request", error_description: "Invalid or missing CSRF token" },
      403,
    );
  }
  return c.html(
    renderHtmlPage(
      "Forbidden",
      '<h1>Forbidden</h1><p>Invalid or expired CSRF token. Return to <a href="/admin">Admin</a> and try again.</p>',
    ),
    403,
  );
}

export const noStoreHeaders: MiddlewareHandler = async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
  await next();
};

export const requireAdminCsrf: MiddlewareHandler<{
  Bindings: Bindings;
  Variables: SessionVariables;
}> = async (c, next) => {
  const config = parseConfig(c.env);
  const user = c.get("sessionUser");
  const token = await extractAdminCsrfToken(c);
  if (!(await verifyAdminCsrfToken(token, user.id, config))) {
    return adminCsrfForbiddenResponse(c);
  }
  return next();
};
