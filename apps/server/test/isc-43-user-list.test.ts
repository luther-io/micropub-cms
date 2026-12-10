import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

describe("server/ISC-43: the Super Admin's read-only instance user list", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  const setup = async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    const create = await app.fetch(
      new Request(`${BASE}/admin/sites`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "X-CSRF-Token": owner.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Garden",
          handle: "garden",
          site_url: "https://garden.example.com",
        }),
      }),
      testEnv,
    );
    expect(create.status).toBe(201);
    const users = new D1UserRepository(testEnv.DB);
    await users.createUserWithIdentity({
      username: "siteless",
      provider: "github",
      providerUserId: "2002",
    });
    return { app, owner };
  };

  it("server/ISC-43: lists every user with username, role, site count, joined, and last sign-in", async () => {
    const { app, owner } = await setup();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        "UPDATE users SET created_at = '2026-01-02T12:00:00.000Z' WHERE username = 'owner'",
      ),
      testEnv.DB.prepare(
        "UPDATE users SET created_at = '2026-02-03T12:00:00.000Z' WHERE username = 'siteless'",
      ),
      testEnv.DB.prepare("UPDATE sessions SET created_at = '2026-04-05T12:00:00.000Z'"),
      testEnv.DB.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
         SELECT 'older-session', id, 'older-session-hash', '2026-03-04T12:00:00.000Z', '2026-03-05T12:00:00.000Z'
         FROM users WHERE username = 'owner'`,
      ),
    ]);
    const res = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="settings-users-table"');
    expect(html).toContain(
      '<tr><td translate="no">owner</td><td>Super Admin</td><td>1</td><td>2026-01-02</td><td>2026-04-05</td></tr>',
    );
    expect(html).toContain(
      '<tr><td translate="no">siteless</td><td>User</td><td>0</td><td>2026-02-03</td><td>Not recorded</td></tr>',
    );
  });

  it("server/ISC-43: the user list is read-only", async () => {
    const { app, owner } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    const table = html.match(/<table\b[\s\S]*?<\/table>/)?.[0];
    expect(table).toBeDefined();
    expect(table).not.toContain("<input");
    expect(table).not.toContain("<button");
    expect(table).not.toContain("<form");
  });
});
