import { env } from "cloudflare:workers";
import { introspectWorkflowInstance } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import server from "../src/index";
import { consumeBuilds } from "../src/deploy/build-events";
import { sha256Hex } from "../src/crypto";
import pages from "./fixtures/posse/pages.json";
import succeeded from "./fixtures/posse/workers-build-succeeded.json";
import started from "./fixtures/posse/workers-build-started.json";
import negative from "./fixtures/posse/workers-negative.json";
import proof from "./fixtures/posse/workers-production.json";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { D1PostRepository } from "../src/posts/post-repo";
import { POST_TYPES } from "../src/posts/types";
import { blueskyText } from "../src/syndication/bluesky";
import { checkPost } from "../src/syndication/workflow";
import { renewThreadsTokens } from "../src/syndication/threads";
import {
  adapters,
  deliveries,
  expireDeliveries,
  retryDelivery,
  sendReady,
  sendOne,
} from "../src/syndication/dispatch";
import {
  type Deployment,
  deploymentSucceeded,
  publication,
  windowMs,
  startWait as schedule,
  probe,
} from "../src/syndication/publication";
async function delivery(database: D1Database, id: string) {
  return (await deliveries(database, id)).find((row) => row.destination === "bluesky");
}
import {
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
  sampleImageBytes,
  sampleImageFile,
} from "./helpers";

const bindings = env as unknown as Bindings;
const db = bindings.DB;
const password = "test-app-password-sentinel";
const did = "did:plc:example";
const handle = "owner.example.org";
const origin = "http://localhost:8787";
const videoServer = "https://morel.us-east.host.bsky.network";
const didDoc = { service: [{ id: "#atproto_pds", serviceEndpoint: videoServer }] };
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
let rejectPost: boolean;
type RecordBody = {
  rkey: string;
  record: { text: string; embed?: { images: { alt: string; image: unknown }[] } };
};
let records: RecordBody[];
let uploads: number;
let checks: string[];
let lostResponse: boolean;
let previous: RecordBody | undefined;
let duringUpload: (() => Promise<void>) | undefined;

