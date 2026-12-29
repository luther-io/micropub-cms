import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { DeployHookTrigger } from "../src/deploy/deploy-hook";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb, sampleImageFile } from "./helpers";

const testEnv = env as unknown as Bindings;
const db = testEnv.DB;
const origin = "http://localhost:8787";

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
  const addSite = async (name: string) =>
    (
      await admin<{ site: { id: string; slug: string } }>("/admin/sites", {
        name,
        site_url: `https://${name.toLowerCase()}.example.org`,
        deploy_webhook_url: "https://hooks.example.org/build",
      })
    ).site;
  const site = await addSite("Garden");
  const { token } = await admin<{ token: string }>("/admin/tokens", {
    name: "Phone",
    site_id: site.id,
    scopes: "create update delete media read draft",
  });
  const authorized = (url: string, init: RequestInit = {}) =>
    app.fetch(
      new Request(origin + url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
      }),
      testEnv,
    );
  const micropub = (data: object) =>
    authorized("/micropub", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const create = async (properties: object) => {
    const response = await micropub({ type: ["h-entry"], properties });
    expect(response.status).toBe(201);
    return response.headers.get("location")!;
  };
  const upload = async (name: string, type: "image/jpeg" | "image/png" = "image/jpeg") => {
    const body = new FormData();
    body.set("file", sampleImageFile(type, name));
    const url = (await authorized("/media", { method: "POST", body })).headers.get("location")!;
    const id = await db.prepare("SELECT id FROM media_assets ORDER BY rowid DESC").first("id");
    return { url, id: String(id) };
  };
  const row = async (url: string) =>
    (await db
      .prepare(
        "SELECT id, type, slug, status, photos_json, deleted_at FROM posts WHERE canonical_url=?",
      )
      .bind(url)
      .first<Record<string, string | null>>())!;
  const path = `/admin/sites/${site.slug}/`;
  const get = (endpoint: string, base = path) =>
    app.fetch(
      new Request(origin + base + endpoint, { headers: { Cookie: cookieHeader } }),
      testEnv,
    );
  const form = (endpoint: string, fields: Record<string, string> = {}, base = path, id = site.id) =>
    app.fetch(
      new Request(origin + base + endpoint, {
        method: "POST",
        headers: { Cookie: cookieHeader },
        body: new URLSearchParams({ site_id: id, csrf_token: csrfToken, ...fields }),
      }),
      testEnv,
    );
  return { app, site, addSite, micropub, create, upload, row, get, form, cookieHeader };
}

const stored = async (bucket: R2Bucket) => (await bucket.list()).objects.length;

beforeEach(async () => {
  await resetDb(db);
  for (const bucket of [testEnv.MEDIA, testEnv.MEDIA_ORIGINALS])
    for (const { key } of (await bucket.list()).objects) await bucket.delete(key);
  hooks = [];
});

describe("Published posts keep what their type needs", () => {
  it.each([
    ["photo", "https://example.org/a.jpg"],
    ["bookmark-of", "https://example.org/essay"],
    ["in-reply-to", "https://example.org/note"],
  ])("deleting/ISC-1 refuses to remove the last %s", async (property, value) => {
    const a = await setup();
    const url = await a.create({ [property]: [value], content: ["Hello"] });
    const before = await a.row(url);
    hooks = [];
    for (const change of [
      { replace: { [property]: [] } },
      { delete: [property] },
      ...(property === "photo" ? [{ delete: { photo: [value] } }] : []),
    ]) {
      const response = await a.micropub({ action: "update", url, ...change });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: "invalid_request",
        error_description: expect.stringContaining(property),
      });
    }
    expect(await a.row(url)).toEqual(before);
    expect(hooks).toEqual([]);
  });

  it("deleting/ISC-2 checks the final post, and lets drafts stay incomplete", async () => {
    const a = await setup();
    const url = await a.create({ photo: ["https://example.org/a.jpg"], content: ["Hello"] });
    const update = async (change: object) =>
      (await a.micropub({ action: "update", url, ...change })).status;
    expect(await update({ replace: { photo: ["https://example.org/b.jpg"] } })).toBe(200);
    expect(
      await update({
        add: { photo: ["https://example.org/c.jpg"] },
        delete: { photo: ["https://example.org/b.jpg"] },
      }),
    ).toBe(200);
    expect(await update({ replace: { photo: [], "post-status": ["draft"] } })).toBe(200);
    expect(await update({ replace: { content: ["Still a draft"] } })).toBe(200);
    expect(await update({ replace: { "post-status": ["published"] } })).toBe(400);
    expect((await a.row(url)).status).toBe("draft");
  });
});

