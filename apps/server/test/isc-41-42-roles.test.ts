import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1SessionRepository } from "../src/auth/session-repo";
import { signPayload } from "../src/crypto";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

/** Sign in a seeded user by crafting the same session cookie the OAuth callback sets. */
async function sessionCookieFor(userId: string): Promise<string> {
  const sessions = new D1SessionRepository(testEnv.DB);
  const { token } = await sessions.createSession({ userId, ttlSeconds: 3600 });
  const value = await signPayload(
    {
      purpose: "admin_session",
      sessionToken: token,
      userId,
      exp: Date.now() + 3600 * 1000,
    },
    testEnv.SESSION_SECRET,
  );
  return `mpub_session=${value}`;
}

describe("server/ISC-41 & server/ISC-42: Super Admin role and instance Settings access", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("server/ISC-41: the first user is super_admin and every later user is user", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    await loginViaMockGitHub(app, testEnv, "owner-code");
    const users = new D1UserRepository(testEnv.DB);
    const owner = await users.findByIdentity("github", "1001");
    expect(owner?.role).toBe("super_admin");

    const later = await users.createUserWithIdentity({
      username: "later",
      provider: "github",
      providerUserId: "2002",
    });
    expect(later.role).toBe("user");
  });

  it("server/ISC-41: concurrent first sign-ins create exactly one super_admin", async () => {
    const users = new D1UserRepository(testEnv.DB);
    const [a, b] = await Promise.all([
      users.createInitialUserWithIdentity({
        username: "first",
        provider: "github",
        providerUserId: "1",
      }),
      users.createInitialUserWithIdentity({
        username: "also-first",
        provider: "github",
        providerUserId: "2",
      }),
    ]);
    const created = [a, b].filter((u): u is NonNullable<typeof u> => u !== null);
    expect(created).toHaveLength(1);
    expect(created[0]!.role).toBe("super_admin");
    expect(await users.countUsers()).toBe(1);
  });

  it("server/ISC-41: a user created during a rollout without a role regains a Super Admin", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const now = new Date().toISOString();
    // Reproduce an older Worker inserting the first user while migrations run:
    // no role is set, so the column default ('user') applies.
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        "INSERT INTO users (id, username, created_at, updated_at) VALUES ('rollout', 'owner', ?, ?)",
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT INTO user_identities (id, user_id, provider, provider_user_id, provider_username, created_at)
         VALUES ('rollout-id', 'rollout', 'github', '1001', 'owner', ?)`,
      ).bind(now),
    ]);

    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    const users = new D1UserRepository(testEnv.DB);
    expect((await users.findByIdentity("github", "1001"))?.role).toBe("super_admin");
    const settings = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(settings.status).toBe(200);
  });

  it("server/ISC-42: the Super Admin sees Settings and can open it", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");

    const overview = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(await overview.text()).toContain('href="/admin/settings/"');

    const settings = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(settings.status).toBe(200);
    expect(await settings.text()).toContain("Settings");
  });

  it("server/ISC-42: a plain user gets 404 and no Settings nav item", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    await loginViaMockGitHub(app, testEnv, "owner-code");
    const users = new D1UserRepository(testEnv.DB);
    const plain = await users.createUserWithIdentity({
      username: "plain",
      provider: "github",
      providerUserId: "2002",
    });
    const cookie = await sessionCookieFor(plain.id);

    const settings = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: cookie } }),
      testEnv,
    );
    expect(settings.status).toBe(404);

    const overview = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: cookie } }),
      testEnv,
    );
    expect(overview.status).toBe(200);
    const sitesHtml = await overview.text();
    expect(sitesHtml).not.toContain('href="/admin/settings/"');
    expect(sitesHtml).toContain('action="/admin/logout-all"');
  });
});
