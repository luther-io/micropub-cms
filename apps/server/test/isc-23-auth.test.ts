import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sanitizeReturnTo } from "../src/auth/session";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("ISC-23: passwordless GitHub OAuth sign-in and user accounts", () => {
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

  it("claims ownership on first GitHub login, blocks second GitHub users, and supports logout", async () => {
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

    // /admin renders signed-in user
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin", {
        headers: { Cookie: aliceLogin.cookieHeader },
      }),
      testEnv,
    );
    expect(adminRes.status).toBe(200);
    expect(await adminRes.text()).toContain("Signed in as alice");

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
});
