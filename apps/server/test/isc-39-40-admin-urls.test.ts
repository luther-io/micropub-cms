import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb, sampleImageFile } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

type App = ReturnType<typeof createApp>;
type Auth = { cookieHeader: string; csrfToken: string };

const jsonHeaders = (auth: Auth) => ({
  Cookie: auth.cookieHeader,
  "X-CSRF-Token": auth.csrfToken,
  "Content-Type": "application/json",
  Accept: "application/json",
});

describe("server/ISC-39 & server/ISC-40: handle-based admin URLs", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  const setup = async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    const createSite = async (handle: string, url: string) => {
      const res = await app.fetch(
        new Request(`${BASE}/admin/sites`, {
          method: "POST",
          headers: jsonHeaders(owner),
          body: JSON.stringify({ name: handle, handle, site_url: url }),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { site: { id: string; slug: string } }).site;
    };
    const garden = await createSite("garden", "https://garden.example.com");
    const mint = await app.fetch(
      new Request(`${BASE}/admin/tokens`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({
          name: "RW",
          scopes: "create update delete media read draft",
          site_id: garden.id,
        }),
      }),
      testEnv,
    );
    const token = ((await mint.json()) as { token: string }).token;
    return { app, owner, garden, token, createSite };
  };

  const get = (app: App, owner: Auth, path: string) =>
    app.fetch(new Request(`${BASE}${path}`, { headers: { Cookie: owner.cookieHeader } }), testEnv);

  it("server/ISC-39: a Site's admin pages resolve by handle with trailing slashes", async () => {
    const { app, owner, garden, token } = await setup();
    const create = await app.fetch(
      new Request(`${BASE}/micropub`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: { name: ["Hello"], content: ["Body"] },
        }),
      }),
      testEnv,
    );
    expect(create.status).toBe(201);

    const home = await get(app, owner, "/admin/sites/garden/");
    expect(home.status).toBe(200);
    const homeHtml = await home.text();
    expect(homeHtml).toContain('href="/admin/sites/garden/posts/"');
    expect(homeHtml).toContain('href="/admin/sites/garden/media/"');
    expect(homeHtml).toContain('href="/admin/sites/garden/tokens/"');

    for (const path of [
      "/admin/sites/garden/posts/",
      "/admin/sites/garden/media/",
      "/admin/sites/garden/tokens/",
      "/admin/sites/garden/posts/article/hello/",
    ]) {
      expect((await get(app, owner, path)).status, path).toBe(200);
    }
    expect(garden.slug).toBe("garden");

    const changeSiteUrl = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ site_url: "https://new-publishing.example.com" }),
      }),
      testEnv,
    );
    expect(changeSiteUrl.status).toBe(200);
    const existing = await get(app, owner, "/admin/sites/garden/posts/article/hello/");
    expect(existing.status).toBe(200);
    expect(await existing.text()).toContain("https://garden.example.com/articles/hello/");
  });

  it("server/ISC-39: bare admin paths redirect to the trailing-slash form", async () => {
    const { app, owner } = await setup();
    const cases: Array<[string, string]> = [
      ["/admin/sites/garden", "/admin/sites/garden/"],
      ["/admin/sites/garden/posts", "/admin/sites/garden/posts/"],
      ["/admin/sites/garden/media", "/admin/sites/garden/media/"],
      ["/admin/sites/garden/tokens", "/admin/sites/garden/tokens/"],
      ["/admin/sites/garden/posts/article/hello", "/admin/sites/garden/posts/article/hello/"],
    ];
    for (const [bare, slashed] of cases) {
      const res = await get(app, owner, bare);
      expect(res.status, bare).toBe(301);
      expect(res.headers.get("location"), bare).toBe(slashed);
    }
  });

  it("server/ISC-40: site-id admin URLs return 404", async () => {
    const { app, owner, garden } = await setup();
    for (const path of [
      `/admin/sites/${garden.id}`,
      `/admin/sites/${garden.id}/posts`,
      `/admin/sites/${garden.id}/posts/`,
      `/admin/sites/${garden.id}/media/`,
      `/admin/sites/${garden.id}/tokens/`,
    ]) {
      expect((await get(app, owner, path)).status, path).toBe(404);
    }
  });

  it("server/ISC-40: a renamed handle's old name 404s until reclaimed, then serves the new holder", async () => {
    const { app, owner, garden, createSite } = await setup();
    const rename = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ handle: "orchard" }),
      }),
      testEnv,
    );
    expect(rename.status).toBe(200);

    expect((await get(app, owner, "/admin/sites/garden/posts/")).status).toBe(404);
    expect((await get(app, owner, "/admin/sites/orchard/posts/")).status).toBe(200);

    const newGarden = await createSite("garden", "https://new-garden.example.com");
    const reused = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/posts/`, {
        headers: { Cookie: owner.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(reused.status).toBe(200);
    const reusedSite = ((await reused.json()) as { site: { id: string } }).site;
    expect(reusedSite.id).toBe(newGarden.id);
    expect(reusedSite.id).not.toBe(garden.id);
  });

  it("server/ISC-40: a stale Site form cannot act on a Site that reused the handle", async () => {
    const { app, owner, garden, createSite } = await setup();
    const rename = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ handle: "orchard" }),
      }),
      testEnv,
    );
    expect(rename.status).toBe(200);
    const newGarden = await createSite("garden", "https://new-garden.example.com");

    for (const path of [
      "/admin/sites/garden/delete/",
      "/admin/sites/garden/",
      "/admin/sites/garden/default/",
      "/admin/sites/garden/tokens/",
    ]) {
      const res = await app.fetch(
        new Request(`${BASE}${path}`, {
          method: "POST",
          headers: jsonHeaders(owner),
          body: JSON.stringify({ site_id: garden.id }),
        }),
        testEnv,
      );
      expect(res.status, path).toBe(404);
    }

    const still = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/posts/`, {
        headers: { Cookie: owner.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(still.status).toBe(200);
    expect(((await still.json()) as { site: { id: string } }).site.id).toBe(newGarden.id);
  });

  it("server/ISC-40: media URLs stay keyed by site id across a rename", async () => {
    const { app, owner, garden, token } = await setup();
    const form = new FormData();
    form.append("file", sampleImageFile("image/png", "keep.png"));
    const upload = await app.fetch(
      new Request(`${BASE}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      }),
      testEnv,
    );
    expect(upload.status).toBe(201);
    const mediaUrl = upload.headers.get("location")!;
    expect(mediaUrl).toContain(`/media-files/${garden.id}/`);

    const rename = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ handle: "orchard" }),
      }),
      testEnv,
    );
    expect(rename.status).toBe(200);

    const still = await app.fetch(new Request(mediaUrl), testEnv);
    expect(still.status).toBe(200);
  });
});
