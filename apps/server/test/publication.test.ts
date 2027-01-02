import { env } from "cloudflare:workers";
import { introspectWorkflowInstance } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { consumeBuilds } from "../src/deploy/build-events";
import { sha256Hex } from "../src/crypto";
import pages from "./fixtures/posse/pages.json";
import succeeded from "./fixtures/posse/workers-build-succeeded.json";
import started from "./fixtures/posse/workers-build-started.json";
import negative from "./fixtures/posse/workers-negative.json";
import proof from "./fixtures/posse/workers-production.json";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { connect, settings, changeDryRun } from "../src/ferryman/account";
import { D1PostRepository } from "../src/posts/post-repo";
import {
  type Deployment,
  deploymentSucceeded,
  expireWaits,
  publication,
  windowMs,
  startWait as schedule,
  probe,
} from "../src/publication/publication";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const bindings = env as unknown as Bindings;
const db = bindings.DB;
const origin = "http://localhost:8787";
const app = createApp({
  githubClient: createMockGitHubClient({
    "owner-code": { id: "1001", login: "owner" },
    "alice-code": { id: "1002", login: "alice" },
  }),
});
const posts = new D1PostRepository(db);
const jobs: { postId: string; attempt: number }[] = [];
const testEnv: Bindings = {
  ...bindings,
  BLUESKY: {
    createBatch: (options: WorkflowBatchCreateOptions<{ deployment: Deployment }>) =>
      bindings.BLUESKY.createBatch(options),
    create: async ({ params }: { params: (typeof jobs)[number] }) => {
      jobs.push(params);
    },
  } as unknown as Bindings["BLUESKY"],
};
let ready: Set<string>;
let checks: string[];
beforeEach(async () => {
  await resetDb(db);
  jobs.length = 0;
  ready = new Set();
  checks = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      checks.push(url);
      return new Response(null, { status: ready.has(url) ? 200 : 404 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const status = async (id: string) => (await publication(db, id))?.status;
const check = (job: (typeof jobs)[number], last: boolean) => probe(testEnv, job, last);

async function setup(
  name = "Garden",
  publicUrl = `https://${name.toLowerCase()}.example.org`,
  worker = testEnv,
) {
  const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, worker);
  const admin = (path: string, values?: Record<string, string>) =>
    app.fetch(
      new Request(origin + path, {
        method: values ? "POST" : "GET",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: values ? JSON.stringify(values) : undefined,
      }),
      worker,
    );
  const siteResponse = await admin("/admin/sites", {
    name,
    site_url: publicUrl,
  });
  const { site } = await siteResponse.json<{ site: { id: string; slug: string } }>();
  const path = `/admin/sites/${site.slug}/`;
  const tokenResponse = await admin("/admin/tokens", {
    name,
    site_id: site.id,
    scopes: "create update read draft delete",
  });
  const { token } = await tokenResponse.json<{ token: string }>();
  const form = (endpoint: string, fields: Record<string, string>) =>
    app.fetch(
      new Request(origin + path + endpoint, {
        method: "POST",
        headers: { Cookie: cookieHeader },
        body: new URLSearchParams({ site_id: site.id, csrf_token: csrfToken, ...fields }),
      }),
      worker,
    );
  // A Site is tracked while anything needs to know when its posts go live.
  const track = () =>
    db.prepare("INSERT INTO site_destinations VALUES(?,'test')").bind(site.id).run();
  const view = async (endpoint = "edit/") =>
    (
      await app.fetch(
        new Request(origin + path + endpoint, { headers: { Cookie: cookieHeader } }),
        worker,
      )
    ).text();
  const micropub = (data?: object, query = "") =>
    app.fetch(
      new Request(origin + "/micropub" + query, {
        method: data ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      }),
      worker,
    );
  const create = async (properties: object = {}) => {
    const res = await micropub({
      type: ["h-entry"],
      properties: { content: ["Hello"], ...properties },
    });
    expect(res.status).toBe(201);
    return (await posts.findByUrl(site.id, res.headers.get("location")!))!;
  };
  const toggle = async (enabled: boolean, html?: string) => {
    const page = html ?? (await view());
    const revision = page.match(/name="site_edit_revision" value="(\d+)"/)?.[1];
    return form("", {
      site_edit_revision: revision!,
      crossposting_present: "true",
      ...(enabled ? { crossposting: "true" } : {}),
    });
  };
  const api = async (scopes: string) => {
    const response = await admin("/admin/tokens", {
      site_id: site.id,
      name: `Client ${scopes}`,
      scopes,
    });
    const { token: clientToken } = await response.json<{ token: string }>();
    return (url: string, body?: object, siteId = site.id) => {
      const query = new URLSearchParams({
        url,
        "mp-destination": `${origin}/destinations/${siteId}`,
      });
      return app.fetch(
        new Request(`${origin}/syndication${body ? "/retry" : ""}?${query}`, {
          method: body ? "POST" : "GET",
          headers: { Authorization: `Bearer ${clientToken}`, "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        }),
        worker,
      );
    };
  };
  return { path, site, track, view, form, micropub, create, toggle, api };
}

it("ferryman/ISC-4 ISC-5 opts in one Site, preserves old posts and rejects stale forms", async () => {
  const a = await setup();
  const b = await setup("Journal");
  const enabled = /name="crossposting"[^>]*checked/;
  expect(await a.view()).not.toMatch(enabled);
  await a.toggle(true);
  expect(await a.view()).not.toMatch(enabled);
  await db
    .prepare(`INSERT INTO ferryman_accounts(user_id,encrypted_key,networks,revision)
    SELECT user_id,X'01','["THREADS"]','test' FROM sites WHERE id=?`)
    .bind(a.site.id)
    .run();
  const old = await a.create({ name: ["Earlier"] });
  const first = await a.view();
  await a.toggle(true, first);
  expect(await a.view()).toMatch(enabled);
  expect(await b.view()).not.toMatch(enabled);
  await b.toggle(true);
  expect(await (await setup("New")).view()).not.toMatch(enabled);
  await a.toggle(false);
  await a.toggle(true, first);
  expect(await a.view()).not.toMatch(enabled);
  const later = await a.create({ name: ["Later"] });
  expect(await publication(db, old.id)).toBeNull();
  expect(await publication(db, later.id)).toBeNull();
  expect(jobs).toHaveLength(0);
});

const networks = ["TWITTER", "THREADS", "MASTODON", "BLUESKY"];
async function ferryman() {
  const a = await setup();
  const owner = (await db
    .prepare("SELECT user_id FROM sites WHERE id=?")
    .bind(a.site.id)
    .first<string>("user_id"))!;
  const requests: { platforms: string[]; dryRun: boolean; text: string; imageUrls?: string[] }[] =
    [];
  const provider = {
    page: () => new Response(null, { status: 404 }),
    connections: networks,
    send: () => Response.json({ preview: true }),
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://ferryman.io/api/v1/connections")
      return Response.json({
        platforms: provider.connections.map((platform) => ({
          platform,
          connected: true,
          username: "test",
        })),
      });
    if (url === "https://ferryman.io/api/v1/posts") {
      requests.push(JSON.parse(String(init?.body)));
      return provider.send();
    }
    checks.push(url);
    if (new Headers(init?.headers).has("authorization")) throw new Error("Credential on probe");
    return provider.page();
  });
  const html = (body: string) => {
    provider.page = () =>
      new Response(`<body><article>${body}</article></body>`, {
        headers: { "Content-Type": "text/html" },
      });
  };
  const mode = async (dryRun: boolean) =>
    changeDryRun(db, owner, (await settings(db, owner))!.revision, dryRun);
  expect(await connect(testEnv, owner, "synthetic-key")).toBe(true);
  await a.toggle(true);
  return { ...a, provider, html, mode, requests, owner };
}

describe("Ferryman publication", () => {
  it("ISC-6–8 ISC-11 ISC-14 previews a published draft only after its body matches", async () => {
    const a = await ferryman();
    await a.create();
    for (const visibility of ["private", "unlisted"])
      await a.create({ name: ["Invisible"], visibility: [visibility] });
    const draft = await a.create({
      name: ["Garden"],
      summary: ["Short"],
      "post-status": ["draft"],
    });
    expect(jobs).toHaveLength(0);
    await a.micropub({
      action: "update",
      url: draft.canonicalUrl,
      replace: { "post-status": ["published"] },
    });
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(await check(job, false)).toBe(false);
    for (const body of ["Home", "<h1>Garden</h1>Earlier<script>Hello</script>"]) {
      a.html(body);
      expect(await check(job, false)).toBe(false);
    }
    expect(a.requests).toHaveLength(0);
    a.html("<h1>Garden</h1><p>Hello</p>");
    await check(job, true);
    await check(job, true);
    expect(a.requests).toHaveLength(1);
    expect(a.requests[0]).toMatchObject({
      dryRun: true,
      text: `Garden\n\nShort\n\n${draft.canonicalUrl}`,
    });
    expect(a.requests[0]!.platforms.sort()).toEqual([...networks].sort());
    expect((await posts.findById(draft.id))?.syndication).toBeUndefined();
  });
  it("ISC-8 ISC-15 accepts one verified deployment and allows manual recheck after timeout", async () => {
    const a = await ferryman();
    await a.mode(false);
    await db.prepare("INSERT INTO publication_sources VALUES(?,'example')").bind(a.site.id).run();
    const post = await a.create({ name: ["Title"] });
    a.html("<h1>Title</h1>Hello");
    a.provider.send = () =>
      Response.json(
        { posted: true, results: networks.map((platform) => ({ platform, success: true })) },
        { status: 201 },
      );
    await check(jobs[0]!, false);
    expect(a.requests).toHaveLength(0);
    const event = { source: "example", id: "deploy", startedAt: Date.now() };
    await deploymentSucceeded(testEnv, event);
    await deploymentSucceeded(testEnv, event);
    expect(a.requests).toHaveLength(1);
    expect(a.requests[0]?.dryRun).toBe(false);
    expect(a.requests[0]?.platforms.sort()).toEqual([...networks].sort());
    await a.micropub({ action: "update", url: post.canonicalUrl, replace: { content: ["Later"] } });
    await a.micropub({ action: "delete", url: post.canonicalUrl });
    await a.micropub({ action: "undelete", url: post.canonicalUrl });
    expect(jobs).toHaveLength(1);
    const later = await a.create({ name: ["Title"] });
    await expireWaits(db, Date.now() + 16 * 60000);
    expect(await status(later.id)).toBe("failed");
    expect(await schedule(testEnv, later, 1)).toBe(true);
    await probe(testEnv, jobs.at(-1)!, false, "example", true);
    expect(a.requests).toHaveLength(2);
  });
  it.each(["edit", "delete", "private", "toggle", "preview", "live", "key", "networks"])(
    "ISC-9 ISC-10 stops stale work: %s",
    async (change) => {
      const a = await ferryman();
      if (change === "preview") await a.mode(false);
      const post = await a.create({ name: ["Title"] });
      const url = post.canonicalUrl;
      if (change === "edit")
        await a.micropub({ action: "update", url, replace: { content: ["Changed"] } });
      if (change === "private")
        await a.micropub({ action: "update", url, replace: { visibility: ["private"] } });
      if (change === "delete") await a.micropub({ action: "delete", url });
      if (change === "toggle") {
        await a.toggle(false);
        await a.toggle(true);
      }
      if (change === "preview" || change === "live") await a.mode(change === "preview");
      if (change === "key") await connect(testEnv, a.owner, "replacement");
      if (change === "networks") a.provider.connections = ["MASTODON"];
      a.html("<h1>Title</h1>Hello");
      await check(jobs[0]!, true);
      expect(a.requests).toHaveLength(0);
    },
  );
  it.each([1, 5])(
    "ISC-12 sends the first four public images in order from %i photos",
    async (count) => {
      const a = await ferryman();
      const photo = Array.from({ length: count }, (_, i) => `https://images.example.org/${i}.webp`);
      const post = await a.create({ photo });
      a.html("Hello" + photo.map((src) => `<img src="${src}">`).join(""));
      await check(jobs[0]!, true);
      expect(a.requests[0]).toMatchObject({
        text: `Hello\n\n${post.canonicalUrl}`,
        imageUrls: photo.slice(0, 4),
      });
    },
  );
  it.each(["bookmark-of", "in-reply-to"])(
    "ISC-13 checks the local page and preserves the full %s comment",
    async (prop) => {
      const a = await ferryman();
      const url = "https://external.example.org/entry";
      const content = "Long comment ".repeat(70).trim();
      const post = await a.create({ [prop]: [url], content: [content], name: ["Target"] });
      a.html(`<a href="${url}">Original</a>${content}`);
      await check(jobs[0]!, true);
      expect(checks).toEqual([post.canonicalUrl]);
      expect(a.requests[0]?.text).toBe(`${content}\n\n${url}`);
    },
  );
});

function published(failed?: string) {
  return Response.json(
    {
      posted: true,
      results: networks.map((platform) =>
        platform === failed
          ? { platform, success: false, error: "private provider detail" }
          : { platform, success: true, url: `https://social.example.org/${platform}` },
      ),
    },
    { status: 201 },
  );
}

describe("Ferryman Admin", () => {
  it("ISC-16 ISC-17 counts actual publications and claims a confirmed failure once", async () => {
    const a = await ferryman();
    await a.mode(false);
    const post = await a.create({ name: ["Title"] });
    const path = `posts/article/${post.slug}/`;
    expect(await a.view("posts/")).toContain("Waiting for website");
    a.html("<h1>Title</h1>Hello");
    a.provider.send = () => published("THREADS");
    await check(jobs[0]!, true);
    expect(await a.view("posts/")).toContain("3/4 shared");
    const details = await a.view(path);
    expect(details).toContain("Retry THREADS");
    expect(details).not.toContain("private provider detail");
    expect(details).toContain('href="https://social.example.org/BLUESKY"');
    const fields = {
      post_id: post.id,
      retry_id: details.match(/name="retry_id" value="([^"]+)"/)![1]!,
    };
    const retry = () => a.form(path + "retry-sharing/", fields);
    a.provider.send = () => published();
    const responses = await Promise.all([retry(), retry()]);
    expect(responses.map((r) => r.status).sort()).toEqual([303, 409]);
    expect((await retry()).status).toBe(409);
    expect(a.requests.map((r) => r.platforms.length)).toEqual([4, 1]);
    expect(a.requests[1]!.platforms).toEqual(["THREADS"]);
    expect(await a.view(path)).toContain("4/4 shared");
  });
  it("ISC-17 never retries an ambiguous outcome", async () => {
    const a = await ferryman();
    await a.mode(false);
    const post = await a.create({ name: ["Title"] });
    a.html("<h1>Title</h1>Hello");
    a.provider.send = () => {
      throw new Error("timeout");
    };
    await check(jobs[0]!, true);
    const details = await a.view(`posts/article/${post.slug}/`);
    expect(details).toContain("Check the network");
    expect(details).not.toContain("retry-sharing/");
    expect(a.requests).toHaveLength(1);
  });
  it.each(["retry", "mode", "site", "withdraw"])(
    "ISC-17 keeps previews safe: %s",
    async (action) => {
      const a = await ferryman();
      const post = await a.create({ name: ["Title"] });
      a.html("<h1>Title</h1>Hello");
      a.provider.send = () => new Response("rejected", { status: 429 });
      await check(jobs[0]!, true);
      const path = `posts/article/${post.slug}/`;
      const details = await a.view(path);
      const fields = {
        post_id: post.id,
        retry_id: details.match(/name="retry_id" value="([^"]+)"/)![1]!,
      };
      if (action === "mode") await a.mode(false);
      if (action === "site") await a.toggle(false);
      if (action === "withdraw") await a.micropub({ action: "delete", url: post.canonicalUrl });
      a.provider.send = () => Response.json({ preview: true });
      const res = await a.form(path + "retry-sharing/", fields);
      expect(res.status).toBe(action === "retry" ? 303 : 409);
      expect(a.requests).toHaveLength(action === "retry" ? 2 : 1);
      expect(a.requests.every((r) => r.dryRun)).toBe(true);
      if (action === "retry") expect(await a.view(path)).toContain("Preview only");
    },
  );
});

describe("Ferryman client API", () => {
  it("ISC-18 scopes results to the selected Site and post visibility", async () => {
    const a = await ferryman();
    const b = await setup("Other");
    const read = await a.api("read");
    const other = await b.api("read");
    const post = await a.create({ name: ["Title"] });
    const url = post.canonicalUrl;
    expect((await other(url)).status).toBe(404);
    expect((await other(url, undefined, a.site.id)).status).toBe(403);
    const draft = await a.create({ "post-status": ["draft"] });
    expect((await read(draft.canonicalUrl)).status).toBe(404);
    const hidden = await a.create({ visibility: ["private"] });
    expect((await read(hidden.canonicalUrl)).status).toBe(404);
    const editor = await a.api("read update");
    expect((await editor(hidden.canonicalUrl)).status).toBe(200);
    const pending = await read(url);
    expect(pending.headers.get("cache-control")).toBe("no-store");
    expect(await pending.json()).toMatchObject({ sharing: { website: "waiting", dryRun: true } });
    a.html("<h1>Title</h1>Hello");
    await check(jobs[0]!, true);
    const preview = await read(url);
    expect(await preview.json()).toMatchObject({
      sharing: {
        website: "ready",
        dryRun: true,
        networks: networks.map(() => ({ status: "preview", url: null, retryId: null })),
      },
    });
    await a.micropub({ action: "delete", url });
    expect((await read(url)).status).toBe(404);
  });
  it("ISC-19 ISC-20 retries one original failure and merges successful links exactly once", async () => {
    const a = await ferryman();
    await a.mode(false);
    const read = await a.api("read");
    const write = await a.api("read update");
    const other = await (await setup("Journal")).api("read update");
    const post = await a.create({ name: ["Title"] });
    const url = post.canonicalUrl;
    a.html("<h1>Title</h1>Hello");
    a.provider.send = () => published("THREADS");
    await check(jobs[0]!, true);
    for (const name of ["BLUESKY", "OLD"])
      await db
        .prepare(`INSERT INTO destination_deliveries(post_id,destination,status,attempt,updated_at,url)
      VALUES(?,?,'published',1,?,?)`)
        .bind(post.id, name, post.updatedAt, `https://social.example.org/${name}`)
        .run();
    const source = await a.micropub(undefined, `?q=source&url=${encodeURIComponent(url)}`);
    const entry = await source.json<{ properties: { syndication: string[] } }>();
    expect(entry.properties.syndication.sort()).toEqual(
      ["BLUESKY", "MASTODON", "OLD", "TWITTER"].map((n) => `https://social.example.org/${n}`),
    );
    const restricted = await read(url);
    expect(await restricted.json()).toMatchObject({
      sharing: { networks: networks.map(() => ({ retryId: null })) },
    });
    const result = await (
      await write(url)
    ).json<{ sharing: { networks: { network: string; retryId: string | null }[] } }>();
    expect(JSON.stringify(result)).not.toMatch(/private provider detail|synthetic-key/);
    const retryId = result.sharing.networks.find((n) => n.network === "THREADS")!.retryId;
    expect(retryId).toBeTruthy();
    expect((await read(url, { retryId })).status).toBe(403);
    expect((await other(url, { retryId }, a.site.id)).status).toBe(403);
    const another = await a.create({ name: ["Another"] });
    expect((await write(another.canonicalUrl, { retryId })).status).toBe(409);
    for (const extra of [{ dryRun: false }, { network: "TWITTER" }, { text: "changed" }])
      expect((await write(url, { retryId, ...extra })).status).toBe(400);
    a.provider.send = () => published();
    expect((await write(url, { retryId })).status).toBe(204);
    expect((await write(url, { retryId })).status).toBe(409);
    expect(a.requests).toHaveLength(2);
    expect(a.requests[1]!.platforms).toEqual(["THREADS"]);
    expect((await posts.findById(post.id))!.syndication).toHaveLength(5);
  });
  it("ISC-18 ISC-19 documents operations and withholds retries after an uncertain send", async () => {
    const a = await ferryman();
    const api = await a.api("read update");
    const post = await a.create({ name: ["Title"] });
    a.html("<h1>Title</h1>Hello");
    a.provider.send = () => new Response("private provider detail", { status: 503 });
    await check(jobs[0]!, true);
    expect(await (await api(post.canonicalUrl)).json()).toMatchObject({
      sharing: {
        networks: networks.map(() => ({ status: "uncertain", retryId: null })),
      },
    });
    const spec = await app.fetch(new Request(`${origin}/openapi.json`), testEnv);
    expect(await spec.json()).toMatchObject({
      paths: {
        "/syndication": { get: { description: expect.stringContaining("Requires read") } },
        "/syndication/retry": { post: { description: expect.stringContaining("Requires update") } },
      },
    });
  });
});

describe("Live-post detection", () => {
  it("posse/ISC-5 posse/ISC-6 runs the Workflow until timeout", async () => {
    const a = await setup();
    await a.track();
    const post = await a.create();
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(bindings.BLUESKY, id);
    await instance.modify((m) => m.disableSleeps());
    await bindings.BLUESKY.create({ id, params: jobs[0]! });
    await instance.waitForStatus("complete");
    expect(checks).toEqual(Array(30).fill(post.canonicalUrl));
    expect(await publication(db, post.id)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("15 minutes"),
    });
    expect(await a.view(`posts/note/${post.slug}/`)).toContain("15 minutes");
  });

  it("posse/ISC-16 records first publication even if scheduling never starts, and can be retried", async () => {
    const a = await setup();
    await a.track();
    const draft = await a.create({ "post-status": ["draft"] });
    await db.prepare("UPDATE posts SET status='published' WHERE id=?").bind(draft.id).run();
    expect(await publication(db, draft.id)).toMatchObject({ status: "waiting", attempt: 0 });
    await expireWaits(db, Date.now() + 16 * 60000);
    expect(await publication(db, draft.id)).toMatchObject({ status: "failed", attempt: 0 });
    expect(await schedule(testEnv, (await posts.findById(draft.id))!, 0)).toBe(true);
  });

  it("rejects an HTTP permalink before starting the Workflow", async () => {
    const a = await setup("Plain", "http://plain.example.org");
    await a.track();
    const post = await a.create();
    expect(jobs).toHaveLength(0);
    expect(await publication(db, post.id)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("HTTPS"),
    });
  });

  it("does not probe a live page after the deadline", async () => {
    const a = await setup();
    await a.track();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(new Date(Date.now() - 20 * 60000).toISOString(), post.id)
      .run();
    await check(jobs[0]!, false);
    expect(checks).toHaveLength(0);
    expect(await publication(db, post.id)).toMatchObject({ status: "failed" });
  });

  const buildsEnv = {
    ...testEnv,
    BUILDS_QUEUE: "builds",
    DEPLOYMENT_READ_TOKEN: "read-only-sentinel",
  };
  function buildBatch(...events: unknown[]) {
    const messages = events.map((body) => ({
      id: crypto.randomUUID(),
      timestamp: new Date(),
      attempts: 1,
      body,
      ack: vi.fn(),
      retry: vi.fn(),
    }));
    return { queue: "builds", messages };
  }
  async function eventSite(source: string) {
    const a = await setup();
    await a.track();
    await db.prepare("INSERT INTO publication_sources VALUES(?,?)").bind(a.site.id, source).run();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    return { ...a, post };
  }
  const { accountId, eventSubscriptionId } = succeeded.metadata;
  const workerSource = `workers:${accountId}:example-site:${eventSubscriptionId}:main`;
  const pagesSource = `pages:${pages.success.account_id}:${pages.success.data.project_id}`;

  it("posse/ISC-20 rejects unknown sources and non-production builds before probing", async () => {
    const { post } = await eventSite(workerSource);
    const event = succeeded;
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(event.payload.createdAt, post.id)
      .run();
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse(negative.failed.metadata.eventTimestamp) + 1000,
    );
    const batch = buildBatch(
      null,
      {},
      started,
      ...Object.values(negative),
      { ...event, type: "cf.workersBuilds.worker.build.canceled" },
      { ...event, source: { ...event.source, workerName: "different" } },
      { ...event, metadata: { ...event.metadata, accountId: "f".repeat(32) } },
      { ...event, metadata: { ...event.metadata, eventSubscriptionId: "f".repeat(32) } },
      { ...event, metadata: { ...event.metadata, eventSchemaVersion: 2 } },
      { ...event, payload: { ...event.payload, buildTriggerMetadata: { branch: "preview" } } },
      { ...event, payload: { ...event.payload, buildOutcome: "fail" } },
      { ...event, payload: { ...event.payload, createdAt: "invalid" } },
      {
        ...event,
        metadata: { ...event.metadata, eventTimestamp: new Date(Date.now() + 60000).toISOString() },
      },
    );
    vi.mocked(fetch).mockClear();
    await consumeBuilds(batch, buildsEnv);
    await consumeBuilds({ ...buildBatch(event), queue: "wrong" }, buildsEnv);
    await consumeBuilds(buildBatch(event), testEnv);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([workerSource, pagesSource])(
    "posse/ISC-17 posse/ISC-22 never revives an expired wait for %s",
    async (source) => {
      const a = await eventSite(source);
      const expired = new Date(Date.now() - windowMs - 9000).toISOString();
      await db
        .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
        .bind(expired, a.post.id)
        .run();
      await expireWaits(db, Date.now());
      const now = new Date().toISOString();
      const scheduleBatch = vi.spyOn(testEnv.BLUESKY, "createBatch");
      vi.mocked(fetch).mockClear();
      if (source === workerSource) {
        await consumeBuilds(
          buildBatch({
            ...succeeded,
            metadata: { ...succeeded.metadata, eventTimestamp: now },
            payload: { ...succeeded.payload, createdAt: now, stoppedAt: now },
          }),
          buildsEnv,
        );
      } else {
        await callbackFor(a.site.id)({
          ...pages.success,
          data: { ...pages.success.data, timestamp: now },
        });
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(scheduleBatch).not.toHaveBeenCalled();
      expect(await publication(db, a.post.id)).toMatchObject({
        status: "failed",
        started_at: expired,
        error: expect.stringContaining("15 minutes"),
      });
    },
  );

  it("posse/ISC-20 requires the current 100% version to map back to this exact successful build", async () => {
    const { post } = await eventSite(workerSource);
    const { createdAt, stoppedAt } = succeeded.payload;
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(createdAt, post.id)
      .run();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(stoppedAt) + 1000);
    const notify = () => consumeBuilds(buildBatch(succeeded), buildsEnv);
    const transient = buildBatch(succeeded);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await consumeBuilds(transient, buildsEnv);
    expect(transient.messages[0]?.retry).toHaveBeenCalled();
    const split = structuredClone(proof.deployments);
    split.result.deployments[0]!.versions[0]!.percentage = 50;
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(split));
    await notify();
    for (const change of [
      { build_uuid: crypto.randomUUID() },
      { created_on: stoppedAt },
      { build_outcome: "fail" },
      { build_trigger_metadata: { branch: "preview" } },
      { status: "running" },
    ]) {
      const other = structuredClone(proof.versions);
      Object.assign(Object.values(other.result.builds)[0]!, change);
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json(proof.deployments))
        .mockResolvedValueOnce(Response.json(other));
      await notify();
    }
    expect(checks).toEqual([]);
    expect((await publication(db, post.id))?.status).toBe("waiting");
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(proof.deployments))
      .mockResolvedValueOnce(Response.json(proof.versions));
    await notify();
    expect(checks).toEqual([post.canonicalUrl]);
  });

  it("posse/ISC-20 checks another Site in the same batch while the first is still loading", async () => {
    const a = await eventSite(workerSource);
    const b = await setup("Trees");
    await b.track();
    const other = structuredClone(succeeded);
    other.source.workerName = "_trees_site";
    other.metadata.eventSubscriptionId = "c".repeat(32);
    other.payload.buildUuid = crypto.randomUUID();
    await db
      .prepare("INSERT INTO publication_sources VALUES(?,?)")
      .bind(
        b.site.id,
        `workers:${accountId}:_trees_site:${other.metadata.eventSubscriptionId}:main`,
      )
      .run();
    const two = await b.create();
    ready.add(two.canonicalUrl);
    await db
      .prepare("UPDATE publication_waits SET started_at=?")
      .bind(succeeded.payload.createdAt)
      .run();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(succeeded.payload.stoppedAt) + 10000);
    const version = crypto.randomUUID();
    const live = structuredClone(proof.deployments);
    live.result.deployments[0]!.versions[0]!.version_id = version;
    const build = {
      ...Object.values(proof.versions.result.builds)[0],
      build_uuid: other.payload.buildUuid,
    };
    const original = vi.mocked(fetch).getMockImplementation()!;
    let release!: () => void;
    const secondChecked = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "api.cloudflare.com") {
        if (url.pathname.endsWith("/deployments"))
          return Response.json(url.pathname.includes("/_trees_site/") ? live : proof.deployments);
        if (url.searchParams.get("version_ids") === version)
          return Response.json({ success: true, result: { builds: { [version]: build } } });
        return Response.json(proof.versions);
      }
      if (url.href === two.canonicalUrl) release();
      if (url.href === a.post.canonicalUrl) await secondChecked;
      return original(input, init);
    });
    await consumeBuilds(buildBatch(succeeded, other), buildsEnv);
    expect(checks.sort()).toEqual([a.post.canonicalUrl, two.canonicalUrl].sort());
  });

  it("posse/ISC-20 posse/ISC-21 deduplicates reordered batches and checks only remaining posts on a later live version", async () => {
    const a = await eventSite(workerSource);
    const two = await a.create();
    await db
      .prepare("UPDATE publication_waits SET started_at=?")
      .bind(succeeded.payload.createdAt)
      .run();
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse(succeeded.payload.stoppedAt) + 10000);
    const original = vi.mocked(fetch).getMockImplementation()!;
    const live = structuredClone(proof);
    const api: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname !== "api.cloudflare.com") return original(input, init);
      api.push(url.pathname + url.search);
      if (
        new Headers(init?.headers).get("Authorization") !== "Bearer read-only-sentinel" ||
        init?.redirect !== "manual"
      )
        throw new Error("missing deployment authorization");
      return Response.json(
        url.pathname.endsWith("/deployments") ? live.deployments : live.versions,
      );
    });
    const batch = buildBatch(succeeded, started, succeeded);
    await consumeBuilds(batch, buildsEnv);
    await consumeBuilds(batch, buildsEnv);
    expect(api).toEqual([
      `/client/v4/accounts/${accountId}/workers/scripts/example-site/deployments?per_page=1`,
      `/client/v4/accounts/${accountId}/builds/builds?version_ids=aaaaaaaa-2222-4333-8444-555555555555`,
    ]);
    expect(checks.sort()).toEqual([a.post.canonicalUrl, two.canonicalUrl].sort());
    ready.add(two.canonicalUrl);
    const next = structuredClone(succeeded);
    next.payload.createdAt = new Date(Date.parse(next.payload.createdAt) + 1000).toISOString();
    next.payload.buildUuid = crypto.randomUUID();
    const version = crypto.randomUUID();
    live.deployments.result.deployments[0]!.versions[0]!.version_id = version;
    Object.assign(live.versions.result.builds, {
      [version]: {
        ...Object.values(proof.versions.result.builds)[0],
        build_uuid: next.payload.buildUuid,
        created_on: next.payload.createdAt,
      },
    });
    await consumeBuilds(buildBatch(next, succeeded), buildsEnv);
    expect(checks.slice(2)).toEqual([two.canonicalUrl]);
    clock.mockReturnValue(Date.parse(next.payload.createdAt) + windowMs + 1);
    await consumeBuilds(buildBatch(next), buildsEnv);
    expect(api).toHaveLength(4);
  });

  const sentinel = "test-pages-webhook-secret-sentinel";
  function callbackFor(site: string, other = "other") {
    const secrets = { [site]: sentinel, [other]: "a-different-pages-secret-sentinel" };
    return (body: unknown, secret = sentinel) =>
      app.fetch(
        new Request(`${origin}/hooks/pages/${site}`, {
          method: "POST",
          headers: secret ? { "cf-webhook-auth": secret } : {},
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
        { ...testEnv, PAGES_WEBHOOK_SECRETS: JSON.stringify(secrets) },
      );
  }

  it("posse/ISC-18 authenticates the target Site before accepting Pages notifications", async () => {
    const a = await eventSite(pagesSource);
    const b = await setup("Other");
    const notify = callbackFor(a.site.id, b.site.id);
    const log = vi.spyOn(console, "error");
    const create = vi.spyOn(testEnv.BLUESKY, "createBatch");
    for (const secret of ["", "invalid", "a-different-pages-secret-sentinel"]) {
      const response = await notify(pages.success, secret);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain(sentinel);
    }
    expect((await notify("a".repeat(65537))).status).toBe(413);
    expect(JSON.stringify(log.mock.calls)).not.toContain(sentinel);
    expect(create).not.toHaveBeenCalled();
    expect(checks).toEqual([]);
  });

  it("posse/ISC-19 posse/ISC-22 admits only a fresh mapped Pages success and ignores notification URLs", async () => {
    const a = await eventSite(pagesSource);
    const notify = callbackFor(a.site.id);
    const start = Date.parse(pages.success.data.timestamp);
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(new Date(start - 500).toISOString(), a.post.id)
      .run();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + 1000);
    const create = vi.spyOn(testEnv.BLUESKY, "createBatch");
    for (const message of [
      pages.destinationTest,
      pages.policyTest,
      pages.started,
      pages.preview,
      pages.failed,
      "bad-json",
      {},
      { ...pages.success, account_id: "f".repeat(32) },
      { ...pages.success, data: { ...pages.success.data, project_id: crypto.randomUUID() } },
      { ...pages.success, data: { ...pages.success.data, timestamp: "invalid" } },
      {
        ...pages.success,
        data: { ...pages.success.data, timestamp: new Date(start + 5000).toISOString() },
      },
    ]) {
      expect((await notify(message)).status).toBe(200);
    }
    expect(create).not.toHaveBeenCalled();
    const message = {
      ...pages.success,
      data: { ...pages.success.data, preview_url: "https://untrusted.example.org/" },
    };
    const id = `pages-${await sha256Hex(`${pagesSource}:${message.data.deployment_id}`)}`;
    await using instance = await introspectWorkflowInstance(bindings.BLUESKY, id);
    await instance.modify((m) =>
      m.mockStepError({ name: "check deployed pages" }, new Error("D1 unavailable"), 1),
    );
    const responses = await Promise.all([notify(message), notify(message)]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain(sentinel);
    }
    await instance.waitForStatus("complete");
    expect(checks).toEqual([a.post.canonicalUrl]);
    create.mockClear();
    clock.mockReturnValue(start + windowMs + 1);
    await notify(message);
    expect(create).not.toHaveBeenCalled();
  });

  it("posse/ISC-17 waits for an event without polling and expires missing notifications", async () => {
    const a = await setup();
    await a.track();
    await db.prepare("INSERT INTO publication_sources VALUES(?,?)").bind(a.site.id, "test").run();
    const post = await a.create();
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(bindings.BLUESKY, id);
    await instance.modify((m) => m.disableSleeps());
    await bindings.BLUESKY.create({ id, params: jobs[0]! });
    await instance.waitForStatus("complete");
    expect(checks).toEqual([]);
    expect((await publication(db, post.id))?.status).toBe("failed");
  });

  it("posse/ISC-21 posse/ISC-22 probes only pending posts for the mapped Site once per distinct deployment", async () => {
    const a = await setup();
    const other = await setup("Trees");
    await a.track();
    await other.track();
    await db.prepare("INSERT INTO publication_sources VALUES(?,?)").bind(a.site.id, "test").run();
    const one = await a.create(),
      two = await a.create();
    await other.create();
    const startedAt = Date.parse((await publication(db, two.id))!.started_at) + 100;
    const clock = vi.spyOn(Date, "now").mockReturnValue(startedAt + 1000);
    const deploy = (id: string, at: number) =>
      deploymentSucceeded(testEnv, { source: "test", id, startedAt: at });
    ready.add(one.canonicalUrl);
    await deploy("old", startedAt - 60000);
    expect(checks).toEqual([]);
    await Promise.all([deploy("first", startedAt), deploy("first", startedAt)]);
    expect(checks.sort()).toEqual([one.canonicalUrl, two.canonicalUrl].sort());
    await deploy("older", startedAt - 1);
    expect(checks).toHaveLength(2);
    ready.add(two.canonicalUrl);
    await deploy("next", startedAt + 1);
    expect(checks.slice(2)).toEqual([two.canonicalUrl]);
    clock.mockRestore();
  });

  it("posse/ISC-27 keeps deployment credentials out of HTML probes and redirects", async () => {
    const { post } = await eventSite(workerSource);
    const { createdAt, stoppedAt } = succeeded.payload;
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(createdAt, post.id)
      .run();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(stoppedAt) + 1000);
    const page = post.canonicalUrl.replace(/\/$/, "") + ".html";
    const requests = vi.mocked(fetch).mockClear();
    requests
      .mockResolvedValueOnce(Response.json(proof.deployments))
      .mockResolvedValueOnce(Response.json(proof.versions))
      .mockResolvedValueOnce(Response.redirect(page))
      .mockResolvedValueOnce(new Response("Live"));
    await consumeBuilds(buildBatch(succeeded), buildsEnv);
    const probes = requests.mock.calls.slice(2, 4).map(([url, init]) => new Request(url, init));
    expect(probes.map((request) => request.url)).toEqual([post.canonicalUrl, page]);
    for (const request of probes) {
      expect(request.method).toBe("GET");
      expect(request.body).toBeNull();
      expect(request.redirect).toBe("manual");
      expect(Object.fromEntries(request.headers)).toEqual({
        accept: "text/html",
        "user-agent": "Micropub-CMS/1.0",
      });
    }
  });

  it("posse/ISC-27 reports a blocked final permalink check and offers a retry", async () => {
    const a = await setup();
    await a.track();
    const post = await a.create();
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }));
    await check(jobs[0]!, true);
    expect((await publication(db, post.id))?.error).toContain("HTTP 403");
  });

  it.each([
    [".html", true],
    ["/index.html", true],
    ["/", false],
    ["/404.html", false],
    ["https://127.0.0.1/private", false],
  ] as const)("checks canonical redirect %s safely", async (suffix, allowed) => {
    const a = await setup();
    await a.track();
    const post = await a.create();
    const redirect =
      suffix.startsWith(".") || suffix === "/index.html"
        ? post.canonicalUrl.replace(/\/$/, "") + suffix
        : new URL(suffix, post.canonicalUrl).href;
    vi.mocked(fetch).mockResolvedValueOnce(Response.redirect(redirect));
    ready.add(redirect);
    await check(jobs[0]!, false);
    expect(checks).toEqual(allowed ? [redirect] : []);
    expect(await status(post.id)).toBe(allowed ? "ready" : "waiting");
  });

  it.each(["edit", "delete", "unpublish"])(
    "posse/ISC-24 rechecks the post after a concurrent %s during readiness",
    async (action) => {
      const a = await setup();
      await a.track();
      const post = await a.create();
      vi.mocked(fetch).mockImplementationOnce(async () => {
        const change =
          action === "delete"
            ? { action }
            : {
                action: "update",
                replace:
                  action === "edit" ? { content: ["Current"] } : { "post-status": ["draft"] },
              };
        expect((await a.micropub({ ...change, url: post.canonicalUrl })).status).toBe(200);
        return new Response(null, { status: 200 });
      });
      await check(jobs[0]!, false);
      expect((await publication(db, post.id))?.status).toBe(action === "edit" ? "ready" : "failed");
    },
  );

  it("posse/ISC-13 posse/ISC-14 lets only the owner retry a failed check", async () => {
    const a = await setup();
    await a.track();
    const post = await a.create();
    const details = `posts/note/${post.slug}/`;
    expect(await a.view(details)).toContain("Waiting for public permalink");
    await check(jobs[0]!, true);
    expect(await a.view(details)).toContain("Retry Publication");
    const fields = { post_id: post.id, attempt: "1" };
    const retry = details + "retry/";
    expect((await a.form(retry, { ...fields, csrf_token: "bad" })).status).toBe(403);
    await new D1UserRepository(db).createUserWithIdentity({
      username: "alice",
      provider: "github",
      providerUserId: "1002",
      providerUsername: "alice",
    });
    const alice = await loginViaMockGitHub(app, testEnv, "alice-code");
    const stolen = await app.fetch(
      new Request(origin + a.path + retry, {
        method: "POST",
        headers: { Cookie: alice.cookieHeader },
        body: new URLSearchParams({ ...fields, site_id: a.site.id, csrf_token: alice.csrfToken }),
      }),
      testEnv,
    );
    expect(stolen.status).toBe(404);
    expect((await a.form(retry, fields)).status).toBe(303);
    ready.add(post.canonicalUrl);
    await check(jobs[1]!, false);
    expect(await status(post.id)).toBe("ready");
    const success = await a.view(details);
    expect(success).toContain("Public permalink confirmed");
    expect(success).not.toContain("Retry Publication");
    expect((await a.form(retry, fields)).status).toBe(409);
  });
});

