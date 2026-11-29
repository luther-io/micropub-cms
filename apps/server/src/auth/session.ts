import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { signPayload, verifyPayload } from "../crypto";
import type { AppConfig, Bindings } from "../env";
import { parseConfig } from "../env";
import { D1UserRepository, type UserRecord } from "./user-repo";

export const SESSION_COOKIE_NAME = "mpub_session";
export const OAUTH_STATE_COOKIE_NAME = "mpub_oauth_state";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const OAUTH_STATE_TTL_SECONDS = 60 * 10;

interface SessionPayload {
  userId: string;
  exp: number;
}

interface OAuthStatePayload {
  state: string;
  returnTo: string;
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

export async function setSessionCookie(
  c: Context,
  userId: string,
  config: AppConfig,
): Promise<void> {
  const token = await signPayload<SessionPayload>(
    { userId, exp: Date.now() + SESSION_TTL_SECONDS * 1000 },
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

export async function setOAuthStateCookie(
  c: Context,
  state: string,
  returnTo: string,
  config: AppConfig,
): Promise<void> {
  const signed = await signPayload<OAuthStatePayload>(
    {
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
  return verifyPayload<OAuthStatePayload>(raw, config.sessionSecret);
}

export async function getSessionUser<E extends { Bindings: Bindings }>(
  c: Context<E>,
  config: AppConfig,
): Promise<UserRecord | null> {
  const raw = getCookie(c, SESSION_COOKIE_NAME);
  if (!raw) return null;
  const payload = await verifyPayload<SessionPayload>(raw, config.sessionSecret);
  if (!payload?.userId) return null;

  const repo = new D1UserRepository(c.env.DB);
  return repo.findById(payload.userId);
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
