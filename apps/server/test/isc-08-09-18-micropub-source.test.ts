import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-8, server/ISC-9, server/ISC-18: Micropub q=source list and single-post lookup", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seedPosts() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const siteA = (
      (await (
        await app.fetch(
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
        )
      ).json()) as { site: { id: string; siteUrl: string } }
    ).site;

    const siteB = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/sites", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": csrfToken,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ name: "Other", site_url: "https://other.example.com" }),
          }),
          testEnv,
        )
      ).json()) as { site: { id: string; siteUrl: string } }
    ).site;

    const writeToken = (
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
              site_id: siteA.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const writeTokenB = (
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
              name: "OutPost B",
              scopes: "create update delete read draft",
              site_id: siteB.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const readOnlyToken = (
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
            body: JSON.stringify({ name: "SSG Read", scopes: "read", site_id: siteA.id }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const readDraftToken = (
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
            body: JSON.stringify({ name: "SSG Preview", scopes: "read draft", site_id: siteA.id }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const createPost = async (props: Record<string, unknown>, token = writeToken) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ type: ["h-entry"], properties: props }),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return res.headers.get("location")!;
    };

    const articleUrl = await createPost({
      name: ["First Article"],
      content: ["# Heading\n\nLossless **markdown** body."],
      category: ["ts", "micropub"],
      published: ["2026-11-20T10:00:00Z"],
      "mp-slug": ["first-article"],
    });
    const noteUrl = await createPost({
      content: ["Short note"],
      published: ["2026-11-21T10:00:00Z"],
    });
    const photoUrl = await createPost({
      photo: [{ value: "https://media.example.com/pic.jpg", alt: "Sunset" }],
      content: ["Photo caption"],
      published: ["2026-11-22T10:00:00Z"],
    });
    const bookmarkUrl = await createPost({
      "bookmark-of": ["https://example.org/spec"],
      name: ["W3C Spec"],
      content: ["Useful reference"],
      published: ["2026-11-23T10:00:00Z"],
    });
    const replyUrl = await createPost({
      "in-reply-to": ["https://social.example.org/1"],
      content: ["Nice post!"],
      published: ["2026-11-24T10:00:00Z"],
    });
    const draftUrl = await createPost({
      name: ["Secret Draft"],
      content: ["Work in progress"],
      category: ["secret-draft-tag"],
      "post-status": ["draft"],
      published: ["2026-11-25T10:00:00Z"],
    });
    // Post on Site B (must not appear in Site A)
    await createPost(
      {
        name: ["Site B Post"],
        content: ["Isolated"],
        "mp-destination": [`http://localhost:8787/destinations/${siteB.id}`],
        published: ["2026-11-26T10:00:00Z"],
      },
      writeTokenB,
    );

    return {
      app,
      siteA,
      siteB,
      writeToken,
      readOnlyToken,
      readDraftToken,
      urls: { articleUrl, noteUrl, photoUrl, bookmarkUrl, replyUrl, draftUrl },
    };
  }

  it("server/ISC-8 & server/ISC-18: paginates reverse-chronological posts, excludes drafts by default, and includes drafts when authorized", async () => {
    const { app, readOnlyToken, readDraftToken, urls } = await seedPosts();

    // Default q=source excludes draft and Site B, returns newest-first across 5 published types
    const page1Res = await app.fetch(
      new Request("http://localhost:8787/micropub?q=source&limit=3&offset=0", {
        headers: { Authorization: `Bearer ${readOnlyToken}` },
      }),
      testEnv,
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ properties: { url: string[] } }>;
      paging: { total: number; hasMore: boolean };
    };
    expect(page1.paging.total).toBe(5);
    expect(page1.paging.hasMore).toBe(true);
    expect(page1.items.map((i) => i.properties.url[0])).toEqual([
      urls.replyUrl,
      urls.bookmarkUrl,
      urls.photoUrl,
    ]);

    const page2Res = await app.fetch(
      new Request("http://localhost:8787/micropub?q=source&limit=3&offset=3", {
        headers: { Authorization: `Bearer ${readOnlyToken}` },
      }),
      testEnv,
    );
    const page2 = (await page2Res.json()) as {
      items: Array<{ properties: { url: string[] } }>;
      paging: { total: number; hasMore: boolean };
    };
    expect(page2.paging.hasMore).toBe(false);
    expect(page2.items.map((i) => i.properties.url[0])).toEqual([urls.noteUrl, urls.articleUrl]);

    // Plain read-only token cannot request drafts
    const forbiddenDraftsRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=source&include_drafts=true", {
        headers: { Authorization: `Bearer ${readOnlyToken}` },
      }),
      testEnv,
    );
    expect(forbiddenDraftsRes.status).toBe(403);

    // Plain read-only token cannot fetch a draft directly by URL or see draft-only categories
    const forbiddenDraftByUrlRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(urls.draftUrl)}`,
        {
          headers: { Authorization: `Bearer ${readOnlyToken}` },
        },
      ),
      testEnv,
    );
    expect(forbiddenDraftByUrlRes.status).toBe(403);

    const readOnlyCatsRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=category", {
        headers: { Authorization: `Bearer ${readOnlyToken}` },
      }),
      testEnv,
    );
    expect(readOnlyCatsRes.status).toBe(200);
    expect(await readOnlyCatsRes.json()).toEqual({ categories: ["micropub", "ts"] });

    // Token with draft scope sees draft + published (including by URL and q=category)
    const draftByUrlRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(urls.draftUrl)}`,
        {
          headers: { Authorization: `Bearer ${readDraftToken}` },
        },
      ),
      testEnv,
    );
    expect(draftByUrlRes.status).toBe(200);

    const draftCatsRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=category", {
        headers: { Authorization: `Bearer ${readDraftToken}` },
      }),
      testEnv,
    );
    expect(draftCatsRes.status).toBe(200);
    expect(await draftCatsRes.json()).toEqual({
      categories: ["micropub", "secret-draft-tag", "ts"],
    });

    // Token with draft scope sees draft + published
    const withDraftsRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=source&include_drafts=true", {
        headers: { Authorization: `Bearer ${readDraftToken}` },
      }),
      testEnv,
    );
    expect(withDraftsRes.status).toBe(200);
    const withDrafts = (await withDraftsRes.json()) as {
      items: Array<{ properties: { url: string[]; "post-status": string[] } }>;
      paging: { total: number };
    };
    expect(withDrafts.paging.total).toBe(6);
    expect(withDrafts.items[0]!.properties.url[0]).toBe(urls.draftUrl);
    expect(withDrafts.items[0]!.properties["post-status"][0]).toBe("draft");
  });

  it("server/ISC-9: fetches single post lossless Markdown and filters properties[] strictly", async () => {
    const { app, writeToken, urls } = await seedPosts();

    const fullRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(urls.articleUrl)}`,
        {
          headers: { Authorization: `Bearer ${writeToken}` },
        },
      ),
      testEnv,
    );
    expect(fullRes.status).toBe(200);
    const full = (await fullRes.json()) as {
      type: string[];
      properties: Record<string, unknown[]>;
    };
    expect(full.type).toEqual(["h-entry"]);
    expect(full.properties.name).toEqual(["First Article"]);
    expect(full.properties.content).toEqual(["# Heading\n\nLossless **markdown** body."]);
    expect(full.properties.category).toEqual(["ts", "micropub"]);
    expect(full.properties["mp-slug"]).toEqual(["first-article"]);

    const filteredRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(urls.articleUrl)}&properties[]=content&properties[]=category`,
        {
          headers: { Authorization: `Bearer ${writeToken}` },
        },
      ),
      testEnv,
    );
    expect(filteredRes.status).toBe(200);
    const filtered = (await filteredRes.json()) as { properties: Record<string, unknown[]> };
    expect(Object.keys(filtered.properties).sort()).toEqual(["category", "content"]);
    expect(filtered.properties.content).toEqual(["# Heading\n\nLossless **markdown** body."]);
    expect(filtered.properties.category).toEqual(["ts", "micropub"]);

    // Missing URL returns 404
    const missingRes = await app.fetch(
      new Request(
        "http://localhost:8787/micropub?q=source&url=https://main.example.com/articles/nope/",
        {
          headers: { Authorization: `Bearer ${writeToken}` },
        },
      ),
      testEnv,
    );
    expect(missingRes.status).toBe(404);
  });
});