describe("Sharing after its removal", () => {
  it("posse/ISC-35 has no sharing settings or routes, and tracks nothing by default", async () => {
    const a = await setup();
    const post = await a.create();
    expect(await publication(db, post.id)).toBeNull();
    expect(jobs).toEqual([]);
    for (const page of ["edit/", "posts/", `posts/note/${post.slug}/`])
      expect(await a.view(page)).not.toMatch(/bluesky|threads|syndicat/i);
    for (const path of ["threads/", "syndication/"])
      expect((await a.form(path, {})).status).toBe(404);
  });

  it("posse/ISC-36 keeps links from earlier shares in the API and Post Details", async () => {
    const a = await setup();
    const post = await a.create();
    const url = "https://bsky.app/profile/did:plc:example/post/abc";
    await db
      .prepare(`INSERT INTO destination_deliveries(post_id,destination,status,attempt,updated_at,url)
        VALUES(?,'bluesky','published',1,?,?)`)
      .bind(post.id, post.updatedAt, url)
      .run();
    const response = await a.micropub(
      undefined,
      `?q=source&url=${encodeURIComponent(post.canonicalUrl)}`,
    );
    const { properties } = await response.json<{ properties: { syndication: string[] } }>();
    expect(properties.syndication).toEqual([url]);
    expect(await a.view(`posts/note/${post.slug}/`)).toContain(`href="${url}"`);
  });

  it("posse/ISC-35 never sends a share that was queued before the removal", async () => {
    const a = await setup();
    await db.prepare("INSERT INTO site_destinations VALUES(?,'bluesky')").bind(a.site.id).run();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    await check(jobs[0]!, false);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([post.canonicalUrl]);
  });
});
