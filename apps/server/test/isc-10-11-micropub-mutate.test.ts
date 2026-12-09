import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-10 & server/ISC-11: Micropub update, soft-delete, and undelete", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seedApp() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Main", site_url: "https://main.example.com" }),
      }),
      testEnv,
    );
    const siteId = ((await siteRes.json()) as { site: { id: string } }).site.id;

    const fullToken = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": csrfToken,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              name: "OutPost",
              scopes: "create update delete read draft",
              site_id: siteId,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const createOnlyToken = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": csrfToken,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ name: "CreateOnly", scopes: "create read", site_id: siteId }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const createRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            name: ["Original Title"],
            summary: ["Original summary"],
            content: ["Original body"],
            category: ["alpha", "beta"],
            "post-status": ["draft"],
            "mp-slug": ["original-slug"],
          },
        }),
      }),
      testEnv,
    );
    const postUrl = createRes.headers.get("location")!;
    return { app, fullToken, createOnlyToken, postUrl };
  }

  it("server/ISC-10: applies replace/add/delete updates and draft-to-published transitions while keeping slug and URL immutable", async () => {
    const { app, fullToken, createOnlyToken, postUrl } = await seedApp();

    const beforeRes = await app.fetch(
      new Request(`http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postUrl)}`, {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    const before = (await beforeRes.json()) as { properties: Record<string, unknown[]> };
    const initialUpdated = String(before.properties.updated![0]);

    // Update without update scope fails 403
    const forbiddenRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${createOnlyToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", url: postUrl, replace: { name: ["Nope"] } }),
      }),
      testEnv,
    );
    expect(forbiddenRes.status).toBe(403);

    // Apply replace, add, and delete (both object & array forms) + publish draft + attempt mp-slug change
    const updateRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: postUrl,
          replace: {
            name: ["Completely New Title"],
            content: ["Updated **markdown** body"],
            "post-status": ["published"],
            "mp-slug": ["should-be-ignored"],
          },
          add: {
            category: ["gamma"],
          },
          delete: {
            category: ["alpha"],
          },
        }),
      }),
      testEnv,
    );
    expect(updateRes.status).toBe(200);

    // Also delete summary via array form
    const clearSummaryRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: postUrl,
          delete: ["summary"],
        }),
      }),
      testEnv,
    );
    expect(clearSummaryRes.status).toBe(200);

    const afterRes = await app.fetch(
      new Request(`http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postUrl)}`, {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    const after = (await afterRes.json()) as { properties: Record<string, unknown[]> };
    expect(after.properties.url).toEqual([postUrl]);
    expect(after.properties["mp-slug"]).toEqual(["original-slug"]);
    expect(after.properties.name).toEqual(["Completely New Title"]);
    expect(after.properties.content).toEqual(["Updated **markdown** body"]);
    expect(after.properties["post-status"]).toEqual(["published"]);
    expect(after.properties.category).toEqual(["beta", "gamma"]);
    expect(after.properties.summary).toBeUndefined();
    expect(Date.parse(String(after.properties.updated![0]))).toBeGreaterThan(
      Date.parse(initialUpdated),
    );

    // Now visible in default published q=source list
    const listRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=source", {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    const listJson = (await listRes.json()) as { items: unknown[] };
    expect(listJson.items).toHaveLength(1);
  });

  it("server/ISC-11: soft-deletes posts (retaining R2 media) and restores them via undelete", async () => {
    const { app, fullToken, postUrl } = await seedApp();

    // Put a dummy object in R2 to confirm delete never removes R2 objects
    await testEnv.MEDIA.put("main/2026/11/sample.jpg", new Uint8Array([1, 2, 3]));

    // Soft-delete via form-urlencoded
    const deleteRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ action: "delete", url: postUrl }).toString(),
      }),
      testEnv,
    );
    expect(deleteRes.status).toBe(200);

    // Hidden from q=source, single lookup, and q=category
    const listAfterDelete = (await (
      await app.fetch(
        new Request("http://localhost:8787/micropub?q=source&include_drafts=true", {
          headers: { Authorization: `Bearer ${fullToken}` },
        }),
        testEnv,
      )
    ).json()) as { items: unknown[] };
    expect(listAfterDelete.items).toHaveLength(0);

    const singleAfterDelete = await app.fetch(
      new Request(`http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postUrl)}`, {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    expect(singleAfterDelete.status).toBe(404);

    const catAfterDelete = (await (
      await app.fetch(
        new Request("http://localhost:8787/micropub?q=category", {
          headers: { Authorization: `Bearer ${fullToken}` },
        }),
        testEnv,
      )
    ).json()) as { categories: string[] };
    expect(catAfterDelete.categories).toEqual([]);

    // Row still exists in D1 with deleted_at set, and R2 media still exists
    const row = await testEnv.DB.prepare("SELECT deleted_at FROM posts WHERE canonical_url = ?")
      .bind(postUrl)
      .first<{ deleted_at: string | null }>();
    expect(row?.deleted_at).toBeTruthy();
    expect(await testEnv.MEDIA.get("main/2026/11/sample.jpg")).not.toBeNull();

    // Undelete via JSON
    const undeleteRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undelete", url: postUrl }),
      }),
      testEnv,
    );
    expect(undeleteRes.status).toBe(200);

    const singleAfterUndelete = await app.fetch(
      new Request(`http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postUrl)}`, {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    expect(singleAfterUndelete.status).toBe(200);
  });

  it("preserves all additions when concurrent add updates race on the same post", async () => {
    const { app, fullToken, postUrl } = await seedApp();

    const [res1, res2] = await Promise.all([
      app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            url: postUrl,
            add: { category: ["concurrent-one"] },
          }),
        }),
        testEnv,
      ),
      app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${fullToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            url: postUrl,
            add: { category: ["concurrent-two"] },
          }),
        }),
        testEnv,
      ),
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const afterRes = await app.fetch(
      new Request(`http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postUrl)}`, {
        headers: { Authorization: `Bearer ${fullToken}` },
      }),
      testEnv,
    );
    const after = (await afterRes.json()) as { properties: { category?: string[] } };
    expect(after.properties.category).toEqual(
      expect.arrayContaining(["alpha", "beta", "concurrent-one", "concurrent-two"]),
    );
  });
});
