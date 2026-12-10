import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

function jsonHeaders(cookieHeader: string, csrfToken: string): Record<string, string> {
  return {
    Cookie: cookieHeader,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

describe("server/ISC-33 & server/ISC-34: instance-wide unique, valid handles", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  const setup = async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    return { app, owner };
  };

  const createSite = (
    app: ReturnType<typeof createApp>,
    auth: { cookieHeader: string; csrfToken: string },
    payload: Record<string, unknown>,
  ) =>
    app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: jsonHeaders(auth.cookieHeader, auth.csrfToken),
        body: JSON.stringify(payload),
      }),
      testEnv,
    );

  it("server/ISC-33: rejects a handle another site already uses, naming it and keeping values", async () => {
    const { app, owner } = await setup();
    const first = await createSite(app, owner, {
      name: "Garden",
      handle: "garden",
      site_url: "https://garden.example.com",
    });
    expect(first.status).toBe(201);

    const second = await createSite(app, owner, {
      name: "Garden Again",
      handle: "garden",
      site_url: "https://garden-again.example.com",
    });
    expect(second.status).toBe(400);
    const body = (await second.json()) as { error_description: string };
    expect(body.error_description).toContain('Handle "garden" is already in use');

    // The form re-render keeps the submitted handle and name.
    const formRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: owner.csrfToken,
          name: "Garden Again",
          handle: "garden",
          site_url: "https://garden-again.example.com",
        }).toString(),
      }),
      testEnv,
    );
    expect(formRes.status).toBe(400);
    const html = await formRes.text();
    expect(html).toContain("already in use");
    expect(html).toContain('value="garden"');
    expect(html).toContain("Garden Again");
  });

  it("server/ISC-33: rejects a handle held by another user's site", async () => {
    const { app, owner } = await setup();
    // v1 signs in only the first user, so seed another user's site directly in D1.
    const now = new Date().toISOString();
    await testEnv.DB.prepare(
      "INSERT INTO users (id, username, created_at, updated_at) VALUES ('other-user', 'other', ?, ?)",
    )
      .bind(now, now)
      .run();
    await testEnv.DB.prepare(
      `INSERT INTO sites (id, user_id, slug, name, site_url, is_default, created_at, updated_at)
       VALUES ('other-site', 'other-user', 'garden', 'Other Garden', 'https://other.example.com', 1, ?, ?)`,
    )
      .bind(now, now)
      .run();

    const crossUser = await createSite(app, owner, {
      name: "My Garden",
      handle: "garden",
      site_url: "https://mine.example.com",
    });
    expect(crossUser.status).toBe(400);
    expect(((await crossUser.json()) as { error_description: string }).error_description).toContain(
      "already in use",
    );
  });

  it("server/ISC-33: concurrent creates of one handle yield exactly one site", async () => {
    const { app, owner } = await setup();
    const [a, b] = await Promise.all([
      createSite(app, owner, {
        name: "Race One",
        handle: "race-handle",
        site_url: "https://race-one.example.com",
      }),
      createSite(app, owner, {
        name: "Race Two",
        handle: "race-handle",
        site_url: "https://race-two.example.com",
      }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 400]);

    const count = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM sites WHERE slug = ?")
      .bind("race-handle")
      .first<{ count: number }>();
    expect(Number(count?.count)).toBe(1);
  });

  it("server/ISC-33: a D1 unique index enforces handle uniqueness", async () => {
    const index = await testEnv.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sites_slug_unique'",
    ).first();
    expect(index).not.toBeNull();
  });

  it("server/ISC-34: rejects handles that break a rule, naming the rule", async () => {
    const { app, owner } = await setup();
    const cases: Array<[string, string]> = [
      ["a", "2–40 characters"],
      ["x".repeat(41), "2–40 characters"],
      ["Garden", "lowercase letters, digits, and hyphens"],
      ["my site", "lowercase letters, digits, and hyphens"],
      ["gar_den", "lowercase letters, digits, and hyphens"],
      ["-garden", "start or end with a hyphen"],
      ["garden-", "start or end with a hyphen"],
      ["admin", 'Handle "admin" is reserved'],
      ["www", 'Handle "www" is reserved'],
    ];
    for (const [index, [handle, expected]] of cases.entries()) {
      const res = await createSite(app, owner, {
        name: "Rule Breaker",
        handle,
        site_url: `https://rule-${index}.example.com`,
      });
      expect(res.status, `handle ${handle}`).toBe(400);
      const body = (await res.json()) as { error_description: string };
      expect(body.error_description, `handle ${handle}`).toContain(expected);
    }

    const count = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM sites").first<{
      count: number;
    }>();
    expect(Number(count?.count)).toBe(0);
  });

  it("server/ISC-34: derives a valid handle from the name when none is submitted", async () => {
    const { app, owner } = await setup();
    const res = await createSite(app, owner, {
      name: "My Lovely Garden!",
      site_url: "https://lovely.example.com",
    });
    expect(res.status).toBe(201);
    const { site } = (await res.json()) as { site: { slug: string } };
    expect(site.slug).toBe("my-lovely-garden");
  });

  it("server/ISC-34: the add-site form offers a handle field", async () => {
    const { app, owner } = await setup();
    const page = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    const html = await page.text();
    expect(html).toContain('name="handle"');
    expect(html).toContain('id="new-site-handle"');
  });
});
