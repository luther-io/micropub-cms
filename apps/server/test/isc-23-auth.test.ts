import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sanitizeReturnTo, SESSION_COOKIE_NAME } from "../src/auth/session";
import { D1UserRepository } from "../src/auth/user-repo";
import { sha256Base64Url, sha256Hex, verifyPayload } from "../src/crypto";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-23: passwordless GitHub OAuth sign-in and user accounts", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("stores zero password columns in users table", async () => {
    const { results } = await testEnv.DB.prepare("PRAGMA table_info(users)").all<{
      name: string;
    }>();
    const columnNames = results.map((col) => col.name.toLowerCase());
    expect(columnNames).not.toContain("password");
    expect(columnNames).not.toContain("password_hash");
  });

  it("admin-ui/ISC-4: normal sign-in lands on Sites, claims ownership, and supports logout", async () => {
    const githubClient = createMockGitHubClient({
      "alice-code": { id: "1001", login: "alice", name: "Alice", email: "alice@example.com" },
      "bob-code": { id: "2002", login: "bob", name: "Bob", email: "bob@example.com" },
    });
    const app = createApp({ githubClient });

    // Unauthenticated /admin redirects to /login
    const unauthRes = await app.fetch(new Request("http://localhost:8787/admin"), testEnv);
    expect(unauthRes.status).toBe(302);
    expect(unauthRes.headers.get("location")).toBe("/login?return_to=%2Fadmin");

    // First login claims instance
    const aliceLogin = await loginViaMockGitHub(app, testEnv, "alice-code");
    expect(aliceLogin.status).toBe(302);
    expect(aliceLogin.location).toBe("/admin");
    expect(aliceLogin.cookieHeader).toContain("mpub_session=");

    // /admin sends signed-in users to Sites
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin", {
        headers: { Cookie: aliceLogin.cookieHeader },
      }),
      testEnv,
    );
    expect(adminRes.status).toBe(302);
    expect(adminRes.headers.get("location")).toBe("/admin/sites");
    const sites = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: aliceLogin.cookieHeader },
      }),
      testEnv,
    );
    expect(sites.status).toBe(200);
    expect(await sites.text()).toContain("<h1>Sites</h1>");

    // Second different GitHub user is rejected with 403 and no user row created
    const bobLogin = await loginViaMockGitHub(app, testEnv, "bob-code");
    expect(bobLogin.status).toBe(403);
    const countRow = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM users").first<{
      count: number;
    }>();
    expect(Number(countRow?.count)).toBe(1);

    // Logout without CSRF token is rejected with 403 and leaves session active
    const badLogoutRes = await app.fetch(
      new Request("http://localhost:8787/admin/logout", {
        method: "POST",
        headers: { Cookie: aliceLogin.cookieHeader },
      }),
      testEnv,
    );
    expect(badLogoutRes.status).toBe(403);

    // Logout with valid CSRF token clears session cookie and blocks /admin again
    const logoutRes = await app.fetch(
      new Request("http://localhost:8787/admin/logout", {
        method: "POST",
        headers: {
          Cookie: aliceLogin.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ csrf_token: aliceLogin.csrfToken }).toString(),
      }),
      testEnv,
    );
    expect(logoutRes.status).toBe(302);
    expect(logoutRes.headers.get("set-cookie")).toContain("mpub_session=;");

    const afterLogoutRes = await app.fetch(new Request("http://localhost:8787/admin"), testEnv);
    expect(afterLogoutRes.status).toBe(302);
  });

  it("enforces ALLOWED_GITHUB_USERS allowlist even on a fresh database", async () => {
    const githubClient = createMockGitHubClient({
      "alice-code": { id: "1001", login: "alice" },
      "bob-code": { id: "2002", login: "bob" },
    });
    const app = createApp({ githubClient });
    const restrictedEnv: Bindings = {
      ...testEnv,
      ALLOWED_GITHUB_USERS: "bob",
    };

    const rejected = await loginViaMockGitHub(app, restrictedEnv, "alice-code");
    expect(rejected.status).toBe(403);
    const countAfterReject = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM users").first<{
      count: number;
    }>();
    expect(Number(countAfterReject?.count)).toBe(0);

    // Empty allowlist fails closed even on localhost
    const emptyAllowlistEnv: Bindings = {
      ...testEnv,
      ALLOWED_GITHUB_USERS: "",
    };
    const emptyRes = await loginViaMockGitHub(app, emptyAllowlistEnv, "alice-code");
    expect(emptyRes.status).toBe(500);

    const allowed = await loginViaMockGitHub(app, restrictedEnv, "bob-code");
    expect(allowed.status).toBe(302);
    expect(allowed.location).toBe("/admin");
  });

  it("blocks backslash open redirects in return_to and enforces atomic single-owner creation", async () => {
    expect(sanitizeReturnTo("/\\evil.com")).toBe("/admin");
    expect(sanitizeReturnTo("//evil.com")).toBe("/admin");
    expect(sanitizeReturnTo("/admin/tokens?status=active")).toBe("/admin/tokens?status=active");

    const githubClient = createMockGitHubClient({
      "alice-code": { id: "1001", login: "alice" },
      "bob-code": { id: "2002", login: "bob" },
    });
    const app = createApp({ githubClient });
    const maliciousLogin = await loginViaMockGitHub(app, testEnv, "alice-code", "/\\evil.com");
    expect(maliciousLogin.status).toBe(302);
    expect(maliciousLogin.location).toBe("/admin");

    const userRepo = new D1UserRepository(testEnv.DB);
    const second = await userRepo.createInitialUserWithIdentity({
      username: "bob",
      provider: "github",
      providerUserId: "2002",
    });
    expect(second).toBeNull();
  });

  it("admin-ui/ISC-12: stores hashed D1 sessions, invalidates replayed cookies on logout/logout-all, sets no-store, and enforces token purpose", async () => {
    const githubClient = createMockGitHubClient({
      "alice-code": { id: "1001", login: "alice", name: "Alice" },
    });
    const app = createApp({ githubClient });

    const session1 = await loginViaMockGitHub(app, testEnv, "alice-code");
    const session2 = await loginViaMockGitHub(app, testEnv, "alice-code");

    // Admin responses set no-store headers and include Sign out all sessions
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: session1.cookieHeader },
      }),
      testEnv,
    );
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get("cache-control")).toBe("no-store");
    expect(adminRes.headers.get("pragma")).toBe("no-cache");
    expect(await adminRes.text()).toContain('action="/admin/logout-all"');

    // Sessions table stores SHA-256 hashes of the unwrapped sessionToken rather than plaintext
    const sessionRows = await testEnv.DB.prepare(
      "SELECT token_hash, revoked_at FROM sessions ORDER BY created_at ASC",
    ).all<{ token_hash: string; revoked_at: string | null }>();
    expect(sessionRows.results).toHaveLength(2);
    const cookieVal1 = session1.cookieHeader.replace(`${SESSION_COOKIE_NAME}=`, "");
    const cookieVal2 = session2.cookieHeader.replace(`${SESSION_COOKIE_NAME}=`, "");
    const payload1 = await verifyPayload<{
      purpose: string;
      sessionToken: string;
      exp?: number;
    }>(cookieVal1, testEnv.SESSION_SECRET);
    const payload2 = await verifyPayload<{
      purpose: string;
      sessionToken: string;
      exp?: number;
    }>(cookieVal2, testEnv.SESSION_SECRET);
    expect(payload1?.purpose).toBe("admin_session");
    expect(payload2?.purpose).toBe("admin_session");
    expect(payload1?.sessionToken).toBeTruthy();
    expect(payload2?.sessionToken).toBeTruthy();
    const expectedHash1 = await sha256Hex(payload1!.sessionToken);
    const expectedHash2 = await sha256Hex(payload2!.sessionToken);
    expect(new Set(sessionRows.results.map((row) => row.token_hash))).toEqual(
      new Set([expectedHash1, expectedHash2]),
    );
    for (const row of sessionRows.results) {
      expect(row.token_hash).not.toBe(payload1!.sessionToken);
      expect(row.token_hash).not.toBe(payload2!.sessionToken);
      expect(row.revoked_at).toBeNull();
    }

    // Admin CSRF token and IndieAuth consent CSRF token cannot be reused as mpub_session cookie
    const csrfAsCookieRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${session1.csrfToken}`,
          Accept: "application/json",
        },
      }),
      testEnv,
    );
    expect(csrfAsCookieRes.status).toBe(401);

    const site = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: session1.cookieHeader,
          "X-CSRF-Token": session1.csrfToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Garden", site_url: "https://garden.example.com" }),
      }),
      testEnv,
    );
    expect(site.status).toBe(201);
    const { site: garden } = (await site.json()) as { site: { id: string } };
    const minted = await app.fetch(
      new Request("http://localhost:8787/admin/sites/garden/tokens/", {
        method: "POST",
        headers: {
          Cookie: session1.cookieHeader,
          "X-CSRF-Token": session1.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Build", scopes: ["read"], site_id: garden.id }),
      }),
      testEnv,
    );
    expect(minted.status).toBe(201);
    const { token } = (await minted.json()) as { token: string };
    const challenge = await sha256Base64Url("purpose-separation-pkce-verifier-string");
    const consentPageRes = await app.fetch(
      new Request(
        `http://localhost:8787/sites/garden/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "purpose-check",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString()}`,
        { headers: { Cookie: session1.cookieHeader } },
      ),
      testEnv,
    );
    const consentCsrf = (await consentPageRes.text()).match(
      /name="csrf_token"\s+value="([^"]+)"/,
    )![1]!;
    const consentAsCookieRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${consentCsrf}`,
          Accept: "application/json",
        },
      }),
      testEnv,
    );
    expect(consentAsCookieRes.status).toBe(401);

    // Logging out session 1 revokes its D1 row so replaying session1 cookie fails
    const logout1Res = await app.fetch(
      new Request("http://localhost:8787/admin/logout", {
        method: "POST",
        headers: {
          Cookie: session1.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ csrf_token: session1.csrfToken }).toString(),
      }),
      testEnv,
    );
    expect(logout1Res.status).toBe(302);

    const replay1AdminRes = await app.fetch(
      new Request("http://localhost:8787/admin", {
        headers: { Cookie: session1.cookieHeader },
      }),
      testEnv,
    );
    expect(replay1AdminRes.status).toBe(302);

    const replay1JsonRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: session1.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(replay1JsonRes.status).toBe(401);

    // Open a third concurrent session so logout-all proves it revokes multiple active sessions
    const session3 = await loginViaMockGitHub(app, testEnv, "alice-code");
    const session3ActiveRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: session3.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(session3ActiveRes.status).toBe(200);

    // Session 2 and session 3 remain active until POST /admin/logout-all (which requires CSRF)
    const badLogoutAll = await app.fetch(
      new Request("http://localhost:8787/admin/logout-all", {
        method: "POST",
        headers: { Cookie: session2.cookieHeader },
      }),
      testEnv,
    );
    expect(badLogoutAll.status).toBe(403);

    const logoutAllRes = await app.fetch(
      new Request("http://localhost:8787/admin/logout-all", {
        method: "POST",
        headers: {
          Cookie: session2.cookieHeader,
          "X-CSRF-Token": session2.csrfToken,
          Accept: "application/json",
        },
      }),
      testEnv,
    );
    expect(logoutAllRes.status).toBe(200);
    expect(await logoutAllRes.json()).toEqual({ revoked: true });

    const usingToken = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      testEnv,
    );
    expect(usingToken.status).toBe(200);

    const replay2Res = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: session2.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(replay2Res.status).toBe(401);

    const replay3JsonRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: session3.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(replay3JsonRes.status).toBe(401);

    const replay3AdminRes = await app.fetch(
      new Request("http://localhost:8787/admin", {
        headers: { Cookie: session3.cookieHeader },
      }),
      testEnv,
    );
    expect(replay3AdminRes.status).toBe(302);
  });
});