beforeEach(async () => {
  await resetDb(db);
  jobs.length = 0;
  ready = new Set();
  rejectPost = false;
  records = [];
  checks = [];
  uploads = 0;
  lostResponse = false;
  previous = undefined;
  duringUpload = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://photos.example.org/redirect")
        return Response.redirect("https://photos.example.org/cdn.png");
      if (url === "https://photos.example.org/unsafe")
        return Response.redirect("https://127.0.0.1/private");
      if (url === "https://photos.example.org/loop") return Response.redirect(url);
      if (url.startsWith("https://photos.example.org/"))
        return new Response(sampleImageBytes("image/png"), {
          headers: { "Content-Type": "image/png" },
        });
      if (!url.startsWith("https://bsky.social/xrpc/")) {
        checks.push(url);
        return new Response(null, { status: ready.has(url) ? 200 : 404 });
      }
      if (url.endsWith("createSession")) {
        const credentials = JSON.parse(String(init?.body));
        if (credentials.password !== password || ![handle, did].includes(credentials.identifier))
          return new Response(password, { status: 401 });
        return Response.json({ handle, did, accessJwt: "jwt", didDoc });
      }
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer jwt");
      if (url.includes("repo.getRecord?")) {
        if (!previous) return Response.json({ error: "RecordNotFound" }, { status: 400 });
        expect(new URL(url).searchParams.get("rkey")).toBe(previous.rkey);
        return Response.json({
          uri: `at://${did}/app.bsky.feed.post/${previous.rkey}`,
          value: previous.record,
        });
      }
      if (url.endsWith("uploadBlob")) {
        await duringUpload?.();
        expect(new Headers(init?.headers).get("Content-Type")).toBe("image/jpeg");
        expect(init?.body).toBeInstanceOf(ArrayBuffer);
        expect((init!.body as ArrayBuffer).byteLength).toBeGreaterThan(0);
        return Response.json({ blob: { $type: "blob", id: ++uploads } });
      }
      expect(url).toMatch(/createRecord$/);
      const body = JSON.parse(String(init?.body)) as RecordBody;
      records.push(body);
      if (rejectPost) return new Response(password, { status: 403 });
      if (lostResponse) {
        previous = body;
        throw new Error("Response lost");
      }
      return Response.json({ uri: `at://${did}/app.bsky.feed.post/${body.rkey}` });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
  const connect = (enabled = true, revision = 0, secret = revision ? "" : password) =>
    form("syndication/", {
      handle,
      app_password: secret,
      revision: String(revision),
      ...(enabled ? { enabled: "1" } : {}),
    });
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
  const upload = async () => {
    const body = new FormData();
    body.set("file", sampleImageFile("image/png", "tree.png"));
    const response = await app.fetch(
      new Request(origin + "/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      }),
      worker,
    );
    expect(response.status).toBe(201);
    return response.headers.get("location")!;
  };
  return { admin, path, site, connect, view, form, micropub, create, cookieHeader, upload };
}

describe("Threads connection", () => {
  const worker = {
    ...testEnv,
    MEDIA_BASE_URL: "https://media.example.org/media-files",
    THREADS_APP_ID: "123456",
    THREADS_APP_SECRET: "test-meta-secret",
    VIDEO_CONVERTER: {},
  } as Bindings;
  const connect = async (a: Awaited<ReturnType<typeof setup>>) => {
    const response = await a.form("threads/", { action: "connect" });
    expect(response.status).toBe(303);
    const url = new URL(response.headers.get("location")!);
    expect(url.origin + url.pathname).toBe("https://www.threads.com/oauth/authorize");
    expect(url.searchParams.get("scope")).toBe("threads_basic,threads_content_publish");
    expect(url.searchParams.get("redirect_uri")).toBe(origin + "/admin/threads/callback/");
    expect(url.href).not.toContain(worker.THREADS_APP_SECRET);
    return url.searchParams.get("state")!;
  };
  const callback = (cookie: string, state: string, query = "code=grant") =>
    app.fetch(
      new Request(`${origin}/admin/threads/callback/?state=${state}&${query}`, {
        headers: { Cookie: cookie },
      }),
      worker,
    );

  it("posse/ISC-28 binds authorization to the initiating session and consumes state even on denial", async () => {
    const a = await setup("Garden", undefined, worker);
    const other = await setup("Trees", undefined, worker);
    expect((await a.form("threads/", { action: "connect", csrf_token: "bad" })).status).toBe(403);
    const state = await connect(a);
    expect((await callback(other.cookieHeader, state)).status).toBe(400);
    expect(
      (await callback(a.cookieHeader, state, "error=access_denied")).headers.get("location"),
    ).toContain("threads=failed");
    expect((await callback(a.cookieHeader, state)).status).toBe(400);
    const expired = await connect(a);
    await db.prepare("UPDATE threads_authorizations SET expires_at=0").run();
    expect((await callback(a.cookieHeader, expired)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["code exchange", "long-lived token exchange", "profile lookup"])(
    "identifies a failed Threads %s without exposing provider data",
    async (stage) => {
      const a = await setup("Garden", undefined, worker);
      const state = await connect(a);
      if (stage !== "code exchange")
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: "short" }));
      if (stage === "profile lookup")
        vi.mocked(fetch).mockResolvedValueOnce(
          Response.json({ access_token: "long", expires_in: 3600 }),
        );
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json(
          {
            error: { code: 1, error_subcode: 36006, message: "sensitive-sentinel" },
          },
          { status: 400 },
        ),
      );
      const location = (await callback(a.cookieHeader, state)).headers.get("location")!;
      const html = await a.view(location.slice(a.path.length));
      expect(html).toContain(`Threads ${stage} failed (HTTP 400, Meta 1/36006)`);
      expect(location + html).not.toContain("sensitive-sentinel");
      expect(await db.prepare("SELECT site_id FROM threads_accounts").first()).toBeNull();
    },
  );

  it("posse/ISC-29 stores only encrypted access, verifies the saved identity and leaves publishing off", async () => {
    const a = await setup("Garden", undefined, worker);
    const other = await setup("Trees", undefined, worker);
    const state = await connect(a);
    const token = "long-lived-sentinel";
    const profile = () => Response.json({ id: "998877", username: "gardener" });
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ access_token: "short+/=&" }))
      .mockResolvedValueOnce(Response.json({ access_token: token, expires_in: 5184000 }))
      .mockResolvedValueOnce(profile());
    const response = await callback(a.cookieHeader, state);
    expect(response.headers.get("location")).toBe(`${a.path}edit/?threads=verified#threads`);
    expect((await callback(a.cookieHeader, state)).status).toBe(400);
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/oauth/access_token",
      "/access_token",
      "/v1.0/me",
    ]);
    expect(
      calls.every(
        ([url, init]) =>
          new URL(String(url)).origin === "https://graph.threads.com" &&
          init?.redirect === "manual",
      ),
    ).toBe(true);
    const [exchange, init] = calls[1]!;
    expect(Object.fromEntries(new URL(String(exchange)).searchParams)).toEqual({
      grant_type: "th_exchange_token",
      client_secret: worker.THREADS_APP_SECRET,
      access_token: "short+/=&",
    });
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    const row = await db.prepare("SELECT * FROM threads_accounts").first();
    expect(row).toMatchObject({ site_id: a.site.id, username: "gardener" });
    expect(JSON.stringify(row)).not.toContain(token);
    const page = await a.view();
    expect(page).toContain("@gardener");
    expect(page).not.toContain(token);
    expect(await other.view()).not.toContain("@gardener");
    vi.mocked(fetch).mockResolvedValueOnce(profile());
    expect(
      (await a.form("threads/", { action: "verify", revision: "1" })).headers.get("location"),
    ).toContain("threads=verified");
    expect(new Headers(calls[3]![1]?.headers).get("Authorization")).toBe(`Bearer ${token}`);
    const reconnect = await connect(a);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(token, { status: 401 }));
    expect((await callback(a.cookieHeader, reconnect)).headers.get("location")).toContain(
      "threads=failed",
    );
    expect(await db.prepare("SELECT * FROM threads_accounts").first()).toEqual(row);
    await a.create();
    expect(jobs).toHaveLength(0);
  });

  async function publishingSite() {
    const a = await setup("Garden", undefined, worker);
    const state = await connect(a);
    const user = { id: "998877", username: "gardener" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ access_token: "short" }))
      .mockResolvedValueOnce(Response.json({ access_token: "long", expires_in: 5184000 }))
      .mockResolvedValueOnce(Response.json(user));
    expect((await callback(a.cookieHeader, state)).headers.get("location")).toContain(
      "threads=verified",
    );
    const previousFetch = vi.mocked(fetch).getMockImplementation()!;
    const containers: Record<string, string>[] = [];
    const statuses: (string | number | Response)[] = [];
    const published: string[] = [];
    const permalink = "https://www.threads.com/@gardener/post/AbC_123";
    const meta = {
      user,
      permission: true,
      storyPermission: false,
      storyResult: undefined as string | undefined,
      publishError: undefined as Response | undefined,
      carouselErrors: [] as Response[],
      loseResponse: false,
      owner: user.id,
      beforePublish: undefined as (() => Promise<void>) | undefined,
    };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname !== "graph.threads.com") return previousFetch(input, init);
      const debug = url.pathname === "/debug_token";
      const authorization = debug ? "Bearer TH|123456|test-meta-secret" : "Bearer long";
      if (
        new Headers(init?.headers).get("Authorization") !== authorization ||
        (debug && url.searchParams.get("input_token") !== "long")
      )
        return new Response(null, { status: 401 });
      const fields = new URLSearchParams(String(init?.body));
      switch (url.pathname) {
        case "/v1.0/me":
          return Response.json(meta.user);
        case "/debug_token":
          return Response.json({
            data: {
              is_valid: true,
              scopes: meta.permission
                ? [
                    "threads_basic",
                    "threads_content_publish",
                    ...(meta.storyPermission ? ["threads_share_to_instagram"] : []),
                  ]
                : ["threads_basic"],
            },
          });
        case "/v1.0/998877/threads":
          if (fields.get("media_type") === "CAROUSEL" && meta.carouselErrors.length)
            return meta.carouselErrors.shift()!;
          containers.push(Object.fromEntries(fields));
          return Response.json({ id: String(containers.length) });
        case "/v1.0/998877/threads_publish":
          if (meta.publishError) return meta.publishError;
          published.push(fields.get("creation_id")!);
          if (meta.loseResponse) throw new Error("sensitive-sentinel");
          return Response.json({ id: "900", crossreshare_to_ig_status: meta.storyResult });
        case "/v1.0/900":
          return Response.json({ id: "900", owner: { id: meta.owner }, permalink });
        default:
          if (!/^\/v1\.0\/\d+$/.test(url.pathname)) throw new Error("Unexpected endpoint");
          await meta.beforePublish?.();
          const status = statuses.shift();
          if (status instanceof Response) return status;
          if (typeof status === "number") return new Response(null, { status });
          return Response.json({
            status:
              status ??
              (published.includes(url.pathname.split("/").pop()!) ? "PUBLISHED" : "FINISHED"),
          });
      }
    });
    const save = (enabled = true, revision = 1, stories = false) =>
      a.form("threads/", {
        action: "save",
        revision: String(revision),
        ...(stories ? { instagram_stories: "1" } : {}),
        ...(enabled ? { enabled: "1" } : {}),
      });
    const reconnect = async () => {
      const reconnectState = await connect(a);
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json({ access_token: "short" }))
        .mockResolvedValueOnce(Response.json({ access_token: "long", expires_in: 5184000 }));
      expect((await callback(a.cookieHeader, reconnectState)).headers.get("location")).toContain(
        "threads=verified",
      );
    };
    return { ...a, save, reconnect, meta, containers, published, permalink, statuses };
  }

  describe("renewal", () => {
    const day = 86_400_000;
    const midnight = Date.UTC(2026, 11, 26);
    const setExpiry = (siteId: string, days: number) =>
      db
        .prepare("UPDATE threads_accounts SET expires_at=? WHERE site_id=?")
        .bind(Date.now() + days * day, siteId)
        .run();
    const account = (siteId: string) =>
      db.prepare("SELECT * FROM threads_accounts WHERE site_id=?").bind(siteId).first<{
        encrypted_token: string;
        expires_at: number;
        revision: number;
        enabled: number;
        instagram_stories: number;
      }>();
    const renewed = () => Response.json({ access_token: "renewed", expires_in: 5184000 });

    it("posse/ISC-34 renews during the last 30 days without changing settings or queued posts", async () => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      await a.save(true, 1, true);
      const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
      await setExpiry(a.site.id, 29);
      const before = (await account(a.site.id))!;
      vi.mocked(fetch).mockClear();
      vi.mocked(fetch).mockResolvedValueOnce(renewed());
      await renewThreadsTokens(worker, midnight + 1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      const url = new URL(String(vi.mocked(fetch).mock.calls[0]![0]));
      expect(url.origin + url.pathname).toBe("https://graph.threads.com/refresh_access_token");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        grant_type: "th_refresh_token",
        access_token: "long",
      });
      const after = (await account(a.site.id))!;
      expect(after.expires_at).toBeGreaterThan(Date.now() + 59 * day);
      expect(JSON.stringify(after)).not.toContain("renewed");
      expect(after).toEqual({
        ...before,
        encrypted_token: after.encrypted_token,
        expires_at: after.expires_at,
      });

      // The queued photo, and its Story, are sent with the renewed token.
      const meta = vi.mocked(fetch).getMockImplementation()!;
      const used = new Set<string | null>();
      vi.mocked(fetch).mockImplementation((input, init) => {
        if (!String(input).startsWith("https://graph.threads.com")) return meta(input, init);
        used.add(new Headers(init?.headers).get("Authorization"));
        return meta(input, { ...init, headers: { Authorization: "Bearer long" } });
      });
      ready.add(post.canonicalUrl);
      await checkPost(worker, jobs[0]!, false);
      expect([...used]).toEqual(["Bearer renewed"]);
      expect(a.containers[0]?.crossreshare_to_ig).toBe("true");
      expect((await posts.findById(post.id))?.syndication).toEqual([a.permalink]);
    });

    it("posse/ISC-34 skips fresh and expired access and runs once a day", async () => {
      const a = await publishingSite();
      vi.mocked(fetch).mockClear();
      for (const days of [31, -1]) {
        await setExpiry(a.site.id, days);
        await renewThreadsTokens(worker, midnight);
      }
      await setExpiry(a.site.id, 10);
      await renewThreadsTokens(worker, midnight + 300_000);
      await renewThreadsTokens({ ...worker, THREADS_APP_ID: undefined }, midnight);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("posse/ISC-34 isolates a failure, keeps its access, logs no secrets and warns the owner", async () => {
      const a = await publishingSite();
      const b = await setup("Trees", undefined, worker);
      const state = await connect(b);
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json({ access_token: "short" }))
        .mockResolvedValueOnce(Response.json({ access_token: "other", expires_in: 5184000 }))
        .mockResolvedValueOnce(Response.json({ id: "5544", username: "trees" }));
      await callback(b.cookieHeader, state);
      await setExpiry(a.site.id, 13);
      await setExpiry(b.site.id, 13);
      const warning = "could not be renewed automatically";
      expect(await b.view()).toContain(warning);
      const before = await account(a.site.id);
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const meta = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname !== "/refresh_access_token") return meta(input, init);
        if (url.searchParams.get("access_token") === "other") return renewed();
        return Response.json(
          { error: { code: 190, message: "sensitive-sentinel long" } },
          { status: 400 },
        );
      });
      await renewThreadsTokens(worker, midnight);
      expect(log.mock.calls).toEqual([
        ["Threads renewal failed", { siteId: a.site.id, reason: "failed-refresh-400-190" }],
      ]);
      log.mockRestore();
      expect(await account(a.site.id)).toEqual(before);
      expect(await a.view()).toContain(warning);
      expect((await account(b.site.id))!.expires_at).toBeGreaterThan(Date.now() + 59 * day);
      expect(await b.view()).not.toContain(warning);
    });

    it("posse/ISC-34 renews on the daily tick even if delivery cleanup fails", async () => {
      const a = await publishingSite();
      await setExpiry(a.site.id, 10);
      vi.mocked(fetch).mockResolvedValueOnce(renewed());
      const failingCleanup = {
        prepare(sql: string) {
          if (!sql.includes("threads_accounts")) throw new Error("cleanup failed");
          return db.prepare(sql);
        },
        batch() {
          throw new Error("cleanup failed");
        },
      } as unknown as D1Database;
      await expect(
        server.scheduled({ scheduledTime: midnight } as ScheduledController, {
          ...worker,
          DB: failingCleanup,
        }),
      ).rejects.toThrow("cleanup failed");
      expect((await account(a.site.id))!.expires_at).toBeGreaterThan(Date.now() + 59 * day);
    });

    it("posse/ISC-34 keeps a reconnect that finishes during renewal", async () => {
      const a = await publishingSite();
      await setExpiry(a.site.id, 10);
      let reconnected: Awaited<ReturnType<typeof account>> = null;
      vi.mocked(fetch).mockImplementationOnce(async () => {
        await a.reconnect();
        reconnected = await account(a.site.id);
        return renewed();
      });
      await renewThreadsTokens(worker, midnight);
      expect(reconnected).toMatchObject({ revision: 2 });
      expect(await account(a.site.id)).toEqual(reconnected);
    });
  });

  it("posse/ISC-32 requires explicit permission and a current revision; disabling works after expiry", async () => {
    const a = await publishingSite();
    a.meta.permission = false;
    expect((await a.save()).headers.get("location")).toContain("failed-permissions");
    await a.create();
    expect(jobs).toHaveLength(0);
    a.meta.permission = true;
    expect((await a.save()).headers.get("location")).toContain("threads=saved");
    expect(await a.view()).toContain("Share all new posts on Threads");
    expect((await a.save(false)).headers.get("location")).toContain("failed-conflict");
    const post = await a.create();
    await db.prepare("UPDATE threads_accounts SET expires_at=0").run();
    ready.add(post.canonicalUrl);
    await checkPost(worker, jobs[0]!, false);
    expect((await deliveries(db, post.id))[0]?.error).toContain("Reconnect");
    expect((await a.save(false, 2)).headers.get("location")).toContain("threads=saved");
    await a.create();
    expect(jobs).toHaveLength(1);
    expect(a.containers).toEqual([]);
  });

  it("posse/ISC-33 requests Instagram access only on opt-in and checks permission before saving", async () => {
    const a = await publishingSite();
    const auth = await a.form("threads/", { action: "connect", instagram_stories: "1" });
    expect(new URL(auth.headers.get("location")!).searchParams.get("scope")).toBe(
      "threads_basic,threads_content_publish,threads_share_to_instagram",
    );
    expect((await a.save(true, 1, true)).headers.get("location")).toContain("failed-stories");
    expect(
      await db.prepare("SELECT instagram_stories FROM threads_accounts").first("instagram_stories"),
    ).toBe(0);
  });

  it.each([
    ["SUCCESS", "Shared", "Meta confirmed the Story"],
    ["FAILED", "Failed", "Meta reported that the Story failed"],
    ["IN_REVIEW", "Unconfirmed", "Meta returned Story status IN_REVIEW"],
    ["<b>sentinel</b>", "Unconfirmed", "returned no Story result. Check Instagram."],
    [undefined, "Unconfirmed", "returned no Story result. Check Instagram."],
  ] as const)(
    "posse/ISC-33 shows Story status %s independently of a confirmed Threads share",
    async (result, label, reason) => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      a.meta.storyResult = result;
      expect((await a.save(true, 1, true)).headers.get("location")).toContain("threads=saved");
      const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
      ready.add(post.canonicalUrl);
      await checkPost(worker, jobs[0]!, false);
      expect(a.containers[0]?.crossreshare_to_ig).toBe("true");
      const details = await a.view(`posts/photo/${post.slug}/`);
      expect(details).toContain(`Instagram Story · ${label}`);
      expect(details).toContain(reason);
      expect(details).not.toContain("sentinel");
      expect(details).toContain(a.permalink);
      expect(details).not.toContain("Retry Threads");
      expect(await a.view("posts/")).toContain(`Instagram Story · ${label}`);
      expect((await posts.findById(post.id))?.syndication).toEqual([a.permalink]);
    },
  );

  it.each([
    [new DOMException("sentinel", "TimeoutError"), "no response after 60 seconds"],
    [new Error("sentinel"), "connection failed"],
  ])("posse/ISC-33 explains an unanswered publish and recovers it (%s)", async (error, reason) => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
    ready.add(post.canonicalUrl);
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    const timeouts = vi.spyOn(AbortSignal, "timeout");
    const meta = vi.mocked(fetch).getMockImplementation()!;
    let publishTimeout: number | undefined;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await meta(input, init);
      if (!String(input).endsWith("/threads_publish")) return response;
      publishTimeout = timeouts.mock.lastCall?.[0];
      throw error;
    });
    await checkPost(worker, jobs[0]!, false);
    expect(publishTimeout).toBe(60_000);
    let details = await a.view(`posts/photo/${post.slug}/`);
    expect(details).toContain(`Threads publish failed (${reason}). Check Threads`);
    expect(details).toContain(
      `Threads publish failed (${reason}), so the Story result is unknown.`,
    );
    expect(details + JSON.stringify(logs.mock.calls)).not.toContain("sentinel");
    logs.mockRestore();
    timeouts.mockRestore();

    vi.mocked(fetch).mockImplementation(meta);
    expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
    await checkPost(worker, jobs[1]!, false);
    details = await a.view(`posts/photo/${post.slug}/`);
    expect(a.containers).toHaveLength(1);
    expect(details).toContain(a.permalink);
    expect(details).toContain("when an earlier publish was checked again");
  });

  it("posse/ISC-33 keeps a slow publish from being marked as interrupted", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
    ready.add(post.canonicalUrl);
    a.meta.beforePublish = async () => {
      await db
        .prepare("UPDATE destination_deliveries SET updated_at=? WHERE status='sending'")
        .bind(new Date(Date.now() - 280_000).toISOString())
        .run();
    };
    const meta = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/threads_publish"))
        await expireDeliveries(db, Date.now() + 60_000);
      return meta(input, init);
    });
    await checkPost(worker, jobs[0]!, false);
    expect((await deliveries(db, post.id))[0]).toMatchObject({
      status: "published",
      url: a.permalink,
    });
  });

  it("posse/ISC-33 still releases a rejected publish if its Story reason cannot be saved", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
    ready.add(post.canonicalUrl);
    a.meta.publishError = Response.json({ error: { code: 100 } }, { status: 400 });
    await db
      .prepare(`CREATE TRIGGER fail_story_detail BEFORE UPDATE OF story_detail ON threads_writes
        BEGIN SELECT RAISE(ABORT, 'unavailable'); END`)
      .run();
    try {
      await checkPost(worker, jobs[0]!, false);
    } finally {
      await db.prepare("DROP TRIGGER fail_story_detail").run();
    }
    expect((await deliveries(db, post.id))[0]?.error).toContain("HTTP 400, Meta 100");
    expect(
      await db.prepare("SELECT container_id,processing_id FROM threads_writes").first(),
    ).toEqual({ container_id: null, processing_id: "1" });
  });

  it("posse/ISC-33 opts out locally while Meta is unavailable and preserves Threads", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const calls = vi.mocked(fetch).mock.calls.length;
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    expect((await a.save(true, 2, false)).headers.get("location")).toContain("threads=saved");
    expect(fetch).toHaveBeenCalledTimes(calls);
    expect(
      await db.prepare("SELECT enabled,instagram_stories FROM threads_accounts").first(),
    ).toEqual({ enabled: 1, instagram_stories: 0 });
  });

  it.each(["opt out", "reconnect"])(
    "posse/ISC-33 reconciles a published Story after %s",
    async (action) => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      await a.save(true, 1, true);
      const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
      ready.add(post.canonicalUrl);
      a.meta.loseResponse = true;
      await checkPost(worker, jobs[0]!, false);
      if (action === "opt out") await a.save(true, 2, false);
      else await a.reconnect();
      expect(
        await db
          .prepare("SELECT instagram_stories FROM threads_accounts")
          .first("instagram_stories"),
      ).toBe(0);
      a.meta.loseResponse = false;
      expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
      await checkPost(worker, jobs[1]!, false);
      expect(a.containers).toHaveLength(1);
      expect(a.published).toEqual(["1", "1"]);
      expect((await deliveries(db, post.id))[0]).toMatchObject({
        url: a.permalink,
        story_status: "unconfirmed",
      });
    },
  );

  it.each(["opt out", "reconnect"])(
    "posse/ISC-33 only shares new photos after %s and re-enabling Stories",
    async (action) => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      await a.save(true, 1, true);
      const photo = ["https://photos.example.org/one.jpg"];
      const queued = await a.create({ photo });
      if (action === "opt out") await a.save(true, 2, false);
      else await a.reconnect();
      await a.save(true, 3, true);
      const fresh = await a.create({ photo });
      await a.save(true, 4, true);
      for (const post of [queued, fresh]) ready.add(post.canonicalUrl);
      for (const job of jobs) await checkPost(worker, job, false);
      expect(a.containers.map((c) => c.crossreshare_to_ig)).toEqual([undefined, "true"]);
      expect(a.published).toEqual(["1", "2"]);
    },
  );

  it.each([
    ["opt out", 10],
    ["reconnect", 190],
  ] as const)(
    "posse/ISC-33 retries Threads alone after Meta rejects publishing and we %s",
    async (action, code) => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      await a.save(true, 1, true);
      const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
      ready.add(post.canonicalUrl);
      a.meta.publishError = Response.json({ error: { code } }, { status: 400 });
      await checkPost(worker, jobs[0]!, false);
      expect(a.published).toEqual([]);
      a.meta.publishError = undefined;
      if (action === "opt out") await a.save(true, 2, false);
      else await a.reconnect();
      expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
      await checkPost(worker, jobs[1]!, false);
      expect(a.containers.map((c) => c.crossreshare_to_ig)).toEqual(["true", undefined]);
      expect(a.published).toEqual(["2"]);
      expect((await deliveries(db, post.id))[0]).toMatchObject({
        url: a.permalink,
        story_status: null,
      });
    },
  );

  it.each([
    { status: 503, error: { code: 10 } },
    { status: 400, error: { code: 10, is_transient: true } },
    { status: 400, error: { code: 1 } },
  ])(
    "posse/ISC-33 keeps the original container after an ambiguous publish ($status, $error)",
    async ({ status, error }) => {
      const a = await publishingSite();
      a.meta.storyPermission = true;
      await a.save(true, 1, true);
      const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
      ready.add(post.canonicalUrl);
      a.meta.publishError = Response.json({ error }, { status });
      await checkPost(worker, jobs[0]!, false);
      a.meta.publishError = undefined;
      await a.save(true, 2, false);
      expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
      await checkPost(worker, jobs[1]!, false);
      expect(a.containers).toHaveLength(1);
      expect(a.published).toEqual([]);
      expect((await deliveries(db, post.id))[0]).toMatchObject({
        status: "failed",
        story_status: "unconfirmed",
      });
    },
  );

  it("posse/ISC-33 keeps an uncertain publish even if a later retry is rejected", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
    ready.add(post.canonicalUrl);
    a.meta.loseResponse = true;
    await checkPost(worker, jobs[0]!, false);
    a.meta.loseResponse = false;
    a.meta.publishError = Response.json({ error: { code: 10 } }, { status: 400 });
    a.statuses.push("FINISHED", "FINISHED");
    expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
    await checkPost(worker, jobs[1]!, false);
    a.meta.publishError = undefined;
    await a.save(true, 2, false);
    await a.save(true, 3, true);
    expect(await retryDelivery(worker, post, "threads", 2)).toBe(true);
    await checkPost(worker, jobs[2]!, false);
    expect(a.containers).toHaveLength(1);
    expect(a.published).toEqual(["1"]);
    expect((await deliveries(db, post.id))[0]?.status).toBe("failed");
    expect(await retryDelivery(worker, post, "threads", 3)).toBe(true);
    await checkPost(worker, jobs[3]!, false);
    expect(a.published).toEqual(["1", "1"]);
    expect((await deliveries(db, post.id))[0]?.url).toBe(a.permalink);
  });

  it("posse/ISC-33 replaces an unpublished Story container with a Threads-only one after opt-out", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    await a.save(true, 1, true);
    const post = await a.create({ photo: ["https://photos.example.org/one.jpg"] });
    ready.add(post.canonicalUrl);
    a.statuses.push(503);
    await checkPost(worker, jobs[0]!, false);
    await a.save(true, 2, false);
    expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
    await checkPost(worker, jobs[1]!, false);
    expect(a.containers.map((c) => c.crossreshare_to_ig)).toEqual(["true", undefined]);
    expect(a.published).toEqual(["2"]);
    expect((await deliveries(db, post.id))[0]).toMatchObject({
      url: a.permalink,
      story_status: null,
    });
  });

  it("posse/ISC-33 only requests Stories on eligible new photo containers", async () => {
    const a = await publishingSite();
    a.meta.storyPermission = true;
    const photo = ["https://photos.example.org/one.jpg"];
    await a.save();
    const older = await a.create({ photo });
    await a.save(true, 2, true);
    const note = await a.create();
    const album = await a.create({ photo: [...photo, "https://photos.example.org/two.jpg"] });
    for (const post of [older, note, album]) ready.add(post.canonicalUrl);
    for (const job of jobs) await checkPost(worker, job, false);
    expect(a.containers.map((c) => c.crossreshare_to_ig)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "true",
    ]);
    const waiting = await a.create({ photo });
    await a.save(true, 3, false);
    ready.add(waiting.canonicalUrl);
    await checkPost(worker, jobs[3]!, false);
    expect(a.containers[5]?.media_type).toBe("IMAGE");
    expect(a.containers[5]?.crossreshare_to_ig).toBeUndefined();
  });

  it("posse/ISC-32 shares all five types with public links and native photos", async () => {
    const a = await publishingSite();
    await a.save();
    const target = "https://example.org/story";
    const photo = "https://photos.example.org/one.jpg";
    const article = await a.create({ name: ["Title"], content: [{ html: "<p>Excerpt</p>" }] });
    const bookmark = await a.create({ "bookmark-of": [target] });
    const reply = await a.create({ "in-reply-to": [target] });
    const note = await a.create({ content: ["🌲".repeat(600)] });
    const single = await a.create({ photo: [{ value: photo, alt: "Tree" }] });
    const carousel = await a.create({ photo: [photo, "https://photos.example.org/two.jpg"] });
    for (const post of [article, bookmark, reply, note, single, carousel])
      ready.add(post.canonicalUrl);
    for (const job of jobs) await checkPost(worker, job, false);
    expect(a.published).toEqual(["1", "2", "3", "4", "5", "8"]);
    expect(a.containers[0]).toEqual({
      media_type: "TEXT",
      text: `Title\n\nExcerpt\n${article.canonicalUrl}`,
    });
    expect(a.containers[1]?.text).toBe(`Hello\n${target}\n${bookmark.canonicalUrl}`);
    expect(a.containers[2]?.text).toBe(`Hello\n${target}\n${reply.canonicalUrl}`);
    expect(a.containers[3]?.text).toContain(`…\n${note.canonicalUrl}`);
    const emojiText = a.containers[3]!.text!;
    expect(emojiText).toMatch(/^🌲+…\n/u);
    const cost = new TextEncoder().encode(emojiText.replace("…", ".")).length;
    expect(cost).toBeLessThanOrEqual(500);
    expect(cost).toBeGreaterThan(496);
    expect(a.containers[4]).toMatchObject({
      media_type: "IMAGE",
      image_url: photo,
      alt_text: "Tree",
      text: `Hello\n${single.canonicalUrl}`,
    });
    expect(a.containers[5]?.is_carousel_item).toBe("true");
    expect(a.containers[7]).toMatchObject({
      media_type: "CAROUSEL",
      children: "6,7",
      text: `Hello\n${carousel.canonicalUrl}`,
    });
  });

  it("posse/ISC-32 gives Meta a public JPEG for uploaded WebP photos and bounds alt text", async () => {
    const a = await publishingSite();
    await a.save();
    const value = await a.upload();
    expect(value).toMatch(/-w960\.webp$/);
    await db
      .prepare("UPDATE sites SET media_base_url=? WHERE id=?")
      .bind("https://cdn.example.org", a.site.id)
      .run();
    const custom = await a.upload();
    expect(custom).toMatch(/^https:\/\/cdn\.example\.org\//);
    const single = await a.create({ photo: [{ value, alt: "a".repeat(1000) }] });
    const album = await a.create({
      photo: [{ value: custom, alt: "a".repeat(1001) }, "https://photos.example.org/two.jpg"],
    });
    for (const post of [single, album]) ready.add(post.canonicalUrl);
    for (const job of jobs) await checkPost(worker, job, false);
    const url = value.replace(/\.webp$/, "-threads.jpg");
    expect(a.containers[0]).toMatchObject({ image_url: url, alt_text: "a".repeat(1000) });
    expect(a.containers[1]).toMatchObject({
      image_url: custom.replace(/\.webp$/, "-threads.jpg"),
      alt_text: "a".repeat(999) + "…",
      is_carousel_item: "true",
    });
    const jpeg = await app.fetch(new Request(url), worker);
    expect(jpeg.status).toBe(200);
    expect(jpeg.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await jpeg.arrayBuffer()).slice(0, 3)).toEqual(
      new Uint8Array([255, 216, 255]),
    );
  });

  it("posse/ISC-32 reserves link slots for the original target and permalink", async () => {
    const a = await publishingSite();
    await a.save();
    const target = "https://example.org/original";
    const links = ["a", "a", "b", "c", "d", "e"].map((path) => `https://example.org/${path}`);
    const post = await a.create({ "in-reply-to": [target], content: [links.join(" ")] });
    ready.add(post.canonicalUrl);
    await checkPost(worker, jobs[0]!, false);
    expect(a.containers[0]?.text).toBe(
      `${links.slice(0, 4).join(" ")}…\n${target}\n${post.canonicalUrl}`,
    );
  });

  it.each(["slow", "unavailable"])(
    "posse/ISC-14 resumes the same carousel after a %s status check",
    async (scenario) => {
      const a = await publishingSite();
      await a.save();
      const post = await a.create({
        photo: ["https://photos.example.org/one.jpg", "https://photos.example.org/two.jpg"],
      });
      ready.add(post.canonicalUrl);
      // Both photos are ready before the carousel itself is checked.
      a.statuses.push("FINISHED", "FINISHED");
      if (scenario === "slow") {
        a.statuses.push("IN_PROGRESS", "IN_PROGRESS");
        const timer = globalThis.setTimeout;
        vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, ms, ...args) =>
          timer(fn, ms === 30000 ? 0 : ms, ...args),
        );
      } else a.statuses.push(503);
      await checkPost(worker, jobs[0]!, false);
      expect(a.published).toEqual([]);
      expect((await deliveries(db, post.id))[0]?.status).toBe("failed");
      expect(await retryDelivery(worker, post, "threads", 1)).toBe(true);
      await checkPost(worker, jobs[1]!, false);
      expect(a.containers).toHaveLength(3);
      expect(a.published).toEqual(["3"]);
      expect((await deliveries(db, post.id))[0]?.url).toBe(a.permalink);
    },
  );

  // Run the publisher's waits immediately and record their lengths.
  function skipWaits() {
    const waits: number[] = [];
    const timer = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, ms, ...args) => {
      const skip = ms === 5000 || ms === 10000 || ms === 30000;
      if (skip) waits.push(ms);
      return timer(fn, skip ? 0 : ms, ...args);
    });
    return waits;
  }
  const album = {
    photo: ["https://photos.example.org/one.jpg", "https://photos.example.org/two.jpg"],
  };
  const invalidChildren = () =>
    Response.json(
      { error: { code: 100, error_subcode: 4279004, message: "sensitive-sentinel" } },
      { status: 400 },
    );

  it.each([
    ["an outage", 503],
    ["a rate limit", 429],
    ["a transient error", Response.json({ error: { is_transient: true } }, { status: 400 })],
  ])("posse/ISC-32 waits for every photo to finish despite %s", async (_, failure) => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create(album);
    ready.add(post.canonicalUrl);
    const waits = skipWaits();
    const created: number[] = [];
    a.meta.beforePublish = async () => void created.push(a.containers.length);
    a.statuses.push("IN_PROGRESS", failure, "FINISHED", "FINISHED");
    await checkPost(worker, jobs[0]!, false);
    expect(created).toEqual([2, 2, 2, 2, 3]);
    expect(waits.filter((ms) => ms === 5000)).toHaveLength(1);
    expect(a.containers[2]).toMatchObject({ media_type: "CAROUSEL", children: "1,2" });
    expect(a.published).toEqual(["3"]);
    expect((await deliveries(db, post.id))[0]?.url).toBe(a.permalink);
  });

  it.each([
    [["FINISHED", "ERROR"], "could not process photo 2 (ERROR)"],
    [Array<string>(20).fill("IN_PROGRESS"), "still processing 2 of 2 photos"],
  ])("posse/ISC-32 stops before the carousel when photos do not finish", async (states, error) => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create(album);
    ready.add(post.canonicalUrl);
    skipWaits();
    a.statuses.push(...states);
    await checkPost(worker, jobs[0]!, false);
    expect(a.containers).toHaveLength(2);
    expect(a.published).toEqual([]);
    expect((await deliveries(db, post.id))[0]?.error).toContain(error);
  });

  it("posse/ISC-32 recreates a rejected carousel once without duplicating photos", async () => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create(album);
    ready.add(post.canonicalUrl);
    skipWaits();
    a.meta.carouselErrors.push(invalidChildren());
    await checkPost(worker, jobs[0]!, false);
    expect(a.containers).toHaveLength(3);
    expect(a.published).toEqual(["3"]);
    expect((await deliveries(db, post.id))[0]?.url).toBe(a.permalink);
  });

  it("posse/ISC-32 shows and logs Meta's codes without its message", async () => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create(album);
    ready.add(post.canonicalUrl);
    skipWaits();
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    a.meta.carouselErrors.push(invalidChildren(), invalidChildren());
    await checkPost(worker, jobs[0]!, false);
    const error = "Threads carousel failed (HTTP 400, Meta 100/4279004)";
    const details = await a.view(`posts/photo/${post.slug}/`);
    expect(details).toContain(error);
    expect(details).not.toContain("sensitive-sentinel");
    expect(logs).toHaveBeenCalledWith("Syndication failed", {
      postId: post.id,
      destination: "threads",
      attempt: 1,
      error: expect.stringContaining(error),
    });
    expect(JSON.stringify(logs.mock.calls)).not.toContain("sensitive-sentinel");
    expect(a.published).toEqual([]);
  });

  it("posse/ISC-26 recovers the original Threads permalink after a lost response and edit", async () => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    a.meta.loseResponse = true;
    await checkPost(worker, jobs[0]!, false);
    const edited = await posts.update(post.id, post.siteId, {
      content: "After edit",
      updatedAt: new Date(Date.parse(post.updatedAt) + 1).toISOString(),
    });
    a.meta.loseResponse = false;
    // Meta can report FINISHED while the original publish is still in flight.
    a.statuses.push("FINISHED");
    expect(await retryDelivery(worker, edited!, "threads", 1)).toBe(true);
    await checkPost(worker, jobs[1]!, false);
    expect(a.containers).toHaveLength(1);
    expect(a.published).toEqual(["1"]);
    expect((await deliveries(db, post.id))[0]?.status).toBe("failed");
    expect(await retryDelivery(worker, edited!, "threads", 2)).toBe(true);
    await checkPost(worker, jobs[2]!, false);
    expect(a.containers).toHaveLength(1);
    expect(a.published).toEqual(["1", "1"]);
    expect((await deliveries(db, post.id))[0]?.url).toBe(a.permalink);
  });

  it("posse/ISC-32 reconciles a lost publish response without duplicating a container, site probe or Bluesky post", async () => {
    const a = await publishingSite();
    await a.connect();
    await a.save();
    const post = await a.create();
    a.meta.loseResponse = true;
    await checkPost(worker, jobs[0]!, false);
    expect(a.containers).toHaveLength(0);
    ready.add(post.canonicalUrl);
    await checkPost(worker, jobs[0]!, false);
    const details = `posts/note/${post.slug}/`;
    expect(await a.view(details)).toContain("Retry Threads");
    expect(await a.view(details)).not.toContain("sensitive-sentinel");
    const retry = (attempt: string) =>
      a.form(details + "retry/", { attempt, destination: "threads", post_id: post.id });
    expect((await retry("1")).status).toBe(303);
    expect((await retry("1")).status).toBe(409);
    a.meta.loseResponse = false;
    a.meta.owner = "11111";
    await checkPost(worker, jobs[1]!, false);
    expect((await posts.findById(post.id))?.syndication).not.toContain(a.permalink);
    a.meta.owner = "998877";
    expect((await retry("2")).status).toBe(303);
    await checkPost(worker, jobs[2]!, false);
    expect(a.containers).toHaveLength(1);
    expect(a.published).toEqual(["1", "1"]);
    expect(records).toHaveLength(1);
    expect(checks).toEqual([post.canonicalUrl, post.canonicalUrl]);
    expect(await a.view("posts/")).toContain("Threads · Shared");
    expect(await a.view(details)).toContain(a.permalink);
    expect(await (await a.micropub(undefined, "?q=source")).text()).toContain(a.permalink);
  });

  it("posse/ISC-32 never sends a waiting post to a replacement account", async () => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create();
    const state = await connect(a);
    a.meta.user = { id: "12345", username: "replacement" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ access_token: "short" }))
      .mockResolvedValueOnce(Response.json({ access_token: "long", expires_in: 5184000 }));
    expect((await callback(a.cookieHeader, state)).headers.get("location")).toContain(
      "threads=verified",
    );
    expect(await db.prepare("SELECT enabled FROM threads_accounts").first("enabled")).toBe(0);
    expect((await a.save(true, 3)).headers.get("location")).toContain("threads=saved");
    ready.add(post.canonicalUrl);
    await checkPost(worker, jobs[0]!, false);
    expect((await deliveries(db, post.id))[0]?.error).toContain("changed");
    expect(a.containers).toHaveLength(0);
  });

  it("posse/ISC-32 stops before publishing if sharing is disabled during processing", async () => {
    const a = await publishingSite();
    await a.save();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    a.meta.beforePublish = async () => {
      await a.save(false, 2);
    };
    await checkPost(worker, jobs[0]!, false);
    expect(a.containers).toHaveLength(1);
    expect(a.published).toEqual([]);
    expect((await deliveries(db, post.id))[0]?.error).toContain("changed");
  });

  describe("Video posts", () => {
    const bytes = new TextEncoder().encode("public mp4");

    /** A Site sharing to both destinations, with one converted video and a mocked video service. */
    async function videoSite({ duration = 12, size = bytes.length } = {}) {
      const a = await publishingSite();
      await a.connect();
      await a.save();
      const key = `${a.site.id}/2026/12/clip.mp4`;
      const url = `https://media.example.org/media-files/${key}`;
      await bindings.MEDIA.put(key, bytes);
      await db
        .prepare(`INSERT INTO media_assets(id,site_id,r2_key,filename,content_type,size_bytes,
          sha256,width,height,created_at,video_status,duration_seconds)
          VALUES('v1',?,?,'clip.mov','video/mp4',?,'hash',1080,1920,'2026-12-27','ready',?)`)
        .bind(a.site.id, key, size, duration)
        .run();
      const service = {
        uploads: [] as string[],
        upload: Response.json({ jobId: "job", did, state: "JOB_STATE_CREATED" }),
        jobs: [] as (object | number)[],
      };
      const previousFetch = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const target = new URL(String(input));
        if (target.origin === videoServer) {
          expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer jwt");
          expect(target.searchParams.get("aud")).toBe("did:web:morel.us-east.host.bsky.network");
          expect(target.searchParams.get("lxm")).toBe("com.atproto.repo.uploadBlob");
          return Response.json({ token: "upload-only" });
        }
        if (target.hostname !== "video.bsky.app") return previousFetch(input, init);
        if (target.pathname.endsWith("uploadVideo")) {
          expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer upload-only");
          expect(target.searchParams.get("did")).toBe(did);
          service.uploads.push(await new Response(init?.body).text());
          return service.upload.clone();
        }
        expect(target.searchParams.get("jobId")).toBe("job");
        const job = service.jobs.shift() ?? { state: "JOB_STATE_COMPLETED", blob: { ref: "mp4" } };
        if (typeof job === "number") return new Response("down", { status: job });
        return Response.json({ jobStatus: { jobId: "job", ...job } });
      });
      const share = async () => {
        const post = await a.create({ video: [{ value: url, alt: "Waves" }], name: ["Beach"] });
        expect(post.type).toBe("video");
        ready.add(post.canonicalUrl);
        await checkPost(worker, jobs[0]!, false);
        return post;
      };
      const outcome = async (post: { id: string }, destination: string) =>
        (await deliveries(db, post.id)).find((row) => row.destination === destination)!;
      return { ...a, url, service, share, outcome };
    }

    it("video/ISC-13 video/ISC-14 plays natively on both after slow processing", async () => {
      const a = await videoSite();
      const waits = skipWaits();
      a.statuses.push("IN_PROGRESS", "IN_PROGRESS", 503, "IN_PROGRESS", "FINISHED");
      a.service.jobs.push({ state: "JOB_STATE_ENCODING" }, 503);
      const post = await a.share();
      expect(a.containers).toEqual([
        {
          media_type: "VIDEO",
          video_url: a.url,
          alt_text: "Waves",
          text: `Beach\n\nHello\n${post.canonicalUrl}`,
        },
      ]);
      expect(waits.filter((ms) => ms === 10000)).toHaveLength(3);
      expect(await a.outcome(post, "threads")).toMatchObject({ url: a.permalink });
      expect(a.service.uploads).toEqual(["public mp4"]);
      expect(records).toHaveLength(1);
      expect(records[0]!.record).toMatchObject({
        text: `Beach\n\nHello\n${post.canonicalUrl}`,
        embed: {
          $type: "app.bsky.embed.video",
          video: { ref: "mp4" },
          alt: "Waves",
          aspectRatio: { width: 1080, height: 1920 },
        },
      });
      expect((await a.outcome(post, "bluesky")).status).toBe("published");
    });

    it("video/ISC-16 keeps slow processing from being marked as interrupted", async () => {
      const a = await videoSite();
      skipWaits();
      a.statuses.push(...Array<string>(10).fill("IN_PROGRESS"));
      a.service.jobs.push(...Array<object>(10).fill({ state: "JOB_STATE_ENCODING" }));
      // Age a send by 25 seconds at each of its status checks. Without refreshes, the third expires it.
      const next = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const destination = String(input).includes("getJobStatus")
          ? "bluesky"
          : String(input).includes("fields=status") && "threads";
        if (destination) {
          await db
            .prepare(`UPDATE destination_deliveries
              SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '-25 seconds')
              WHERE destination=? AND status='sending'`)
            .bind(destination)
            .run();
          await expireDeliveries(db, Date.now() + 240_000);
        }
        return next(input, init);
      });
      const post = await a.share();
      expect((await a.outcome(post, "threads")).status).toBe("published");
      expect((await a.outcome(post, "bluesky")).status).toBe("published");
    });

    it("video/ISC-15 shares a link where the video exceeds a platform's limits", async () => {
      const a = await videoSite({ duration: 301 });
      skipWaits();
      const post = await a.share();
      expect(a.containers).toMatchObject([{ media_type: "TEXT" }]);
      expect(a.containers[0]!.text).toContain(post.canonicalUrl);
      expect(records[0]!.record.embed).toMatchObject({ $type: "app.bsky.embed.video" });
    });

    it.each([{ duration: 601 }, { size: 300_000_001 }])(
      "video/ISC-15 shares a link on Bluesky for %o",
      async (limits) => {
        const a = await videoSite(limits);
        const post = await a.share();
        expect(a.service.uploads).toEqual([]);
        expect(records[0]!.record).not.toHaveProperty("embed");
        expect((await a.outcome(post, "bluesky")).status).toBe("published");
      },
    );

    it("video/ISC-16 retries lost replies without duplicate posts or uploads", async () => {
      const a = await videoSite();
      skipWaits();
      a.meta.loseResponse = true;
      lostResponse = true;
      const post = await a.share();
      expect((await a.outcome(post, "threads")).status).toBe("failed");
      expect((await a.outcome(post, "bluesky")).status).toBe("failed");
      a.meta.loseResponse = false;
      for (const destination of ["threads", "bluesky"])
        expect(await retryDelivery(worker, post, destination, 1)).toBe(true);
      for (const job of jobs.slice(1)) await checkPost(worker, job, false);
      expect(a.containers).toHaveLength(1);
      expect(a.published).toEqual(["1", "1"]);
      expect(records).toHaveLength(1);
      expect(a.service.uploads).toHaveLength(1);
      expect((await a.outcome(post, "threads")).status).toBe("published");
      expect((await a.outcome(post, "bluesky")).status).toBe("published");
    });

    it("video/ISC-16 resumes a video that outlasts the wait, and reuses Bluesky's copy", async () => {
      const a = await videoSite();
      skipWaits();
      a.statuses.push(...Array<string>(23).fill("IN_PROGRESS"));
      a.service.jobs.push({ state: "JOB_STATE_FAILED", failureCode: "generic_failure" });
      const post = await a.share();
      expect((await a.outcome(post, "threads")).error).toContain("IN_PROGRESS");
      expect((await a.outcome(post, "bluesky")).error).toContain("generic_failure");
      expect(a.published).toEqual([]);
      expect(records).toEqual([]);
      a.service.upload = Response.json(
        { error: "already_exists", message: "sensitive-sentinel", blob: { ref: "old" } },
        { status: 409 },
      );
      for (const destination of ["threads", "bluesky"])
        await retryDelivery(worker, post, destination, 1);
      for (const job of jobs.slice(1)) await checkPost(worker, job, false);
      expect(a.containers).toHaveLength(1);
      expect(a.published).toEqual(["1"]);
      expect(records[0]!.record.embed).toMatchObject({ video: { ref: "old" } });
    });

    it("video/ISC-15 never shares a link in place of a video that is still converting", async () => {
      const a = await videoSite();
      skipWaits();
      const post = await a.create({ video: [a.url] });
      ready.add(post.canonicalUrl);
      const setStatus = (status: string) =>
        db.prepare("UPDATE media_assets SET video_status=?").bind(status).run();
      await setStatus("processing");
      await checkPost(worker, jobs[0]!, false);
      for (const destination of ["threads", "bluesky"])
        expect((await a.outcome(post, destination)).error).toContain("still converting");
      expect(a.containers).toEqual([]);
      expect(records).toEqual([]);
      await setStatus("ready");
      for (const destination of ["threads", "bluesky"])
        await retryDelivery(worker, post, destination, 1);
      for (const job of jobs.slice(1)) await checkPost(worker, job, false);
      expect(a.containers).toMatchObject([{ media_type: "VIDEO" }]);
      expect(records[0]!.record.embed).toMatchObject({ $type: "app.bsky.embed.video" });
    });

    it("video/ISC-16 replaces an unpublished video that is still processing after an edit", async () => {
      const a = await videoSite();
      skipWaits();
      a.statuses.push(...Array<string>(23).fill("IN_PROGRESS"));
      const post = await a.share();
      const edited = await posts.update(post.id, post.siteId, {
        content: "New caption",
        updatedAt: new Date(Date.parse(post.updatedAt) + 1).toISOString(),
      });
      a.statuses.push("IN_PROGRESS");
      await retryDelivery(worker, edited!, "threads", 1);
      await checkPost(worker, jobs[1]!, false);
      expect(a.containers).toHaveLength(2);
      expect(a.containers[1]!.text).toContain("New caption");
      expect(a.published).toEqual(["2"]);
    });

    it("video/ISC-14 reports a rejected upload without Bluesky's message", async () => {
      const a = await videoSite();
      a.service.upload = Response.json(
        { error: "unconfirmed_email", message: "sensitive-sentinel" },
        { status: 401 },
      );
      const post = await a.share();
      const { status, error } = await a.outcome(post, "bluesky");
      expect(status).toBe("failed");
      expect(error).toContain("HTTP 401, unconfirmed_email");
      expect(error).not.toContain("sensitive-sentinel");
      expect(records).toEqual([]);
      expect((await a.outcome(post, "threads")).status).toBe("published");
    });
  });
});

