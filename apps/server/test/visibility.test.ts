import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { DeployHookTrigger } from "../src/deploy/deploy-hook";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const origin = "http://localhost:8787";

interface Entry {
  properties: Record<string, unknown[]>;
}

let hooks: DeployHookTrigger[];

async function setup() {
  const app = createApp({
    githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    deployHook: {
      notify: async (trigger) => {
        hooks.push(trigger);
      },
    },
  });
  const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv);
  const admin = async <T>(path: string, values: object) =>
    (
      await app.fetch(
        new Request(origin + path, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(values),
        }),
        testEnv,
      )
    ).json<T>();
  const { site } = await admin<{ site: { id: string } }>("/admin/sites", {
    name: "Garden",
    site_url: "https://garden.example.org",
    deploy_webhook_url: "https://hooks.example.org/build",
  });
  const mint = async (scopes: string) =>
    (await admin<{ token: string }>("/admin/tokens", { name: scopes, site_id: site.id, scopes }))
      .token;
  const phone = await mint("create update delete read");
  const build = await mint("read");

  const query = (search: string, token = phone) =>
    app.fetch(
      new Request(`${origin}/micropub?${search}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      testEnv,
    );
  const names = async (search: string, token = phone) => {
    const response = await query(`q=source${search}`, token);
    expect(response.status).toBe(200);
    const { items } = await response.json<{ items: Entry[] }>();
    return items.map(({ properties }) => properties.name![0]).sort();
  };
  const send = (body: object) =>
    app.fetch(
      new Request(`${origin}/micropub`, {
        method: "POST",
        headers: { Authorization: `Bearer ${phone}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      testEnv,
    );
  const bookmark = async (name: string, properties: object = {}) => {
    const response = await send({
      type: ["h-entry"],
      properties: {
        name: [name],
        "bookmark-of": ["https://example.org/essay"],
        category: [`tag-${name}`],
        ...properties,
      },
    });
    expect(response.status).toBe(201);
    return response.headers.get("location")!;
  };
  const update = async (url: string, replace: object) =>
    (await send({ action: "update", url, replace })).status;
  const visibility = async (url: string) =>
    (await (await query(`q=source&url=${encodeURIComponent(url)}`)).json<Entry>()).properties
      .visibility;
  const page = async (path: string) =>
    (
      await app.fetch(
        new Request(`${origin}/admin/sites/garden/posts/${path}`, {
          headers: { Cookie: cookieHeader },
        }),
        testEnv,
      )
    ).text();
  return { app, build, phone, query, names, send, bookmark, update, visibility, page };
}

const events = () => hooks.map(({ event }) => event);

beforeEach(async () => {
  await resetDb(testEnv.DB);
  hooks = [];
});

