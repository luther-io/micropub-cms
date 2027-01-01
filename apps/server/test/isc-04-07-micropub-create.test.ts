import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb, sampleImageFile } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-4, server/ISC-5, server/ISC-6, server/ISC-7, server/ISC-25: Micropub create, capabilities, and multi-site routing", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seedSitesAndTokens() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const siteARes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Site A", site_url: "https://site-a.example.com" }),
      }),
      testEnv,
    );
    const siteA = ((await siteARes.json()) as { site: { id: string; siteUrl: string } }).site;

    const siteBRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Site B", site_url: "https://site-b.example.com" }),
      }),
      testEnv,
    );
    const siteB = ((await siteBRes.json()) as { site: { id: string; siteUrl: string } }).site;

    const tokenA = (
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
              name: "OutPost A",
              scopes: "create update delete media read draft",
              site_id: siteA.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const tokenB = (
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
              scopes: "create update delete media read draft",
              site_id: siteB.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const pinnedAToken = (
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
            body: JSON.stringify({ name: "Pinned A", scopes: "create read", site_id: siteA.id }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    return { app, siteA, siteB, tokenA, tokenB, pinnedAToken };
  }

  it("server/ISC-4: q=config and q=syndicate-to return media-endpoint, destinations, 5 post-types, and empty syndicate-to", async () => {
    const { app, tokenA, tokenB, siteA, siteB } = await seedSitesAndTokens();

    const cfgRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${tokenA}` },
      }),
      testEnv,
    );
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as {
      "media-endpoint": string;
      destination: Array<{ uid: string; name: string }>;
      "post-types": Array<{ type: string }>;
      "syndicate-to": unknown[];
    };
    expect(cfg["media-endpoint"]).toBe("http://localhost:8787/media");
    expect(cfg.destination).toEqual([
      { uid: `http://localhost:8787/destinations/${siteA.id}`, name: "Site A", url: siteA.siteUrl },
    ]);
    expect(cfg["post-types"].map((p) => p.type)).toEqual([
      "article",
      "note",
      "photo",
      "bookmark",
      "reply",
    ]);
    expect(cfg["syndicate-to"]).toEqual([]);

    const synRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=syndicate-to", {
        headers: { Authorization: `Bearer ${tokenA}` },
      }),
      testEnv,
    );
    expect(synRes.status).toBe(200);
    expect(await synRes.json()).toEqual({ "syndicate-to": [] });

    const cfgBRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${tokenB}` },
      }),
      testEnv,
    );
    expect(cfgBRes.status).toBe(200);
    const cfgB = (await cfgBRes.json()) as { destination: Array<{ uid: string; name: string }> };
    expect(cfgB.destination).toEqual([
      { uid: `http://localhost:8787/destinations/${siteB.id}`, name: "Site B", url: siteB.siteUrl },
    ]);
  });

  it("server/ISC-6: creates Article, Note, Photo, Bookmark, Reply, and drafts via JSON, form, and multipart with non-dated slugs", async () => {
    const { app, tokenA } = await seedSitesAndTokens();

    // 1. Article with explicit mp-slug + HTML content
    const articleRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            name: ["AI Model Distillation"],
            summary: ["Reflections on distillation"],
            content: [{ html: "<p>Hello world</p>" }],
            category: ["ai", "opinion"],
            "mp-slug": ["ai-model-distillation"],
          },
        }),
      }),
      testEnv,
    );
    expect(articleRes.status).toBe(201);
    expect(articleRes.headers.get("location")).toBe(
      "https://site-a.example.com/articles/ai-model-distillation/",
    );

    // 2. Collision appends -2
    const article2Res = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            name: ["AI Model Distillation"],
            content: ["Duplicate title test"],
          },
        }),
      }),
      testEnv,
    );
    expect(article2Res.status).toBe(201);
    expect(article2Res.headers.get("location")).toBe(
      "https://site-a.example.com/articles/ai-model-distillation-2/",
    );

    // 3. Note via form-urlencoded with form-body access_token (non-dated auto-slug)
    const noteRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          access_token: tokenA,
          h: "entry",
          content: "Quick morning coffee thought",
          "post-status": "draft",
        }).toString(),
      }),
      testEnv,
    );
    expect(noteRes.status).toBe(201);
    const noteLoc = noteRes.headers.get("location")!;
    expect(noteLoc).toBe("https://site-a.example.com/notes/quick-morning-coffee-thought/");
    expect(noteLoc).not.toMatch(/\/\d{4}-\d{2}-\d{2}-/);

    // 4. Photo with [{ value, alt }]
    const photoRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            photo: [{ value: "https://media.example.com/sunset.jpg", alt: "Golden hour sunset" }],
            content: ["Evening walk"],
          },
        }),
      }),
      testEnv,
    );
    expect(photoRes.status).toBe(201);
    expect(photoRes.headers.get("location")).toBe(
      "https://site-a.example.com/photos/evening-walk/",
    );

    // 5. Bookmark via multipart/form-data text fields
    const fd = new FormData();
    fd.append("h", "entry");
    fd.append("bookmark-of", "https://example.org/interesting-essay");
    fd.append("name", "Great Essay");
    fd.append("content", "Worth reading.");
    const bookmarkRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: fd,
      }),
      testEnv,
    );
    expect(bookmarkRes.status).toBe(201);
    expect(bookmarkRes.headers.get("location")).toBe(
      "https://site-a.example.com/bookmarks/great-essay/",
    );

    // 6. Reply (in-reply-to)
    const replyRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            "in-reply-to": ["https://social.example.org/status/42"],
            content: ["Completely agree with this point."],
          },
        }),
      }),
      testEnv,
    );
    expect(replyRes.status).toBe(201);
    expect(replyRes.headers.get("location")).toBe(
      "https://site-a.example.com/replies/completely-agree-with-this-point/",
    );

    // 7. Photo via multipart/form-data file upload stored through MediaStore
    const photoForm = new FormData();
    photoForm.append("h", "entry");
    photoForm.append("content", "Morning light on the pier");
    photoForm.append("mp-photo-alt", "Sunrise over the pier");
    photoForm.append("photo", sampleImageFile("image/jpeg", "Pier Sunrise.JPG"));
    const uploadPhotoRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: photoForm,
      }),
      testEnv,
    );
    expect(uploadPhotoRes.status).toBe(201);
    const uploadedPhotoUrl = uploadPhotoRes.headers.get("location") ?? "";
    expect(uploadedPhotoUrl).toBe("https://site-a.example.com/photos/morning-light-on-the-pier/");

    const sourceRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(uploadedPhotoUrl)}`,
        { headers: { Authorization: `Bearer ${tokenA}` } },
      ),
      testEnv,
    );
    const source = (await sourceRes.json()) as {
      properties: { photo: Array<{ value: string; alt: string }> };
    };
    expect(source.properties.photo).toHaveLength(1);
    expect(source.properties.photo[0]!.alt).toBe("Sunrise over the pier");
    const mediaPrefix = "http://localhost:8787/media-files/";
    expect(source.properties.photo[0]!.value).toMatch(
      /^http:\/\/localhost:8787\/media-files\/[0-9a-f]+\/\d{4}\/\d{2}\/[0-9a-f]{12}-pier-sunrise-[0-9a-f]{8}-w960\.webp$/,
    );
    expect(
      await testEnv.MEDIA.head(source.properties.photo[0]!.value.slice(mediaPrefix.length)),
    ).not.toBeNull();

    // Non-image file parts are rejected before any post is written
    const badForm = new FormData();
    badForm.append("h", "entry");
    badForm.append("content", "Should not be created");
    badForm.append("photo", new File(["not an image"], "notes.txt", { type: "text/plain" }));
    const badPhotoRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: badForm,
      }),
      testEnv,
    );
    expect(badPhotoRes.status).toBe(400);
    const badRow = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM posts WHERE content = ?")
      .bind("Should not be created")
      .first<{ count: number }>();
    expect(Number(badRow?.count)).toBe(0);

    // Multi-photo batch with an invalid part fails atomically before storing earlier valid files
    const mixedForm = new FormData();
    mixedForm.append("h", "entry");
    mixedForm.append("content", "Atomic failure test");
    mixedForm.append(
      "photo",
      sampleImageFile("image/png", "first-valid.png", "atomic-test-unique"),
    );
    mixedForm.append("photo", new File(["not an image"], "notes.txt", { type: "text/plain" }));
    const mixedRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: mixedForm,
      }),
      testEnv,
    );
    expect(mixedRes.status).toBe(400);
    const mixedPostRow = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM posts WHERE content = ?",
    )
      .bind("Atomic failure test")
      .first<{ count: number }>();
    expect(Number(mixedPostRow?.count)).toBe(0);
    const mixedMediaRow = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM media_assets WHERE filename = ?",
    )
      .bind("first-valid.png")
      .first<{ count: number }>();
    expect(Number(mixedMediaRow?.count)).toBe(0);

    // Oversized multipart Content-Length on POST /micropub returns 413 before parsing formData
    const oversizedMultipartRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "multipart/form-data; boundary=----boundary",
          "Content-Length": String(41 * 1024 * 1024),
        },
        body: "------boundary--",
      }),
      testEnv,
    );
    expect(oversizedMultipartRes.status).toBe(413);
  });

  it("server/ISC-7: rejects unsupported post types (like, repost, rsvp) with 400 and writes nothing to D1", async () => {
    const { app, tokenA } = await seedSitesAndTokens();

    for (const prop of ["like-of", "repost-of", "rsvp"]) {
      const res = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            type: ["h-entry"],
            properties: {
              [prop]: [prop === "rsvp" ? "yes" : "https://other.example.org/post"],
              ...(prop === "rsvp" ? { "in-reply-to": ["https://other.example.org/event"] } : {}),
            },
          }),
        }),
        testEnv,
      );
      expect(res.status).toBe(400);
    }

    const row = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM posts").first<{
      count: number;
    }>();
    expect(Number(row?.count)).toBe(0);
  });

  it("server/ISC-5 & server/ISC-25: isolates posts and q=category tags per site via mp-destination and token pinning", async () => {
    const { app, siteA, siteB, tokenA, tokenB, pinnedAToken } = await seedSitesAndTokens();
    const uidA = `http://localhost:8787/destinations/${siteA.id}`;
    const uidB = `http://localhost:8787/destinations/${siteB.id}`;

    // Post to Site A with tag "alpha"
    await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            name: ["Post A"],
            content: ["Hello A"],
            category: ["alpha"],
            "mp-destination": [uidA],
          },
        }),
      }),
      testEnv,
    );

    // Post to Site B with tag "beta"
    const resB = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenB}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            name: ["Post B"],
            content: ["Hello B"],
            category: ["beta"],
            "mp-destination": [uidB],
          },
        }),
      }),
      testEnv,
    );
    expect(resB.status).toBe(201);
    expect(resB.headers.get("location")).toBe("https://site-b.example.com/articles/post-b/");

    // Category queries are strictly isolated per site
    const catARes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=category&mp-destination=${encodeURIComponent(uidA)}`,
        {
          headers: { Authorization: `Bearer ${tokenA}` },
        },
      ),
      testEnv,
    );
    expect(await catARes.json()).toEqual({ categories: ["alpha"] });

    const catBRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=category&mp-destination=${encodeURIComponent(uidB)}`,
        {
          headers: { Authorization: `Bearer ${tokenB}` },
        },
      ),
      testEnv,
    );
    expect(await catBRes.json()).toEqual({ categories: ["beta"] });

    // Token pinned to Site A cannot target Site B
    const crossRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${pinnedAToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            content: ["Forbidden cross-site"],
            "mp-destination": [uidB],
          },
        }),
      }),
      testEnv,
    );
    expect(crossRes.status).toBe(403);

    // Token pinned to Site A cannot target Site B (full-scope token)
    const crossFullRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            content: ["Forbidden cross-site"],
            "mp-destination": [uidB],
          },
        }),
      }),
      testEnv,
    );
    expect(crossFullRes.status).toBe(403);
    expect(await crossFullRes.json()).toMatchObject({
      error_description: "This token cannot access the requested Site.",
    });

    // Parallel creates with identical titles allocate distinct slugs instead of failing
    const [p1, p2] = await Promise.all([
      app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            type: ["h-entry"],
            properties: { name: ["Parallel Post"], content: ["One"] },
          }),
        }),
        testEnv,
      ),
      app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            type: ["h-entry"],
            properties: { name: ["Parallel Post"], content: ["Two"] },
          }),
        }),
        testEnv,
      ),
    ]);
    expect(p1.status).toBe(201);
    expect(p2.status).toBe(201);
    expect(new Set([p1.headers.get("location"), p2.headers.get("location")]).size).toBe(2);
  });

  it("returns 400 invalid_request for null, array, or primitive JSON request bodies", async () => {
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
        body: JSON.stringify({ name: "Site", site_url: "https://site.example.com" }),
      }),
      testEnv,
    );
    const siteId = ((await siteRes.json()) as { site: { id: string } }).site.id;

    const mintRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Test Token", scopes: "create", site_id: siteId }),
      }),
      testEnv,
    );
    const { token } = (await mintRes.json()) as { token: string };

    for (const rawBody of ["null", "[]", '"just-a-string"']) {
      const res = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: rawBody,
        }),
        testEnv,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request" });
    }
  });
});
