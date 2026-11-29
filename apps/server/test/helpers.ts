import type { Hono } from "hono";
import type { GitHubOAuthClient, GitHubUserProfile } from "../src/auth/github";
import type { Bindings } from "../src/env";

const TABLES_IN_DELETE_ORDER = [
  "posts",
  "auth_codes",
  "access_tokens",
  "sessions",
  "sites",
  "user_identities",
  "users",
];

/** Clear all application tables that currently exist in D1 so tests start clean. */
export async function resetDb(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all<{ name: string }>();
  const existing = new Set(results.map((r) => r.name));
  for (const table of TABLES_IN_DELETE_ORDER) {
    if (existing.has(table)) {
      await db.prepare(`DELETE FROM ${table}`).run();
    }
  }
}

export function createMockGitHubClient(
  usersByCode: Record<string, GitHubUserProfile>,
): GitHubOAuthClient {
  return {
    buildAuthorizeUrl({ clientId, redirectUri, state }): string {
      const url = new URL("https://github.example.test/login/oauth/authorize");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      return url.toString();
    },

    async exchangeCodeForUser({ code }): Promise<GitHubUserProfile> {
      const user = usersByCode[code];
      if (!user) {
        throw new Error(`Unexpected OAuth code: ${code}`);
      }
      return user;
    },
  };
}

export function parseCookieJar(
  res: Response,
  jar: Map<string, string> = new Map(),
): Map<string, string> {
  const headers =
    (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const rawList =
    headers.length > 0
      ? headers
      : [res.headers.get("set-cookie")].filter((v): v is string => Boolean(v));
  for (const line of rawList) {
    const firstPart = line.split(";")[0];
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const value = firstPart.slice(eqIdx + 1).trim();
    if (!value || line.toLowerCase().includes("max-age=0")) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return jar;
}

export function formatCookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/** Complete the mocked GitHub OAuth flow and return a Cookie header string for `/admin`. */
export async function loginViaMockGitHub(
  app: Hono<{ Bindings: Bindings }>,
  envBindings: Bindings,
  code = "owner-code",
  returnTo = "/admin",
): Promise<{
  status: number;
  cookieHeader: string;
  csrfToken: string;
  location: string | null;
  response: Response;
}> {
  const startRes = await app.fetch(
    new Request(`http://localhost:8787/auth/github?return_to=${encodeURIComponent(returnTo)}`),
    envBindings,
  );
  const jar = parseCookieJar(startRes);
  const authorizeLocation = startRes.headers.get("location");
  const state = authorizeLocation
    ? (new URL(authorizeLocation).searchParams.get("state") ?? "")
    : "";

  const callbackRes = await app.fetch(
    new Request(
      `http://localhost:8787/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
      {
        headers: {
          Cookie: formatCookieHeader(jar),
        },
      },
    ),
    envBindings,
  );
  parseCookieJar(callbackRes, jar);

  const cookieHeader = formatCookieHeader(jar);
  let csrfToken = "";
  if (callbackRes.status === 302 && cookieHeader.includes("mpub_session=")) {
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin", {
        headers: { Cookie: cookieHeader },
      }),
      envBindings,
    );
    if (adminRes.status === 200) {
      const html = await adminRes.text();
      csrfToken = html.match(/name="csrf_token"\s+value="([^"]+)"/)?.[1] ?? "";
    }
  }

  return {
    status: callbackRes.status,
    cookieHeader,
    csrfToken,
    location: callbackRes.headers.get("location"),
    response: callbackRes,
  };
}