describe("Deleting posts in the admin", () => {
  it("deleting/ISC-3 deletes and restores a post", async () => {
    const a = await setup();
    const url = await a.create({ name: ["Tulips"], content: ["Red"] });
    const post = await a.row(url);
    const details = `posts/article/${post.slug}/`;
    hooks = [];
    expect((await a.form(`${details}delete/`, { post_id: "other" })).status).toBe(404);

    const response = await a.form(`${details}delete/`, {
      post_id: post.id!,
      page: "2",
      status: "published",
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `/admin/sites/${a.site.slug}/${details}?status=published&page=2&notice=post_deleted`,
    );
    expect((await a.row(url)).deleted_at).not.toBeNull();
    expect(hooks).toMatchObject([{ event: "post.deleted", postUrl: url }]);
    expect(await (await a.get(details)).text()).toContain("Restore post");

    await a.form(`${details}restore/`, { post_id: post.id! });
    expect(await a.row(url)).toMatchObject({ deleted_at: null, status: "published" });
    expect(hooks).toMatchObject([{ event: "post.deleted" }, { event: "post.undeleted" }]);
  });

  it("deleting/ISC-4 filters posts by status and keeps the filter while browsing", async () => {
    const a = await setup();
    await a.create({ name: ["Live one"], content: ["x"] });
    await a.create({ name: ["Draft one"], content: ["x"], "post-status": ["draft"] });
    for (const [name, status] of [
      ["Gone one", "published"],
      ["Gone draft", "draft"],
    ] as const) {
      const url = await a.create({ name: [name], content: ["x"], "post-status": [status] });
      await a.micropub({ action: "delete", url });
    }
    const titles = async (query: string) => {
      const html = await (await a.get(`posts/${query}`)).text();
      return ["Live one", "Draft one", "Gone one", "Gone draft"].filter((t) => html.includes(t));
    };
    expect(await titles("")).toHaveLength(4);
    expect(await titles("?status=published")).toEqual(["Live one"]);
    expect(await titles("?status=draft")).toEqual(["Draft one"]);
    expect(await titles("?status=deleted")).toEqual(["Gone one", "Gone draft"]);
    expect(await titles("?status=nonsense")).toHaveLength(4);
    const list = await (await a.get("posts/?status=deleted")).text();
    expect(list).toContain("posts/article/gone-one/?status=deleted");
    const past = await a.get("posts/?status=deleted&page=9");
    expect(past.headers.get("location")).toContain("?status=deleted&page=1");
  });
});

describe("Deleting media in the admin", () => {
  it("deleting/ISC-5 erases every file and unlinks it from posts, keeping the others", async () => {
    const a = await setup();
    const first = await a.upload("first.jpg");
    const second = await a.upload("second.png", "image/png");
    const solo = await a.create({ photo: [first.url], content: ["Only photo"] });
    const pair = await a.create({
      photo: [
        { value: first.url, alt: "One" },
        { value: second.url, alt: "Two" },
      ],
      content: ["Two photos"],
    });
    const article = await a.create({ name: ["Essay"], content: ["Text"], photo: [second.url] });
    const gone = await a.create({ photo: [first.url], content: ["Deleted earlier"] });
    await a.micropub({ action: "delete", url: gone });
    const files = [await stored(testEnv.MEDIA), await stored(testEnv.MEDIA_ORIGINALS)];
    hooks = [];

    const confirm = await (await a.get(`media/${first.id}/delete/?page=1`)).text();
    const [drafts, unlinked] = confirm.split("is also removed from these posts");
    expect(drafts).toContain("Only photo");
    expect(drafts).not.toContain("Two photos");
    expect(unlinked).toContain("Two photos");
    const [, deleted] = confirm.split("These deleted posts also use the image");
    expect(deleted).toContain("Deleted earlier");

    const response = await a.form(`media/${first.id}/delete/`, { page: "1" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("notice=media_deleted");
    expect(hooks).toMatchObject([{ event: "media.deleted" }]);
    expect(await a.row(solo)).toMatchObject({ status: "draft", photos_json: "[]" });
    const kept = await a.row(pair);
    expect(kept.status).toBe("published");
    expect(JSON.parse(kept.photos_json!)).toEqual([{ value: second.url, alt: "Two" }]);
    expect(JSON.parse((await a.row(article)).photos_json!)).toEqual([{ value: second.url }]);
    expect(await stored(testEnv.MEDIA)).toBeLessThan(files[0]!);
    expect(await stored(testEnv.MEDIA_ORIGINALS)).toBe(files[1]! - 1);
    expect((await a.app.fetch(new Request(first.url), testEnv)).status).toBe(404);
    expect((await a.app.fetch(new Request(second.url), testEnv)).status).toBe(200);
    expect((await a.form(`media/${first.id}/delete/`)).status).toBe(404);

    // Its photo is gone, so the post can't come back as published.
    const { id, slug } = await a.row(gone);
    const restored = await a.form(`posts/photo/${slug}/restore/`, { post_id: id! });
    expect(restored.headers.get("location")).toContain("notice=post_restored_draft");
    expect(await a.row(gone)).toMatchObject({ status: "draft", deleted_at: null });
    expect(hooks).toHaveLength(1);
  });

  it("deleting/ISC-6 blocks a file used in a post's text", async () => {
    const a = await setup();
    const { url: image, id } = await a.upload("diagram.png", "image/png");
    const url = await a.create({ name: ["How it works"], content: [`See ![](${image})`] });
    hooks = [];
    expect(await (await a.get(`media/${id}/delete/`)).text()).toContain("still in use");
    const refused = await a.form(`media/${id}/delete/`);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("How it works");
    expect((await a.app.fetch(new Request(image), testEnv)).status).toBe(200);

    // A deleted post doesn't block it, but the owner is told.
    await a.micropub({ action: "delete", url });
    expect(await (await a.get(`media/${id}/delete/`)).text()).toContain(
      "It will be missing if you restore them",
    );
    expect((await a.form(`media/${id}/delete/`)).status).toBe(303);
  });

  it("deleting/ISC-7 keeps the asset listed when its files can't be erased", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await setup();
    const { id, url } = await a.upload("first.jpg");
    await a.create({ photo: [url], content: ["Pier"] });
    hooks = [];
    const failing = vi
      .spyOn(testEnv.MEDIA_ORIGINALS, "delete")
      .mockRejectedValueOnce(new Error("R2 is down"));
    const response = await a.form(`media/${id}/delete/`);
    failing.mockRestore();
    expect(response.headers.get("location")).toContain("notice=media_delete_failed");
    expect(await stored(testEnv.MEDIA_ORIGINALS)).toBe(1);

    // Uploading the same file again must not return the half-erased one.
    const again = await a.upload("first.jpg");
    expect(again.id).not.toBe(id);
    expect((await a.app.fetch(new Request(again.url), testEnv)).status).toBe(200);

    expect((await a.form(`media/${id}/delete/`)).headers.get("location")).toContain(
      "notice=media_deleted",
    );
    // The first attempt may have stopped before starting a build, so this one starts it too.
    expect(hooks).toHaveLength(2);
    expect(await stored(testEnv.MEDIA_ORIGINALS)).toBe(1);
    expect((await a.app.fetch(new Request(again.url), testEnv)).status).toBe(200);
  });

  it("deleting/ISC-8 never touches another Site's media", async () => {
    const a = await setup();
    const { id } = await a.upload("first.jpg");
    const other = await a.addSite("Other");
    const base = `/admin/sites/${other.slug}/`;
    expect((await a.get(`media/${id}/delete/`, base)).status).toBe(404);
    expect((await a.form(`media/${id}/delete/`, {}, base, other.id)).status).toBe(404);
    const noCsrf = await a.app.fetch(
      new Request(`${origin}/admin/sites/${a.site.slug}/media/${id}/delete/`, {
        method: "POST",
        headers: { Cookie: a.cookieHeader },
        body: new URLSearchParams({ site_id: a.site.id }),
      }),
      testEnv,
    );
    expect(noCsrf.status).toBe(403);
    expect(await stored(testEnv.MEDIA_ORIGINALS)).toBe(1);
  });
});