describe("Post visibility", () => {
  it("visibility/ISC-1 stores each visibility and refuses anything else", async () => {
    const a = await setup();
    const url = await a.bookmark("Essay");
    expect(await a.visibility(url)).toEqual(["public"]);
    for (const value of ["unlisted", "private", "public"]) {
      expect(await a.visibility(await a.bookmark(value, { visibility: [value] }))).toEqual([value]);
      expect(await a.update(url, { visibility: [value] })).toBe(200);
      expect(await a.visibility(url)).toEqual([value]);
    }
    await a.update(url, { visibility: ["private"] });
    for (const visibility of [["protected"], []]) {
      expect(await a.update(url, { visibility })).toBe(400);
      expect(
        (await a.send({ type: ["h-entry"], properties: { content: ["x"], visibility } })).status,
      ).toBe(400);
    }
    expect(await a.visibility(url)).toEqual(["private"]);

    const form = await a.app.fetch(
      new Request(`${origin}/micropub`, {
        method: "POST",
        headers: { Authorization: `Bearer ${a.phone}` },
        body: new URLSearchParams({ h: "entry", content: "From a form", visibility: "private" }),
      }),
      testEnv,
    );
    expect(await a.visibility(form.headers.get("location")!)).toEqual(["private"]);
    expect(await (await a.query("q=config")).json()).toMatchObject({
      visibility: ["public", "unlisted", "private"],
    });
  });

  it("visibility/ISC-2, visibility/ISC-3 keeps private posts from read-only tokens and lists public posts by default", async () => {
    const a = await setup();
    await a.bookmark("open");
    const unlisted = await a.bookmark("link", { visibility: ["unlisted"] });
    const secret = await a.bookmark("secret", { visibility: ["private"] });
    await a.bookmark("draft", { visibility: ["private"], "post-status": ["draft"] });

    for (const token of [a.build, a.phone]) {
      expect(await a.names("", token)).toEqual(["open"]);
      expect(await a.names("&visibility=unlisted", token)).toEqual(["link"]);
    }
    expect(await a.names("&visibility=private")).toEqual(["secret"]);
    expect(await a.names("&visibility=all")).toEqual(["link", "open", "secret"]);
    expect(await a.names("&post-status=draft")).toEqual(["draft"]);
    expect(await a.names("&post-status=all")).toEqual(["draft", "open"]);
    expect((await a.query("q=source&visibility=other")).status).toBe(400);

    const byUrl = (url: string) => a.query(`q=source&url=${encodeURIComponent(url)}`, a.build);
    expect((await byUrl(secret)).status).toBe(403);
    expect((await byUrl(unlisted)).status).toBe(200);
    for (const value of ["private", "all"])
      expect((await a.query(`q=source&visibility=${value}`, a.build)).status).toBe(403);
    expect(await (await a.query("q=category", a.build)).json()).toEqual({
      categories: ["tag-open"],
    });
  });

  it("visibility/ISC-4 builds the site only when a post is on it or leaves it", async () => {
    const a = await setup();
    const url = await a.bookmark("Essay", { visibility: ["private"] });
    await a.update(url, { content: ["Good read"] });
    await a.send({ action: "delete", url });
    await a.send({ action: "undelete", url });
    expect(events()).toEqual([]);
    const waits = () =>
      testEnv.DB.prepare("SELECT COUNT(*) AS n FROM publication_waits").first<number>("n");
    expect(await waits()).toBe(0);

    await a.update(url, { visibility: ["unlisted"] });
    expect(await waits()).toBe(1);
    await a.update(url, { visibility: ["public"] });
    await a.update(url, { visibility: ["private"] });
    await a.update(url, { visibility: ["public"] });
    expect(events()).toEqual([
      "post.published",
      "post.updated",
      "post.unpublished",
      "post.published",
    ]);
    expect(await waits()).toBe(1);
  });

  it("visibility/ISC-5 shows private posts in their own admin list", async () => {
    const a = await setup();
    await a.bookmark("Open essay");
    await a.bookmark("Linked essay", { visibility: ["unlisted"] });
    const url = await a.bookmark("Secret essay", { visibility: ["private"] });
    const published = await a.page("");
    expect(published).toContain("Open essay");
    expect(published).toContain("Linked essay");
    expect(published.match(/<span class="tag">Unlisted<\/span>/g)).toHaveLength(1);
    expect(published).not.toContain("Secret essay");
    const secret = await a.page("private/");
    expect(secret).toContain("Secret essay");
    expect(secret).not.toContain("Open essay");
    expect(secret).toContain('<span class="tag">Private</span>');

    const details = await a.page(`bookmark/${url.split("/").at(-2)}/`);
    expect(details).toContain('<a href="/admin/sites/garden/posts/private/">Posts</a>');
    expect(details).not.toContain("It leaves your site");
  });

  // The requests in docs/read-later-client.md.
  it("visibility/ISC-6 supports saving, sharing, replying to and deleting a private bookmark", async () => {
    const a = await setup();
    const list = async () =>
      await (
        await a.query("q=source&visibility=private&limit=20&offset=0")
      ).json<{
        items: Entry[];
        paging: object;
      }>();
    const url = await a.bookmark("Page title", { visibility: ["private"] });
    const saved = await list();
    expect(saved.paging).toEqual({ limit: 20, offset: 0, total: 1, hasMore: false });
    expect(saved.items[0]!.properties).toMatchObject({
      url: [url],
      "bookmark-of": ["https://example.org/essay"],
      "post-status": ["published"],
      visibility: ["private"],
    });

    const published = "2027-01-02T09:30:00.000Z";
    expect(
      await a.update(url, {
        content: ["Worth it."],
        visibility: ["public"],
        published: [published],
      }),
    ).toBe(200);
    expect((await list()).items).toEqual([]);
    const shared = await (
      await a.query(`q=source&url=${encodeURIComponent(url)}`, a.build)
    ).json<Entry>();
    expect(shared.properties).toMatchObject({ content: ["Worth it."], published: [published] });

    const other = await a.bookmark("Other", { visibility: ["private"] });
    const reply = await a.send({
      type: ["h-entry"],
      properties: { "in-reply-to": ["https://example.org/essay"], content: ["My reply."] },
    });
    expect(reply.status).toBe(201);
    expect(reply.headers.get("location")).toContain("/replies/");
    expect((await a.send({ action: "delete", url: other })).status).toBe(200);
    expect((await list()).items).toEqual([]);
    const missing = await a.send({ action: "update", url: other, replace: { name: ["x"] } });
    expect(missing.status).toBe(404);
    expect((await a.query("q=source&visibility=private", "wrong")).status).toBe(401);
  });
});
