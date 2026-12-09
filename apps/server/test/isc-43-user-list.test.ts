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
    await app.fetch(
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
    const res = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("owner");
    expect(html).toContain("Super Admin");
    expect(html).toContain("siteless");
    expect(html).toContain("User");
    // The user with no sessions has no recorded sign-in.
    expect(html).toContain("Not recorded");
    // A sign-in happened for the owner, so today's date appears (joined / last sign-in).
    expect(html).toContain(new Date().toISOString().slice(0, 10));
  });

  it("server/ISC-43: the user list is read-only", async () => {
    const { app, owner } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
    expect(table).not.toContain("<input");
    expect(table).not.toContain("<button");
    expect(table).not.toContain("<form");
  });
});