describe("Bluesky POSSE", () => {
  it("posse/ISC-1 posse/ISC-2 posse/ISC-3 connects securely, defaults off and scopes each switch", async () => {
    const logs = vi.spyOn(console, "error");
    const a = await setup();
    const b = await setup("Trees");
    expect(await a.view()).toContain("Not connected");
    const rejected = await a.connect(false, 0, "wrong");
    expect(rejected.status).toBe(400);
    const html = await rejected.text();
    expect(html).toContain("Could not sign in to Bluesky");
    expect(html).not.toContain(password);
    expect((await a.connect(false)).status).toBe(303);
    const connected = await a.view();
    expect(connected).toContain("Connected");
    expect(connected.match(/name="enabled"/g)).toHaveLength(1);
    expect(connected).not.toMatch(/name="enabled"[^>]*checked/);
    expect(connected).not.toContain(password);
    const stored = await db.prepare("SELECT * FROM bluesky_accounts").first();
    expect(stored?.encrypted_password).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain(password);
    expect((await a.connect(true, 1, "  ")).headers.get("location")).toContain("syndication=saved");
    expect((await a.connect(false, 1)).status).toBe(400);
    expect(await a.view()).toMatch(/name="enabled"[^>]*checked/);
    expect(await b.view()).toContain("Not connected");
    expect(await (await a.admin("/admin/sites")).text()).not.toContain(password);
    expect(JSON.stringify(logs.mock.calls)).not.toContain(password);
  });

  it("verifies saved credentials even with sharing off and reports revoked passwords without posting", async () => {
    const a = await setup();
    const saved = await a.connect(false);
    expect(saved.headers.get("location")).toContain("syndication=verified");
    expect(await a.view()).toContain("Verify saved connection");
    const verify = () => a.form("syndication/", { action: "verify", revision: "1", handle });
    const result = await verify();
    expect(result.status).toBe(200);
    expect(await result.text()).toContain(`Bluesky verified @${handle}`);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(password, { status: 401 }));
    const failed = await verify();
    expect(failed.status).toBe(400);
    const html = await failed.text();
    expect(html).toContain("Could not verify");
    expect(html).not.toContain(password);
    expect(await db.prepare("SELECT revision,enabled FROM bluesky_accounts").first()).toEqual({
      revision: 1,
      enabled: 0,
    });
    expect(records).toHaveLength(0);
  });

  it("posse/ISC-4 posse/ISC-7 posse/ISC-11 publishes only on first publication and checks the current site", async () => {
    const a = await setup();
    const b = await setup("Trees");
    await a.create();
    await a.connect();
    await b.connect();
    const draft = await a.create({ "post-status": ["draft"] });
    expect(jobs).toHaveLength(0);
    const update = (replace: object) =>
      a.micropub({ action: "update", url: draft.canonicalUrl, replace });
    expect((await update({ "post-status": ["published"] })).status).toBe(200);
    const other = await b.create();
    expect(jobs).toHaveLength(2);
    await b.connect(false, 1);
    ready.add(other.canonicalUrl);
    ready.add(draft.canonicalUrl);
    await Promise.all([
      checkPost(testEnv, jobs[0]!, false),
      checkPost(testEnv, jobs[0]!, false),
      checkPost(testEnv, jobs[1]!, false),
    ]);
    expect(records).toHaveLength(1);
    expect(records[0]?.record.text).toContain(draft.canonicalUrl);
    expect((await update({ content: ["Edited"] })).status).toBe(200);
    expect((await update({ "post-status": ["draft"] })).status).toBe(200);
    expect((await update({ "post-status": ["published"] })).status).toBe(200);
    expect((await a.micropub({ action: "delete", url: draft.canonicalUrl })).status).toBe(200);
    await checkPost(testEnv, jobs[0]!, false);
    expect(jobs).toHaveLength(2);
    expect(records).toHaveLength(1);
  });

  it.each([1, 5])(
    "posse/ISC-5 posse/ISC-10 waits for the page and uploads up to four of %i photos",
    async (count) => {
      const a = await setup();
      await a.connect();
      const photo = Array.from({ length: count }, (_, i) => ({
        value: `https://photos.example.org/${i}.png`,
        alt: `Photo ${i}`,
      }));
      const post = await a.create({ photo });
      expect(await checkPost(testEnv, jobs[0]!, false)).toBe(false);
      expect(uploads).toBe(0);
      ready.add(post.canonicalUrl);
      await checkPost(testEnv, jobs[0]!, false);
      expect(await delivery(db, post.id)).toMatchObject({ status: "published" });
      expect(records[0]?.record.embed?.images).toEqual(
        photo.slice(0, 4).map(({ alt }, i) => ({ alt, image: { $type: "blob", id: i + 1 } })),
      );
      expect(records[0]?.record.text).toBe(`Hello\n${post.canonicalUrl}`);
    },
  );

  it("reports image conversion failure before any social write", async () => {
    const a = await setup();
    await a.connect();
    const post = await a.create({ photo: ["https://photos.example.org/bad.png"] });
    ready.add(post.canonicalUrl);
    const images = {
      input() {
        throw new Error("invalid image");
      },
    } as unknown as ImagesBinding;
    await checkPost({ ...testEnv, IMAGES: images }, jobs[0]!, false);
    expect((await delivery(db, post.id))?.error).toContain("convert the photo");
    expect(records).toHaveLength(0);
  });

  it("follows public photo redirects but stops private targets and loops", async () => {
    const a = await setup();
    await a.connect();
    for (const path of ["redirect", "unsafe", "loop"]) {
      const post = await a.create({ photo: [`https://photos.example.org/${path}`] });
      ready.add(post.canonicalUrl);
      await checkPost(testEnv, jobs.at(-1)!, false);
      expect((await delivery(db, post.id))?.status).toBe(
        path === "redirect" ? "published" : "failed",
      );
    }
    expect(uploads).toBe(1);
    expect(checks).not.toContain("https://127.0.0.1/private");
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/loop")),
    ).toHaveLength(4);
  });

  it("posse/ISC-5 posse/ISC-6 runs the Workflow until timeout", async () => {
    const a = await setup();
    await a.connect();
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
    expect(records).toHaveLength(0);
    expect(await a.view(`posts/note/${post.slug}/`)).toContain("15 minutes");
    expect(await a.view("posts/")).toContain("Bluesky · Publication failed");
  });

  it("posse/ISC-5 posse/ISC-8 shares each live article, bookmark and reply independently", async () => {
    const a = await setup();
    await a.connect();
    const target = "https://example.org/original";
    const article = await a.create({
      name: ["My title"],
      content: [{ html: "<p>First paragraph</p>" }],
    });
    const bookmark = await a.create({ "bookmark-of": [target] });
    const reply = await a.create({ "in-reply-to": [target] });
    ready.add(reply.canonicalUrl);
    for (const job of jobs) await checkPost(testEnv, job, false);
    expect(records.map((r) => r.record.text)).toEqual([`Hello\n${target}\n${reply.canonicalUrl}`]);
    ready.add(article.canonicalUrl);
    ready.add(bookmark.canonicalUrl);
    for (const job of jobs) await checkPost(testEnv, job, false);
    expect(records.map((r) => r.record.text)).toEqual([
      `Hello\n${target}\n${reply.canonicalUrl}`,
      `My title\n\nFirst paragraph\n${article.canonicalUrl}`,
      `Hello\n${target}\n${bookmark.canonicalUrl}`,
    ]);
  });

  it("posse/ISC-8 posse/ISC-9 formats each type and preserves Unicode and clickable link offsets", async () => {
    const a = await setup();
    const note = await a.create();
    expect(
      blueskyText({
        ...note,
        type: "article",
        title: "Launch",
        content: "## News\n\nRead **this** [update](https://example.org).",
      }).text,
    ).toBe(`Launch\n\nNews Read this update.\n${note.canonicalUrl}`);
    const article = blueskyText({
      ...note,
      type: "article",
      title: "👩🏽‍🌾".repeat(400),
      contentFormat: "html",
      content:
        "<p>It&#8217;s <em>really</em>, really&mdash;good.</p><p>&amp;lt;</p><script>ignored</script>",
    });
    expect(article.text).toContain("👩🏽‍🌾…\n\nIt’s really, really—good. &lt;\n");
    for (const type of POST_TYPES) {
      const target = "https://example.org/original";
      const post = { ...note, type, title: "Title", bookmarkOf: target, inReplyTo: target };
      expect(blueskyText(post).text).toBe(
        {
          article: "Title\n\nHello",
          photo: "Hello",
          note: "Hello",
          reply: `Hello\n${target}`,
          bookmark: `Hello\n${target}`,
          video: "Title\n\nHello",
        }[type] +
          "\n" +
          note.canonicalUrl,
      );
      const long = "👩🏽‍🌾".repeat(500);
      const { text, facets } = blueskyText({ ...post, title: long, content: long });
      const bytes = new TextEncoder().encode(text);
      expect(bytes.length).toBeLessThanOrEqual(3000);
      expect([...new Intl.Segmenter().segment(text)].length).toBeLessThanOrEqual(300);
      for (const { index, features } of facets)
        expect(new TextDecoder().decode(bytes.slice(index.byteStart, index.byteEnd))).toBe(
          features[0]?.uri,
        );
      expect(facets.at(-1)?.features[0]?.uri).toBe(note.canonicalUrl);
    }
  });

  it("posse/ISC-16 records first publication even if scheduling never starts, and recovers abandoned sends", async () => {
    const a = await setup();
    await a.connect();
    const draft = await a.create({ "post-status": ["draft"] });
    await db.prepare("UPDATE posts SET status='published' WHERE id=?").bind(draft.id).run();
    expect(await publication(db, draft.id)).toMatchObject({ status: "waiting", attempt: 0 });
    const sending = await a.create();
    await db
      .prepare("UPDATE destination_deliveries SET status='sending' WHERE post_id=?")
      .bind(sending.id)
      .run();
    await checkPost(testEnv, jobs[0]!, false);
    await expireDeliveries(db, Date.now() + 16 * 60000);
    expect(await publication(db, draft.id)).toMatchObject({ status: "failed", attempt: 0 });
    expect(await delivery(db, sending.id)).toMatchObject({ status: "failed", attempt: 1 });
    expect(await schedule(testEnv, (await posts.findById(draft.id))!, 0)).toBe(true);
    expect(records).toHaveLength(0);
  });

  it("rejects an HTTP permalink before starting the Workflow", async () => {
    const a = await setup("Plain", "http://plain.example.org");
    await a.connect();
    const post = await a.create();
    expect(jobs).toHaveLength(0);
    expect(await publication(db, post.id)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("HTTPS"),
    });
  });

  it("does not probe or share a live page after the deadline", async () => {
    const a = await setup();
    await a.connect();
    const post = await a.create();
    ready.add(post.canonicalUrl);
    await db
      .prepare("UPDATE publication_waits SET started_at=? WHERE post_id=?")
      .bind(new Date(Date.now() - 20 * 60000).toISOString(), post.id)
      .run();
    await checkPost(testEnv, jobs[0]!, false);
    expect(checks).toHaveLength(0);
    expect(records).toHaveLength(0);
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
    await a.connect();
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
    expect(records).toEqual([]);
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
      await expireDeliveries(db);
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
    expect(records).toEqual([]);
    expect((await publication(db, post.id))?.status).toBe("waiting");
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(proof.deployments))
      .mockResolvedValueOnce(Response.json(proof.versions));
    await notify();
    expect(checks).toEqual([post.canonicalUrl]);
    expect(records).toHaveLength(1);
  });

  it("posse/ISC-20 checks another Site in the same batch while the first share is blocked", async () => {
    const a = await eventSite(workerSource);
    const b = await setup("Trees");
    await b.connect();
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
      if (url.pathname.endsWith("createSession")) await secondChecked;
      return original(input, init);
    });
    await consumeBuilds(buildBatch(succeeded, other), buildsEnv);
    expect(checks.sort()).toEqual([a.post.canonicalUrl, two.canonicalUrl].sort());
    expect(records).toHaveLength(2);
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
    expect(records).toHaveLength(1);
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
    expect(records).toHaveLength(2);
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
    expect(records).toHaveLength(1);
    create.mockClear();
    clock.mockReturnValue(start + windowMs + 1);
    await notify(message);
    expect(create).not.toHaveBeenCalled();
  });

  it("posse/ISC-17 waits for an event without polling and expires missing notifications", async () => {
    const a = await setup();
    await a.connect();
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

  it("posse/ISC-21 checks both permalinks before a slow share can exhaust the deadline", async () => {
    const a = await eventSite(workerSource);
    const two = await a.create();
    ready.add(two.canonicalUrl);
    const start = Date.parse((await publication(db, two.id))!.started_at);
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + windowMs - 10000);
    const delivered: string[] = [];
    await deploymentSucceeded(
      testEnv,
      { source: workerSource, id: crypto.randomUUID(), startedAt: start },
      async (_, job) => {
        delivered.push(job.postId);
        clock.mockReturnValue(start + windowMs + 20000);
      },
    );
    expect(checks.sort()).toEqual([a.post.canonicalUrl, two.canonicalUrl].sort());
    expect(delivered.sort()).toEqual([a.post.id, two.id].sort());
  });

  it("posse/ISC-21 posse/ISC-22 probes only pending posts for the mapped Site once per distinct deployment", async () => {
    const a = await setup();
    const other = await setup("Trees");
    await a.connect();
    await other.connect();
    await db.prepare("INSERT INTO publication_sources VALUES(?,?)").bind(a.site.id, "test").run();
    const one = await a.create(),
      two = await a.create();
    await other.create();
    const startedAt = Date.parse((await publication(db, two.id))!.started_at) + 100;
    const clock = vi.spyOn(Date, "now").mockReturnValue(startedAt + 1000);
    const deploy = (id: string, at: number) =>
      deploymentSucceeded(testEnv, { source: "test", id, startedAt: at }, sendReady);
    ready.add(one.canonicalUrl);
    await deploy("old", startedAt - 60000);
    expect(checks).toEqual([]);
    await Promise.all([deploy("first", startedAt), deploy("first", startedAt)]);
    expect(checks.sort()).toEqual([one.canonicalUrl, two.canonicalUrl].sort());
    expect(records).toHaveLength(1);
    await deploy("older", startedAt - 1);
    expect(checks).toHaveLength(2);
    ready.add(two.canonicalUrl);
    await deploy("next", startedAt + 1);
    expect(checks.slice(2)).toEqual([two.canonicalUrl]);
    expect(records).toHaveLength(2);
    clock.mockRestore();
  });

  it("permits the last probe and lets a ready photo finish uploading beyond the readiness window", async () => {
    const a = await setup();
    await a.connect();
    const post = await a.create({ photo: ["https://photos.example.org/one.png"] });
    const start = Date.parse((await publication(db, post.id))!.started_at);
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + windowMs - 30000);
    expect(await checkPost(testEnv, jobs[0]!, false)).toBe(false);
    clock.mockReturnValue(start + windowMs);
    await expireDeliveries(db, Date.now());
    ready.add(post.canonicalUrl);
    duringUpload = async () => {
      clock.mockReturnValue(start + windowMs + 40000);
      await expireDeliveries(db, Date.now());
    };
    await checkPost(testEnv, jobs[0]!, true);
    expect(checks).toHaveLength(2);
    expect(records).toHaveLength(1);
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
    expect(records).toHaveLength(1);
  });

  it("posse/ISC-27 reports a blocked final permalink check without sending", async () => {
    const a = await setup();
    await a.connect();
    const post = await a.create();
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }));
    await checkPost(testEnv, jobs[0]!, true);
    expect((await publication(db, post.id))?.error).toContain("HTTP 403");
    expect(records).toHaveLength(0);
  });

  it.each([
    [".html", true],
    ["/index.html", true],
    ["/", false],
    ["/404.html", false],
    ["https://127.0.0.1/private", false],
  ] as const)("checks canonical redirect %s safely", async (suffix, allowed) => {
    const a = await setup();
    await a.connect();
    const post = await a.create();
    const redirect =
      suffix.startsWith(".") || suffix === "/index.html"
        ? post.canonicalUrl.replace(/\/$/, "") + suffix
        : new URL(suffix, post.canonicalUrl).href;
    vi.mocked(fetch).mockResolvedValueOnce(Response.redirect(redirect));
    ready.add(redirect);
    await checkPost(testEnv, jobs[0]!, false);
    expect(checks).toEqual(allowed ? [redirect] : []);
    expect(records).toHaveLength(allowed ? 1 : 0);
  });

  it.each(["edit", "delete", "unpublish"])(
    "posse/ISC-24 rechecks the post after a concurrent %s during readiness",
    async (action) => {
      const a = await setup();
      await a.connect();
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
      await checkPost(testEnv, jobs[0]!, false);
      expect(records.map((r) => r.record.text)).toEqual(
        action === "edit" ? [`Current\n${post.canonicalUrl}`] : [],
      );
      expect((await publication(db, post.id))?.status).toBe(action === "edit" ? "ready" : "failed");
    },
  );

  it.each(["disable", "replace", "unpublish"])(
    "posse/ISC-24 blocks a write after %s during image upload",
    async (action) => {
      const a = await setup();
      await a.connect();
      const post = await a.create({ photo: ["https://photos.example.org/one.png"] });
      ready.add(post.canonicalUrl);
      duringUpload = async () => {
        if (action === "unpublish")
          await a.micropub({
            action: "update",
            url: post.canonicalUrl,
            replace: { "post-status": ["draft"] },
          });
        else await a.connect(action === "replace", 1, password);
      };
      await checkPost(testEnv, jobs[0]!, false);
      expect(uploads).toBe(1);
      expect(records).toHaveLength(0);
      expect(await delivery(db, post.id)).toMatchObject({
        status: "failed",
        error: expect.stringContaining("changed"),
      });
    },
  );

  it.each([true, false])(
    "posse/ISC-26 reconciles a lost write response only for a matching record: %s",
    async (matches) => {
      const a = await setup();
      await a.connect();
      const post = await a.create({ photo: ["https://photos.example.org/one.png"] });
      ready.add(post.canonicalUrl);
      lostResponse = true;
      await checkPost(testEnv, jobs[0]!, false);
      expect((await delivery(db, post.id))?.status).toBe("failed");
      if (!matches) previous!.record = { text: "Different post" };
      await retryDelivery(testEnv, post, "bluesky", 1);
      await checkPost(testEnv, jobs[1]!, false);
      expect(uploads).toBe(1);
      expect(records).toHaveLength(1);
      expect(await delivery(db, post.id)).toMatchObject({
        status: matches ? "published" : "failed",
        url: matches ? `https://bsky.app/profile/${did}/post/${previous!.rkey}` : null,
      });
    },
  );

  it("posse/ISC-31 admin-ui/ISC-14 shows each post's delivery outcomes and links on the admin list", async () => {
    const a = await setup();
    await a.create({ content: ["Before sharing"] });
    await a.connect();
    const post = await a.create({ "bookmark-of": ["https://example.org/story"] });
    const waiting = await a.view("posts/");
    expect(waiting).toContain("Not syndicated");
    expect(waiting).toContain("Bluesky · Waiting for site");
    ready.add(post.canonicalUrl);
    await checkPost(testEnv, jobs[0]!, false);
    await db
      .prepare(`INSERT INTO destination_deliveries(post_id,destination,status,attempt,updated_at)
      VALUES (?,'threads','failed',1,?), (?,'other','sending',1,?)`)
      .bind(post.id, post.updatedAt, post.id, post.updatedAt)
      .run();
    const list = await a.view("posts/");
    const row = list.split("</article>")[0]!;
    expect(row).toContain("Bluesky · Shared");
    expect(row).toContain(`href="https://bsky.app/profile/${did}/post/${records[0]!.rkey}"`);
    expect(row).toContain(
      `class="tag tag-danger" href="${a.path}posts/bookmark/${post.slug}/">Threads · Failed`,
    );
    expect(row).toContain("Other · Sending");
    expect(list.match(/Bluesky · Shared/g)).toHaveLength(1);
    expect(list).not.toContain("Waiting for site");
  });

  it.each(["bluesky", "test"])(
    "posse/ISC-23 isolates a %s failure, replay and retry",
    async (failing) => {
      const a = await setup();
      await a.connect();
      await db.prepare("INSERT INTO site_destinations VALUES(?,'test')").bind(a.site.id).run();
      const post = await a.create();
      const url = "https://test.example.org/shared";
      const fake = vi.fn(async () => url);
      if (failing === "test") fake.mockRejectedValueOnce(new Error(password));
      else rejectPost = true;
      const registry = new Map(adapters).set("test", fake);
      const job = jobs[0]!;
      ready.add(post.canonicalUrl);
      await probe(testEnv, job, false, (worker, j) => sendReady(worker, j, registry));
      await sendReady(testEnv, job, registry);
      expect(checks).toEqual([post.canonicalUrl]);
      expect(fake).toHaveBeenCalledTimes(1);
      expect(records).toHaveLength(1);
      const results = await deliveries(db, post.id);
      expect(results.find((r) => r.destination === failing)?.status).toBe("failed");
      expect(results.find((r) => r.destination !== failing)?.status).toBe("published");
      const html = await a.view(`posts/note/${post.slug}/`);
      expect(html).toContain("Public permalink confirmed");
      expect(html).not.toContain(password);
      expect((await posts.findById(post.id))?.syndication).toHaveLength(1);
      rejectPost = false;
      expect(await retryDelivery(testEnv, post, failing, 1, registry)).toBe(true);
      expect(await retryDelivery(testEnv, post, failing, 1, registry)).toBe(false);
      const retry = { postId: post.id, attempt: 2, destination: failing };
      await Promise.all([sendOne(testEnv, retry, registry), sendOne(testEnv, retry, registry)]);
      expect(fake).toHaveBeenCalledTimes(failing === "test" ? 2 : 1);
      expect(records).toHaveLength(failing === "bluesky" ? 2 : 1);
      expect(checks).toHaveLength(1);
      const links = [`https://bsky.app/profile/${did}/post/${records[0]?.rkey}`, url];
      for (const query of ["?q=source", `?q=source&url=${encodeURIComponent(post.canonicalUrl)}`]) {
        const text = await (await a.micropub(undefined, query)).text();
        for (const link of links) expect(text.split(link)).toHaveLength(2);
      }
    },
  );

  it("posse/ISC-12 posse/ISC-13 posse/ISC-14 posse/ISC-15 requires owner retry and exposes only confirmed links", async () => {
    const a = await setup();
    await a.connect();
    const post = await a.create();
    const details = `posts/note/${post.slug}/`;
    const source = async () =>
      (await a.micropub(undefined, `?q=source&url=${encodeURIComponent(post.canonicalUrl)}`)).json<{
        properties: { syndication?: string[] };
      }>();
    expect(await a.view(details)).toContain("Waiting for public permalink");
    ready.add(post.canonicalUrl);
    rejectPost = true;
    await checkPost(testEnv, jobs[0]!, false);
    await checkPost(testEnv, jobs[0]!, false);
    expect(records).toHaveLength(1);
    expect((await source()).properties.syndication).toBeUndefined();
    const failed = await a.view(details);
    expect(failed).toContain("HTTP 403");
    expect(failed).not.toContain(password);
    expect(failed).toContain("Retry Bluesky");
    const fields = { post_id: post.id, attempt: "1", destination: "bluesky" };
    const retry = details + "retry/";
    expect((await a.form(retry, { ...fields, csrf_token: "bad" })).status).toBe(403);
    await new D1UserRepository(db).createUserWithIdentity({
      username: "alice",
      provider: "github",
      providerUserId: "1002",
      providerUsername: "alice",
    });
    const alice = await loginViaMockGitHub(app, testEnv, "alice-code");
    expect(
      (
        await app.fetch(
          new Request(origin + a.path + retry, {
            method: "POST",
            headers: { Cookie: alice.cookieHeader },
            body: new URLSearchParams({
              ...fields,
              site_id: a.site.id,
              csrf_token: alice.csrfToken,
            }),
          }),
          testEnv,
        )
      ).status,
    ).toBe(404);
    expect((await a.form(retry, fields)).status).toBe(303);
    ready.clear();
    rejectPost = false;
    await checkPost(testEnv, jobs[1]!, false);
    expect(checks).toHaveLength(1);
    await checkPost(testEnv, jobs[1]!, false);
    expect(records).toHaveLength(2);
    expect(records[0]?.rkey).toBe(records[1]?.rkey);
    const url = `https://bsky.app/profile/${did}/post/${records[0]?.rkey}`;
    expect((await source()).properties.syndication).toEqual([url]);
    expect(await (await a.micropub(undefined, "?q=source")).text()).toContain(url);
    const success = await a.view(details);
    expect(success).toContain(url);
    expect(success).not.toContain("Retry Bluesky");
    expect((await a.form(retry, fields)).status).toBe(409);
  });
});
