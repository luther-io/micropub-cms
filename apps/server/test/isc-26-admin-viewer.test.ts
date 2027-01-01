import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { D1PostRepository } from "../src/posts/post-repo";
import {
  formatCookieHeader,
  parseCookieJar,
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
  sampleImageFile,
} from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-26: read-only /admin Posts and Media Asset viewer", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seed() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    async function adminPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
      const res = await app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        }),
        testEnv,
      );
      expect(res.status).toBeLessThan(300);
      return (await res.json()) as T;
    }

    type SiteJson = { site: { id: string; slug: string; siteUrl: string } };
    const siteA = (
      await adminPost<SiteJson>("/admin/sites", {
        name: "Site A",
        site_url: "https://site-a.example.com",
      })
    ).site;
    const siteB = (
      await adminPost<SiteJson>("/admin/sites", {
        name: "Site B",
        site_url: "https://site-b.example.com",
      })
    ).site;
    const { token } = await adminPost<{ token: string }>("/admin/tokens", {
      name: "OutPost A",
      scopes: "create update delete media read draft",
      site_id: siteA.id,
    });
    const { token: tokenB } = await adminPost<{ token: string }>("/admin/tokens", {
      name: "OutPost B",
      scopes: "create update delete media read draft",
      site_id: siteB.id,
    });

    async function micropub(
      body: Record<string, unknown> | FormData,
      bearer = token,
    ): Promise<string> {
      const isForm = body instanceof FormData;
      const res = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${bearer}`,
            ...(isForm ? {} : { "Content-Type": "application/json" }),
          },
          body: isForm ? body : JSON.stringify(body),
        }),
        testEnv,
      );
      expect(res.status).toBeLessThan(300);
      return res.headers.get("location") ?? "";
    }

    const createPost = (properties: Record<string, unknown[]>) =>
      micropub(
        { type: ["h-entry"], properties },
        properties["mp-destination"]?.[0] === `http://localhost:8787/destinations/${siteB.id}`
          ? tokenB
          : token,
      );

    async function page(path: string, accept = "text/html", cookie = ""): Promise<Response> {
      return app.fetch(
        new Request(`http://localhost:8787${path}`, {
          headers: { Cookie: `${cookieHeader}; ${cookie}`, Accept: accept },
        }),
        testEnv,
      );
    }

    async function postPathFor(url: string): Promise<string> {
      const row = await testEnv.DB.prepare("SELECT type, slug FROM posts WHERE canonical_url = ?")
        .bind(url)
        .first<{ type: string; slug: string }>();
      return `${row!.type}/${row!.slug}`;
    }

    return {
      app,
      siteA,
      siteB,
      token,
      tokenB,
      micropub,
      createPost,
      page,
      postPathFor,
      cookieHeader,
      csrfToken,
    };
  }

  it("server/ISC-26: lists a Site's Posts newest first with type, status, and Canonical URL", async () => {
    const { siteA, siteB, micropub, createPost, page } = await seed();

    await createPost({
      name: ["Oldest Article"],
      content: ["First body"],
      published: ["2026-01-01T00:00:00Z"],
    });
    await createPost({
      name: ["Newer Article"],
      content: ["Second body"],
      published: ["2026-01-02T00:00:00Z"],
    });
    await createPost({
      content: ["A draft note that is not public yet"],
      "post-status": ["draft"],
      published: ["2026-02-01T00:00:00Z"],
    });
    const deletedUrl = await createPost({
      name: ["Removed Bookmark"],
      "bookmark-of": ["https://example.org/essay"],
      published: ["2026-03-01T00:00:00Z"],
    });
    await micropub({ action: "delete", url: deletedUrl });
    await createPost({
      name: ["Only On Site B"],
      content: ["Other site"],
      "mp-destination": [`http://localhost:8787/destinations/${siteB.id}`],
    });

    const res = await page(`/admin/sites/${siteA.slug}/posts/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const html = await res.text();

    const newer = html.indexOf("Newer Article");
    expect(newer).toBeGreaterThan(0);
    expect(html.indexOf("Oldest Article")).toBeGreaterThan(newer);
    expect(html).toContain('<span class="tag tag-success">Published</span>');
    expect(html).toContain('<span class="tag tag-accent">Article</span>');
    const drafts = await (await page(`/admin/sites/${siteA.slug}/posts/drafts/`)).text();
    expect(drafts).toContain("A draft note that is not public yet");
    expect(drafts).toContain('<span class="tag">Draft</span>');
    const deleted = await (await page(`/admin/sites/${siteA.slug}/posts/deleted/`)).text();
    expect(deleted).toContain("Removed Bookmark");
    expect(deleted).toContain('<span class="tag tag-danger">Deleted</span>');
    expect(html).toContain("https://site-a.example.com/articles/oldest-article/");
    expect(html).not.toContain("Only On Site B");

    // Each Site has its own Posts list.
    const siteBHtml = await (await page(`/admin/sites/${siteB.slug}/posts/`)).text();
    expect(siteBHtml).toContain("Only On Site B");
    expect(siteBHtml).not.toContain("Oldest Article");

    const json = (await (
      await page(`/admin/sites/${siteA.slug}/posts/`, "application/json")
    ).json()) as {
      posts: Array<{ title: string | null }>;
      paging: { page: number; totalPages: number; total: number };
    };
    expect(json.posts).toHaveLength(2);
    expect(json.paging).toEqual({ page: 1, totalPages: 1, total: 2 });
  });

  it("server/ISC-26: pages through Posts 25 at a time", async () => {
    const { siteA, createPost, page } = await seed();

    for (let i = 1; i <= 26; i++) {
      await createPost({
        content: [`Note number ${String(i).padStart(2, "0")}`],
        published: [`2026-01-${String(i).padStart(2, "0")}T00:00:00Z`],
      });
    }

    const first = await (await page(`/admin/sites/${siteA.slug}/posts/`)).text();
    expect(first).toContain("Page 1 of 2 · 26 posts");
    expect(first).toContain("Note number 26");
    expect(first).not.toContain("Note number 01");
    expect(first).toContain('rel="next"');
    expect(first).toContain(`href="/admin/sites/${siteA.slug}/posts/page/2/"`);
    expect(first).not.toContain('rel="prev"');

    const second = await (await page(`/admin/sites/${siteA.slug}/posts/page/2/`)).text();
    expect(second).toContain("Page 2 of 2 · 26 posts");
    expect(second).toContain("Note number 01");
    expect(second).not.toContain("Note number 26");
    expect(second).toContain('rel="prev"');

    // A page past the end, or an absurdly large one, lands on a real page instead of an empty list.
    const past = await page(`/admin/sites/${siteA.slug}/posts/page/5/`);
    expect(past.status).toBe(302);
    expect(past.headers.get("location")).toBe(`/admin/sites/${siteA.slug}/posts/page/2/`);
    const huge = await page(`/admin/sites/${siteA.slug}/posts/page/1000000000000000000/`);
    expect(huge.headers.get("location")).toBe(`/admin/sites/${siteA.slug}/posts/`);
  });

  it("server/ISC-26: shows one Post's properties, raw source, and photos, escaping stored content", async () => {
    const { siteA, micropub, createPost, page, postPathFor } = await seed();
    const postsPath = `/admin/sites/${siteA.slug}/posts/`;

    const articleUrl = await createPost({
      name: ["<script>alert('title')</script>"],
      summary: ["A short summary"],
      content: ["# Heading\n\nSome **Markdown** with <img src=x onerror=alert(1)>"],
      category: ["indieweb", "testing"],
      "mp-slug": ["escaping-check"],
    });

    const articleRes = await page(`${postsPath}${await postPathFor(articleUrl)}/`);
    expect(articleRes.status).toBe(200);
    const articleHtml = await articleRes.text();
    expect(articleHtml).not.toContain("<script>alert('title')</script>");
    expect(articleHtml).toContain("&lt;script&gt;alert(&#39;title&#39;)&lt;/script&gt;");
    expect(articleHtml).not.toContain("<img src=x onerror=alert(1)>");
    expect(articleHtml).toContain("# Heading\n\nSome **Markdown** with &lt;img src=x");
    expect(articleHtml).toContain("Source (Markdown)");
    expect(articleHtml).toContain("A short summary");
    expect(articleHtml).toContain('<code translate="no">escaping-check</code>');
    expect(articleHtml).toContain('<span class="tag">indieweb</span>');
    expect(articleHtml).toContain('<span class="tag">testing</span>');
    expect(articleHtml).toContain("https://site-a.example.com/articles/escaping-check/");

    const photoForm = new FormData();
    photoForm.append("h", "entry");
    photoForm.append("content", "Morning light on the pier");
    photoForm.append("mp-photo-alt", "Sunrise over the pier");
    photoForm.append("photo", sampleImageFile("image/jpeg", "pier.jpg"));
    const photoUrl = await micropub(photoForm);

    const photoHtml = await (await page(`${postsPath}${await postPathFor(photoUrl)}/`)).text();
    expect(photoHtml).toMatch(
      /<img src="http:\/\/localhost:8787\/media-files\/[0-9a-f]+\/\d{4}\/\d{2}\/[0-9a-f]{12}-pier-[0-9a-f]{8}-w960\.webp" alt="Sunrise over the pier"/,
    );
    expect(photoHtml).toContain("Alt: Sunrise over the pier");
    expect(photoHtml).toContain('<span class="tag tag-accent">Photo</span>');
  });

  it("server/ISC-26 and admin-ui/ISC-10: shows newest-first thumbnails and previews for the selected Site", async () => {
    const { app, token, tokenB, siteA, siteB, page } = await seed();

    async function upload(file: File, destination?: string): Promise<string> {
      const fd = new FormData();
      fd.append("file", file);
      if (destination) fd.append("mp-destination", destination);
      const res = await app.fetch(
        new Request("http://localhost:8787/media", {
          method: "POST",
          headers: { Authorization: `Bearer ${destination ? tokenB : token}` },
          body: fd,
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return res.headers.get("location") ?? "";
    }

    const firstUrl = await upload(sampleImageFile("image/png", "first.png", "first"));
    const secondUrl = await upload(sampleImageFile("image/gif", "second.gif", "second"));
    const otherSiteUrl = await upload(
      sampleImageFile("image/webp", "other-site.webp", "other"),
      `http://localhost:8787/destinations/${siteB.id}`,
    );

    const res = await page(`/admin/sites/${siteA.slug}/media/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const media = await app.fetch(
      new Request("http://localhost:8787/media?q=source", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      testEnv,
    );
    const { items } = (await media.json()) as {
      items: Array<{ url: string; variants: { "480"?: { url: string }; "960"?: { url: string } } }>;
    };
    expect(items.map((item) => item.url)).toEqual([secondUrl, firstUrl]);
    expect(html).toContain(
      `<img src="${items[0]!.variants["480"]?.url ?? secondUrl}" alt="second.gif"`,
    );
    expect(html).toContain(
      `<img src="${items[1]!.variants["480"]?.url ?? firstUrl}" alt="first.png"`,
    );
    expect(html.indexOf("second.gif")).toBeLessThan(html.indexOf("first.png"));
    expect(html).toMatch(/data-preview-dialog="media-preview-/);
    expect(html).toMatch(/<dialog id="media-preview-/);
    expect(html).toContain(`action="/admin/sites/${siteA.slug}/media/backfill/"`);
    // Firefox otherwise keeps the button disabled when Media is reloaded during a backfill.
    expect(html).toMatch(/<button[^>]*aria-describedby="backfill-status"[^>]*autocomplete="off"/);
    expect(html).toContain("image/webp ·");
    expect(html).toContain("Page 1 of 1 · 2 files");
    expect(html).not.toContain(otherSiteUrl);

    const past = await page(`/admin/sites/${siteA.slug}/media/page/100/`);
    expect(past.status).toBe(302);
    expect(past.headers.get("location")).toBe(`/admin/sites/${siteA.slug}/media/`);

    const siteBHtml = await (await page(`/admin/sites/${siteB.slug}/media/`)).text();
    expect(siteBHtml).toContain(`href="${otherSiteUrl}"`);
    expect(siteBHtml).not.toContain(firstUrl);
  });

  it("server/ISC-26: requires an Admin Session and offers no Post or Media editing", async () => {
    const { app, siteA, siteB, createPost, page, postPathFor, cookieHeader, csrfToken } =
      await seed();
    const sitePath = `/admin/sites/${siteA.slug}`;
    const ownUrl = await createPost({ name: ["Mine"], content: ["Body"] });

    // Signed-out browsers are sent to sign in; signed-out JSON callers get 401.
    for (const path of [
      `${sitePath}/posts/`,
      `${sitePath}/posts/article/abc/`,
      `${sitePath}/media/`,
    ]) {
      const anon = await app.fetch(new Request(`http://localhost:8787${path}`), testEnv);
      expect(anon.status).toBe(302);
      expect(anon.headers.get("location")).toBe("/login");
      const anonJson = await app.fetch(
        new Request(`http://localhost:8787${path}`, { headers: { Accept: "application/json" } }),
        testEnv,
      );
      expect(anonJson.status).toBe(401);
    }

    // Another account's Site and Post are never shown, even by direct URL.
    const now = new Date().toISOString();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        "INSERT INTO users (id, username, created_at, updated_at) VALUES ('other-user', 'other', ?, ?)",
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT INTO sites (id, user_id, slug, name, site_url, is_default, created_at, updated_at)
         VALUES ('other-site', 'other-user', 'other', 'Other Site', 'https://other.example.com', 1, ?, ?)`,
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT INTO posts (id, site_id, type, slug, canonical_url, status, title, content, published_at, updated_at, created_at)
         VALUES ('other-post', 'other-site', 'article', 'secret', 'https://other.example.com/articles/secret/', 'published', 'Secret Post', 'Private body', ?, ?, ?)`,
      ).bind(now, now, now),
    ]);

    for (const path of [
      "/admin/sites/other/posts/",
      "/admin/sites/other/media/",
      "/admin/sites/other/posts/article/secret/",
      `${sitePath}/posts/article/other-post/`,
      `${sitePath}/posts/article/does-not-exist/`,
      // A Post is only shown under the Site it belongs to.
      `/admin/sites/${siteB.slug}/posts/${await postPathFor(ownUrl)}/`,
    ]) {
      const res = await page(path);
      expect(res.status).toBe(404);
      const body = await res.text();
      expect(body).not.toContain("Secret Post");
      expect(body).not.toContain("Private body");
    }
    expect(await (await page(`${sitePath}/posts/`)).text()).not.toContain("Secret Post");

    // Session actions are available here. The content pages themselves accept no POSTs.
    const ownPath = await postPathFor(ownUrl);
    for (const path of [
      `${sitePath}/posts/`,
      `${sitePath}/posts/${ownPath}/`,
      `${sitePath}/media/`,
    ]) {
      const html = await (await page(path)).text();
      expect(html.match(/<form\b[^>]*>/g)).toEqual([
        '<form method="post" action="/admin/logout">',
        '<form method="post" action="/admin/logout-all">',
        ...(path.endsWith(`${ownPath}/`) ? [`<form method="post" action="${path}delete/">`] : []),
      ]);

      const write = await app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: "POST",
          headers: { Cookie: cookieHeader },
          body: new URLSearchParams({ csrf_token: csrfToken, site_id: siteA.id }),
        }),
        testEnv,
      );
      expect(write.status).toBe(404);
    }
  });

  it("server/ISC-26: links each Site to its own Posts and Media, with empty states", async () => {
    const { siteA, siteB, page } = await seed();

    const sitesHtml = await (await page("/admin/sites")).text();
    for (const site of [siteA, siteB]) {
      expect(sitesHtml).toContain(`href="/admin/sites/${site.slug}/posts/"`);
      expect(sitesHtml).toContain(`href="/admin/sites/${site.slug}/media/"`);
      expect(sitesHtml).toContain(`href="/admin/sites/${site.slug}/tokens/"`);
    }

    const postsHtml = await (await page(`/admin/sites/${siteA.slug}/posts/`)).text();
    expect(postsHtml).toContain("No published posts.");
    expect(postsHtml).toContain(
      `<a href="/admin/sites/${siteA.slug}/media/" class="filter-pill">Media</a>`,
    );
    expect(postsHtml).toContain('<a href="/admin/sites" aria-current="page">Sites</a>');

    const mediaHtml = await (await page(`/admin/sites/${siteA.slug}/media/`)).text();
    expect(mediaHtml).toContain("No media on this site yet.");

    expect(postsHtml).toContain(
      `<a href="/admin/sites/${siteA.slug}/tokens/" class="filter-pill">Tokens</a>`,
    );
    expect(mediaHtml).toContain(
      `<a href="/admin/sites/${siteA.slug}/tokens/" class="filter-pill">Tokens</a>`,
    );

    // The old top-level viewer routes are gone.
    for (const path of ["/admin/posts", "/admin/media"]) {
      expect((await page(path)).status).toBe(404);
    }
  });

  it("admin-ui/ISC-6: puts each Site's sections in the same navigation with the current section selected", async () => {
    const { siteA, siteB, page } = await seed();
    const sections = ["posts", "media", "tokens", "edit"];
    const sitesHtml = await (await page("/admin/sites")).text();
    expect(sitesHtml).not.toContain('href="/admin/tokens"');
    for (const site of [siteA, siteB]) {
      expect(sitesHtml).toContain(`href="/admin/sites/${site.slug}/tokens/"`);
      for (const active of sections) {
        const html = await (await page(`/admin/sites/${site.slug}/${active}/`)).text();
        expect(html).toContain('aria-label="Site sections"');
        const name = site.slug === siteA.slug ? "Site A" : "Site B";
        const label = { posts: "Posts", media: "Media", tokens: "Tokens", edit: "Details" }[active];
        expect(html).toContain(
          `<ol class="breadcrumb"><li><a href="/admin/sites">Sites</a></li><li><a href="/admin/sites/${site.slug}/posts/">${name}</a></li><li><span aria-current="page">${label}</span></li></ol>`,
        );
        for (const section of sections) {
          const link = `href="/admin/sites/${site.slug}/${section}/" class="filter-pill"`;
          expect(html).toContain(section === active ? `${link} aria-current="page"` : `${link}>`);
        }
      }
      const overview = await page(`/admin/sites/${site.slug}/`);
      expect(overview.status).toBe(302);
      expect(overview.headers.get("location")).toBe(`/admin/sites/${site.slug}/posts/`);
    }
  });

  it("admin-ui/ISC-6: returns from a Post to the list page it was opened from", async () => {
    const { siteA, page } = await seed();
    const posts = new D1PostRepository(testEnv.DB);
    for (let i = 0; i < 60; i++) {
      await posts.create({
        siteId: siteA.id,
        type: "note",
        slug: `n-${i}`,
        canonicalUrl: `${siteA.siteUrl}/notes/n-${i}/`,
        status: "published",
        content: `Note ${i}`,
        contentFormat: "markdown",
        photos: [],
        tags: [],
        publishedAt: new Date(1_790_000_000_000 + i).toISOString(),
      });
    }
    const base = `/admin/sites/${siteA.slug}/posts/`;
    const opened = await page(`${base}page/2/`);
    const list = await opened.text();
    const detail = list.match(/class="viewer-title" href="([^"]+)"/)![1]!;
    expect(detail).toMatch(/\/note\/n-\d+\/$/);
    const cookie = formatCookieHeader(parseCookieJar(opened));
    const html = await (await page(detail, undefined, cookie)).text();
    expect(html).toContain(`<li><a href="${base}page/2/">Posts</a></li>`);
    expect(html).toContain(`<a href="${base}" class="filter-pill" aria-current="true">Posts</a>`);
    expect(html).toMatch(/<li><span aria-current="page">Note \d+<\/span><\/li><\/ol>/);
  });
});
