import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getAppConfig, type AppEnv } from "../context";
import type { NoticeKey } from "../ui";
import { sanitizeReturnTo } from "./session";

/** Short-lived cookies for details that would otherwise clutter admin URLs. */
const NOTICE_COOKIE = "mpub_notice";
const RETURN_TO_COOKIE = "mpub_return_to";
const LIST_COOKIE = "mpub_list";

const options = (c: Context<AppEnv>) =>
  ({
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: getAppConfig(c).isHttps,
  }) as const;

/** Save the banner the next admin page shows, with any details that page needs. */
export function setNotice(
  c: Context<AppEnv>,
  notice: NoticeKey,
  details: Record<string, string> = {},
): void {
  const value = new URLSearchParams({ ...details, notice }).toString();
  setCookie(c, NOTICE_COOKIE, value, { ...options(c), maxAge: 60 });
}

/** Read the saved banner once. */
export function takeNotice(c: Context<AppEnv>): URLSearchParams {
  const value = getCookie(c, NOTICE_COOKIE);
  if (value) deleteCookie(c, NOTICE_COOKIE, options(c));
  return new URLSearchParams(value);
}

/** Send a signed-out browser to sign in, then back to the page it asked for. */
export function redirectToLogin(c: Context<AppEnv>): Response {
  const { pathname, search } = new URL(c.req.url);
  setCookie(c, RETURN_TO_COOKIE, `${pathname}${search}`, { ...options(c), maxAge: 60 * 10 });
  return c.redirect("/login", 302);
}

export function takeReturnTo(c: Context<AppEnv>): string {
  const value = getCookie(c, RETURN_TO_COOKIE);
  if (value) deleteCookie(c, RETURN_TO_COOKIE, options(c));
  return sanitizeReturnTo(value);
}

/** Remember the list page being shown, so the pages below it can link back. */
export function rememberList(c: Context<AppEnv>, path: string): void {
  setCookie(c, LIST_COOKIE, path, options(c));
}

/** The page of this list that was last shown, or its first page. */
export function lastListPage(c: Context<AppEnv>, listPath: string): string {
  const path = getCookie(c, LIST_COOKIE);
  return path?.startsWith(listPath) && /^page\/\d+\/$/.test(path.slice(listPath.length))
    ? path
    : listPath;
}
