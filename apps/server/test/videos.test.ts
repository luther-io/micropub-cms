import { env } from "cloudflare:workers";
import type { WorkflowStep } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { D1TokenRepository } from "../src/auth/token-repo";
import { D1SiteRepository } from "../src/sites/site-repo";
import { sha256Hex } from "../src/crypto";
import type { DeployHookTrigger } from "../src/deploy/deploy-hook";
import type { Bindings } from "../src/env";
import { D1MediaRepository } from "../src/media/media-repo";
import { readMultipart } from "../src/media/multipart-stream";
import {
  detectVideoContentType,
  expireConversions,
  releasePosts,
  runVideoJob,
  type VideoJob,
} from "../src/media/video";
import { deploymentSucceeded, expireWaits, publication } from "../src/publication/publication";
import {
  savedNotice,
  buildSolidPngBytes,
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
  sampleImageFile,
} from "./helpers";

const bindings = env as unknown as Bindings;
const db = bindings.DB;
const origin = "http://localhost:8787";
const converted = new TextEncoder().encode("converted mp4 bytes");

let jobs: VideoJob[];
let conversions: string[];
let reply: () => Response;
let hooks: DeployHookTrigger[];

const done = (extra: object = {}) =>
  Response.json({
    state: "done",
    width: 1080,
    height: 1920,
    duration: 12.4,
    size: converted.length,
    gps: null,
    ...extra,
  });

const converter = {
  idFromName: (name: string) => name,
  get: () => ({
    destroy: async () => {},
    fetch: async (request: Request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/convert") {
        conversions.push(await sha256Hex(new Uint8Array(await request.arrayBuffer())));
        return new Response(null, { status: 202 });
      }
      if (pathname === "/health") return new Response("ok");
      if (pathname === "/status") return reply();
      if (pathname === "/video") return new Response(converted);
      return new Response(buildSolidPngBytes({ width: 1080, height: 1920 }));
    },
  }),
};

const testEnv = {
  ...bindings,
  MEDIA_BASE_URL: "https://media.example.org",
  VIDEO_CONVERTER: converter,
  BLUESKY: {
    create: async ({ params }: { params: VideoJob }) => {
      jobs.push(params);
    },
  },
} as unknown as Bindings;

const deployHook = {
  notify: async (trigger: DeployHookTrigger) => {
    hooks.push(trigger);
  },
};
const app = createApp({
  githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
  deployHook,
});

// Runs each step once, so a thrown error means the Workflow used up its retries.
const step = {
  do: (_name: string, options: unknown, run?: () => unknown) =>
    (run ?? (options as () => unknown))(),
} as unknown as WorkflowStep;

function videoFile(seed = "clip", name = "IMG_0042.MOV", size = 64) {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode("\0\0\0\x14ftypqt  " + seed));
  return new File([bytes], name, { type: "video/quicktime" });
}

async function emptyBucket(bucket: R2Bucket) {
  await Promise.all((await objects(bucket)).map((key) => bucket.delete(key)));
}

beforeEach(async () => {
  await resetDb(db);
  await Promise.all([emptyBucket(bindings.MEDIA), emptyBucket(bindings.MEDIA_ORIGINALS)]);
  jobs = [];
  conversions = [];
  hooks = [];
  reply = done;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(worker = testEnv) {
  const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, worker);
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
        worker,
      )
    ).json<T>();
  const { site } = await admin<{ site: { id: string; slug: string } }>("/admin/sites", {
    name: "Garden",
    site_url: "https://garden.example.org",
    deploy_webhook_url: "https://hooks.example.org/build",
  });
  const { token: buildToken } = await admin<{ token: string }>("/admin/tokens", {
    name: "Site build",
    site_id: site.id,
    scopes: "read",
  });
  const listed = async () => {
    const response = await app.fetch(
      new Request(`${origin}/micropub?q=source`, {
        headers: { Authorization: `Bearer ${buildToken}` },
      }),
      worker,
    );
    return (await response.json<{ paging: { total: number } }>()).paging.total;
  };
  const { token } = await admin<{ token: string }>("/admin/tokens", {
    name: "Phone",
    site_id: site.id,
    scopes: "create update delete media read draft",
  });
  const path = `/admin/sites/${site.slug}/`;
  const authorized = (url: string, init: RequestInit = {}) =>
    app.fetch(
      new Request(origin + url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
      }),
      worker,
    );
  const upload = (file: File) => {
    const body = new FormData();
    body.set("file", file);
    return authorized("/media", { method: "POST", body });
  };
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
  const source = async (url: string) =>
    (
      await (
        await authorized(`/micropub?q=source&url=${encodeURIComponent(url)}`)
      ).json<{ properties: Record<string, unknown[]> }>()
    ).properties;
  const view = async (endpoint: string) =>
    (
      await app.fetch(
        new Request(origin + path + endpoint, { headers: { Cookie: cookieHeader } }),
        worker,
      )
    ).text();
  const form = (endpoint: string, fields: Record<string, string>) =>
    app.fetch(
      new Request(origin + path + endpoint, {
        method: "POST",
        headers: { Cookie: cookieHeader },
        body: new URLSearchParams({ site_id: site.id, csrf_token: csrfToken, ...fields }),
      }),
      worker,
    );
  const media = async () =>
    (await authorized("/media?q=source")).json<{ items: Record<string, unknown>[] }>();
  const share = () =>
    db.prepare("INSERT INTO site_destinations VALUES(?,'bluesky')").bind(site.id).run();
  const postId = async (url: string) =>
    (await db.prepare("SELECT id FROM posts WHERE canonical_url=?").bind(url).first<string>("id"))!;
  return {
    site,
    authorized,
    upload,
    micropub,
    create,
    source,
    view,
    form,
    media,
    share,
    postId,
    listed,
  };
}

async function objects(bucket: R2Bucket) {
  return (await bucket.list()).objects.map(({ key }) => key);
}

/** Run the newest conversion, sending its Deploy Hook to `hooks`. */
async function convert(job = jobs.filter((entry) => entry.videoId).at(-1)!) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      hooks.push({ deployWebhookUrl: String(url) } as DeployHookTrigger);
      return new Response();
    }),
  );
  await runVideoJob(testEnv, job, step);
}

describe("Video posts", () => {
  it("video/ISC-1 lists Video only when conversion is configured", async () => {
    const types = async (worker: Bindings) => {
      const response = await (await setup(worker)).authorized("/micropub?q=config");
      const config = await response.json<{ "post-types": { type: string }[] }>();
      return config["post-types"].map(({ type }) => type);
    };
    expect(await types(testEnv)).toContain("video");
    await resetDb(db);
    expect(await types({ ...testEnv, VIDEO_CONVERTER: undefined })).toEqual([
      "article",
      "note",
      "photo",
      "bookmark",
      "reply",
    ]);
  });

  it("video/ISC-2 makes a post with a video a Video, except bookmarks and replies", async () => {
    const a = await setup();
    const video = "https://cdn.example.org/clip.mp4";
    const other = "https://example.org/original";
    expect(await a.create({ video: [video], name: ["Trip"], photo: [video + ".jpg"] })).toBe(
      "https://garden.example.org/videos/trip/",
    );
    expect(await a.create({ video: [video], "bookmark-of": [other], content: ["Saved"] })).toBe(
      "https://garden.example.org/bookmarks/saved/",
    );
    expect(await a.create({ video: [video], "in-reply-to": [other], content: ["Yes"] })).toBe(
      "https://garden.example.org/replies/yes/",
    );
    const response = await a.authorized("/micropub", {
      method: "POST",
      body: new URLSearchParams([
        ["h", "entry"],
        ["content", "From a form"],
        ["video[]", video],
      ]),
    });
    expect(response.headers.get("location")).toBe("https://garden.example.org/videos/from-a-form/");
    expect((await a.micropub({ properties: { video: ["javascript:alert(1)"] } })).status).toBe(400);
  });

  it("video/ISC-3 keeps videos through create, read, replace, add and delete", async () => {
    const a = await setup();
    const [one, two, three] = [1, 2, 3].map((n) => `https://cdn.example.org/${n}.mp4`);
    const url = await a.create({ video: [{ value: one, alt: "A wave" }], content: ["Sea"] });
    const videos = async (change?: object) => {
      if (change) expect((await a.micropub({ action: "update", url, ...change })).status).toBe(200);
      return (await a.source(url)).video;
    };
    expect(await videos()).toEqual([{ value: one, alt: "A wave" }]);
    expect(await videos({ replace: { video: [two] } })).toEqual([two]);
    expect(await videos({ add: { video: [two, three] } })).toEqual([two, three]);
    expect(await videos({ delete: { video: [two] } })).toEqual([three]);
    expect(await videos({ replace: { content: ["Ocean"] } })).toEqual([three]);
    const draft = { "post-status": ["draft"] };
    expect(await videos({ replace: draft, delete: ["video"] })).toBeUndefined();
  });

  it("video/ISC-2 ignores videos while conversion is off", async () => {
    const a = await setup({ ...testEnv, VIDEO_CONVERTER: undefined });
    const url = await a.create({ video: ["https://cdn.example.org/a.mp4"], content: ["Plain"] });
    expect(url).toBe("https://garden.example.org/notes/plain/");
    expect(await a.source(url)).not.toHaveProperty("video");
  });

  it("video/ISC-19 moves this Site's own video out of a post body", async () => {
    const a = await setup();
    const own = (await a.upload(videoFile())).headers.get("location")!;
    const url = await a.create({
      content: [`<video controls src="${own}"></video>\n\nAt the lake`],
    });
    expect(url).toBe("https://garden.example.org/videos/at-the-lake/");
    expect(await a.source(url)).toMatchObject({ video: [own], content: ["At the lake"] });

    const foreign = '<video src="https://example.org/a.mp4"></video>';
    const note = await a.create({ content: [foreign] });
    expect(note).toContain("/notes/");
    expect((await a.source(note)).content).toEqual([foreign]);

    // The storage key alone must not let another URL scheme through.
    const script = `Bad <video src="javascript:alert(1)//${own}"></video>`;
    expect((await a.source(await a.create({ content: [script] }))).video).toBeUndefined();

    const other = (await a.upload(videoFile("other"))).headers.get("location")!;
    const content = `More <video src='${other}'></video>`;
    await a.micropub({ action: "update", url, replace: { content: [content] } });
    expect(await a.source(url)).toMatchObject({ video: [own, other], content: ["More"] });
  });
});

describe("Video uploads", () => {
  it("cms-auth/ISC-11, 13: waits for the last destination before assigning storage and conversion", async () => {
    const a = await setup();
    const sites = new D1SiteRepository(db);
    const owner = (await db
      .prepare("SELECT user_id FROM sites WHERE id=?")
      .bind(a.site.id)
      .first<string>("user_id"))!;
    const b = await sites.create(owner, { name: "Videos" }, origin);
    const tokens = new D1TokenRepository(db);
    const { record, plaintext } = await tokens.mintToken({
      name: "Studio",
      userId: owner,
      clientId: "https://writer.example.test/",
      scopes: ["media"],
      grant: {
        mode: "selected",
        sites: (await sites.listByUser(owner)).map(({ id, authRevision }) => ({
          id,
          authRevision,
        })),
      },
    });
    const c = await sites.create(owner, { name: "Elsewhere" }, origin);
    const uid = (id: string) => `${origin}/destinations/${id}`;
    const send = (file: File, query?: string, ...fields: string[]) => {
      const body = new FormData();
      body.append("file", file);
      for (const field of fields) body.append("mp-destination", field);
      return a.authorized(query ? `/media?mp-destination=${query}` : "/media", {
        method: "POST",
        body,
        headers: { Authorization: `Bearer ${plaintext}` },
      });
    };
    expect((await send(videoFile(), uid(a.site.id), uid(b.id))).status).toBe(400);
    expect((await send(videoFile(), undefined, uid(c.id))).status).toBe(403);
    expect((await send(videoFile(), undefined, uid(b.id), uid(a.site.id))).status).toBe(400);
    await sites.setDefault(c.id, owner);
    expect((await send(videoFile())).status).toBe(400);
    expect(await objects(bindings.MEDIA_ORIGINALS)).toEqual([]);
    expect(await objects(bindings.MEDIA)).toEqual([]);
    expect(jobs).toEqual([]);

    const file = videoFile("large", "Testing a video.mov", 9 * 1024 * 1024);
    const uploaded = await send(file, undefined, uid(b.id));
    expect(uploaded.status).toBe(201);
    const url = uploaded.headers.get("location")!;
    expect(url).toContain(`/${b.id}/`);
    expect((await send(file, uid(b.id))).headers.get("location")).toBe(url);
    expect(jobs).toHaveLength(1);
    const asset = (await new D1MediaRepository(db).findById(jobs[0]!.videoId))!;
    expect(asset.siteId).toBe(b.id);
    expect(asset.originalR2Key).toMatch(`originals/${b.id}/`);
    expect(await objects(bindings.MEDIA_ORIGINALS)).toEqual([asset.originalR2Key]);
    expect((await a.media()).items).toEqual([]);
    expect((await a.micropub({ properties: { video: [url] } })).status).toBe(403);
    await convert();
    expect(conversions).toEqual([await sha256Hex(new Uint8Array(await file.arrayBuffer()))]);
    const keys = await objects(bindings.MEDIA);
    expect(keys).toContain(asset.r2Key);
    expect(keys.length).toBeGreaterThan(1);
    expect(keys.every((key) => key.startsWith(`${b.id}/`))).toBe(true);
    await tokens.revoke(record.id, owner);
    expect((await send(videoFile(), uid(b.id))).status).toBe(401);
    expect(await objects(bindings.MEDIA_ORIGINALS)).toEqual([asset.originalR2Key]);
  });

  it("video/ISC-9 stores the original unchanged and private", async () => {
    const a = await setup();
    // Larger than one storage part.
    const file = videoFile("big", "IMG 7.mov", 9 * 1024 * 1024);
    const response = await a.upload(file);
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toMatch(
      /^https:\/\/media\.example\.org\/[\w-]+\/\d{4}\/\d{2}\/[0-9a-f]{12}-img-7-[0-9a-f]{8}\.mp4$/,
    );
    const [key] = await objects(bindings.MEDIA_ORIGINALS);
    const stored = await (await bindings.MEDIA_ORIGINALS.get(key!))!.arrayBuffer();
    expect(await sha256Hex(new Uint8Array(stored))).toBe(
      await sha256Hex(new Uint8Array(await file.arrayBuffer())),
    );
    expect(await objects(bindings.MEDIA)).toEqual([]);
    expect((await a.authorized(`/media-files/${key}`)).status).toBe(404);
    expect((await a.media()).items).toMatchObject([{ status: "processing", duration: null }]);
  });

  it("video/ISC-6 returns the first URL for the same file without converting it again", async () => {
    const a = await setup();
    const first = (await a.upload(videoFile())).headers.get("location");
    expect((await a.upload(videoFile("clip", "copy.mov"))).headers.get("location")).toBe(first);
    expect(jobs).toHaveLength(1);
    expect(await objects(bindings.MEDIA_ORIGINALS)).toHaveLength(1);
  });

  it("video/ISC-6 keeps the original when saving succeeds but the reply is lost", async () => {
    const real = D1MediaRepository.prototype.create;
    vi.spyOn(D1MediaRepository.prototype, "create").mockImplementationOnce(async function (
      this: D1MediaRepository,
      input,
    ) {
      await real.call(this, input);
      throw new Error("Network connection lost");
    });
    const a = await setup();
    expect((await a.upload(videoFile())).status).toBe(201);
    expect(await objects(bindings.MEDIA_ORIGINALS)).toHaveLength(1);
    expect(jobs).toHaveLength(1);
  });

  it("video/ISC-5 accepts camera brands and leaves HEIC and audio to the image check", () => {
    const detect = (brand: string) =>
      detectVideoContentType(new TextEncoder().encode(`\0\0\0\x14ftyp${brand}`));
    expect(["isom", "XAVC", "M4VH", "qt  "].map(detect)).toEqual([
      "video/mp4",
      "video/mp4",
      "video/mp4",
      "video/quicktime",
    ]);
    const others = ["avif", "avis", "heic", "heix", "mif1", "M4A "];
    expect(others.map(detect).every((type) => type === null)).toBe(true);
  });

  it("video/ISC-5 rejects oversized and non-video files and stores nothing", async () => {
    const a = await setup();
    const tooLarge = await a.upload(videoFile("huge", "huge.mov", 90 * 1024 * 1024 + 1));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({
      error_description: "Video exceeds the 90 MB upload limit",
    });
    // Images keep their own limit.
    expect((await a.upload(new File([new Uint8Array(21 * 1024 * 1024)], "a.jpg"))).status).toBe(
      413,
    );
    expect((await a.upload(new File(["not a video, just text"], "a.mov"))).status).toBe(400);
    // A dropped connection leaves the body without its last boundary.
    const cut = await a.authorized("/media", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=x" },
      body: `--x\r\nContent-Disposition: form-data; name="file"; filename="a.mov"\r\n\r\n\0\0\0\x14ftypqt  half`,
    });
    expect(cut.status).toBe(400);
    const wrongSite = new FormData();
    wrongSite.set("file", videoFile());
    wrongSite.set("mp-destination", "https://other.example.org");
    const denied = await a.authorized("/media", { method: "POST", body: wrongSite });
    expect(denied.status).toBeGreaterThanOrEqual(400);

    expect(await objects(bindings.MEDIA_ORIGINALS)).toEqual([]);
    expect(await objects(bindings.MEDIA)).toEqual([]);
    expect((await a.media()).items).toEqual([]);
    expect(jobs).toEqual([]);
  });

  it("video/ISC-5 rejects videos when conversion is off and still accepts photos", async () => {
    const a = await setup({ ...testEnv, VIDEO_CONVERTER: undefined });
    expect((await a.upload(videoFile())).status).toBe(400);
    expect((await a.upload(sampleImageFile("image/png", "tree.png"))).status).toBe(201);
    expect((await a.media()).items).toHaveLength(1);
    expect((await a.media()).items[0]).not.toHaveProperty("status");
  });

  it("video/ISC-4 reads multipart bodies split at any byte", async () => {
    const payload = "one\r\n--bound\r\n-- two\r\n";
    const body = [
      "--boundary",
      'Content-Disposition: form-data; name="mp-destination"',
      "",
      "https://garden.example.org",
      "--boundary",
      'Content-Disposition: form-data; name="file"; filename="caf\u00e9 %22a%22.mov"',
      "Content-Type: video/quicktime",
      "",
      payload,
      "--boundary",
      'Content-Disposition: form-data; name="empty"',
      "",
      "",
      "--boundary--",
      "",
    ].join("\r\n");
    const bytes = new TextEncoder().encode(body);
    for (let size = 1; size < 40; size++) {
      const stream = new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
          controller.close();
        },
      });
      const request = new Request(origin, {
        method: "POST",
        headers: { "Content-Type": 'multipart/form-data; boundary="boundary"' },
        body: stream,
      });
      const parts = [];
      for await (const { name, filename, body: chunks } of readMultipart(request, 10_000)) {
        let text = "";
        const decoder = new TextDecoder();
        for await (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
        parts.push([name, filename, text]);
      }
      expect(parts).toEqual([
        ["mp-destination", undefined, "https://garden.example.org"],
        ["file", 'café "a".mov', payload],
        ["empty", undefined, ""],
      ]);
    }
  });
});

describe("Video conversion", () => {
  it("video/ISC-8 stores the MP4, a poster and the video's details", async () => {
    const a = await setup();
    const file = videoFile();
    const url = (await a.upload(file)).headers.get("location")!;
    await convert();
    expect(conversions).toEqual([await sha256Hex(new Uint8Array(await file.arrayBuffer()))]);
    const item = (await a.media()).items[0]!;
    expect(item).toMatchObject({
      url,
      "content-type": "video/mp4",
      status: "ready",
      duration: 12.4,
      size: converted.length,
      width: 1080,
      height: 1920,
      variants: { "480": { width: 480 }, "960": { width: 960 } },
    });
    const key = new URL(url).pathname.slice(1);
    expect(await (await bindings.MEDIA.get(key))!.text()).toBe("converted mp4 bytes");
  });

  it("video/ISC-8 leaves no posters behind when one can't be stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await setup();
    await a.upload(videoFile());
    const put = bindings.MEDIA.put.bind(bindings.MEDIA) as (...args: unknown[]) => unknown;
    const spy = vi.spyOn(bindings.MEDIA, "put").mockImplementation((async (
      key: string,
      ...rest: unknown[]
    ) => {
      if (key.endsWith("-w960.webp")) throw new Error("R2 is down");
      return put(key, ...rest);
    }) as never);
    await convert();
    expect(spy.mock.calls.length).toBeGreaterThan(1);
    expect((await a.media()).items).toMatchObject([{ status: "failed" }]);
    expect((await objects(bindings.MEDIA)).filter((key) => key.endsWith(".webp"))).toEqual([]);
  });

  it("video/ISC-10 holds the site build and sharing until the video is ready", async () => {
    const a = await setup();
    await a.share();
    await db.prepare("INSERT INTO publication_sources VALUES(?,'build')").bind(a.site.id).run();
    const video = (await a.upload(videoFile())).headers.get("location")!;
    const url = await a.create({ video: [video], content: ["Waves"] });
    await a.micropub({ action: "update", url, replace: { content: ["Big waves"] } });
    expect(hooks).toEqual([]);
    expect(await a.listed()).toBe(0);

    // Neither an unrelated deployment nor the 15-minute limit may touch the held post.
    const id = await a.postId(url);
    const probes = vi.fn(async () => new Response());
    vi.stubGlobal("fetch", probes);
    await deploymentSucceeded(testEnv, { source: "build", id: "other", startedAt: Date.now() });
    await db
      .prepare("UPDATE publication_waits SET started_at=?")
      .bind(new Date(Date.now() - 40 * 60_000).toISOString())
      .run();
    await expireWaits(db, Date.now());
    expect(probes).not.toHaveBeenCalled();
    expect(await publication(db, id)).toMatchObject({ status: "waiting", attempt: 0 });

    await convert();
    expect(hooks.map((hook) => hook.deployWebhookUrl)).toEqual(["https://hooks.example.org/build"]);
    expect(await a.listed()).toBe(1);
    const wait = await publication(db, id);
    expect(wait).toMatchObject({ status: "waiting", attempt: 1 });
    expect(Date.now() - Date.parse(wait!.started_at)).toBeLessThan(60_000);
    const shares = () => jobs.filter((job) => "postId" in job);
    expect(shares()).toHaveLength(1);
    // A repeated Workflow step must not start sharing twice.
    await releasePosts(testEnv, jobs[0]!.videoId, deployHook);
    expect(shares()).toHaveLength(1);
  });

  it("video/ISC-10 leaves drafts alone and publishes them normally once the video is ready", async () => {
    const a = await setup();
    const video = (await a.upload(videoFile())).headers.get("location")!;
    const url = await a.create({ video: [video], "post-status": ["draft"], content: ["Soon"] });
    await convert();
    expect(hooks).toEqual([]);
    await a.micropub({ action: "update", url, replace: { "post-status": ["published"] } });
    expect(hooks).toMatchObject([{ event: "post.published" }]);
  });

  it("video/ISC-11 shows a failed conversion and retries it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await setup();
    await a.share();
    const video = (await a.upload(videoFile())).headers.get("location")!;
    await a.create({ video: [video], content: ["Waves"] });
    reply = () => Response.json({ error: "The file has no video track." }, { status: 422 });
    await convert();
    expect(hooks).toEqual([]);
    const detail = "posts/video/waves/";
    for (const page of ["media/", detail]) {
      const html = await a.view(page);
      expect(html).toContain("The file has no video track.");
      expect(html).toContain("Retry Conversion");
    }

    const { videoId } = jobs[0]!;
    const retry = () => a.form(`media/${videoId}/convert/`, { attempt: "1" });
    expect((await retry()).status).toBe(303);
    expect((await retry()).status).toBe(409);
    expect(await a.view("media/")).toContain("Converting");
    reply = done;
    // The first attempt can no longer change anything.
    await convert(jobs[0]);
    expect(hooks).toEqual([]);
    await convert({ videoId, videoAttempt: 2 });
    expect(hooks).toHaveLength(1);
    expect(jobs.filter((job) => "postId" in job)).toHaveLength(1);
    expect(await a.view(detail)).toContain("<video");
    expect(await a.view("media/")).not.toContain("Retry Conversion");

    // Uploading a failed video again retries it.
    await a.upload(videoFile("second"));
    reply = () => Response.json({ error: "Broken." }, { status: 422 });
    await convert();
    await a.upload(videoFile("second"));
    expect(jobs.at(-1)).toMatchObject({ videoAttempt: 2 });

    // Converter outages are retried by the Workflow, then reported without internal details.
    await a.upload(videoFile("third"));
    reply = () => new Response("secret detail", { status: 500 });
    await convert();
    expect(await a.view("media/")).toContain("The video could not be converted. Try again.");
  });

  it("video/ISC-11 reports an abandoned conversion", async () => {
    const a = await setup();
    await a.upload(videoFile());
    await expireConversions(db);
    expect((await a.media()).items).toMatchObject([{ status: "processing" }]);
    await expireConversions(db, Date.now() + 5 * 60 * 60_000);
    expect((await a.media()).items).toMatchObject([{ status: "failed" }]);
  });

  it("video/ISC-11 releases a post when its failed video is replaced or deleted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await setup();
    await a.share();
    const good = (await a.upload(videoFile("good"))).headers.get("location")!;
    await convert();
    const broken = (await a.upload(videoFile("broken"))).headers.get("location")!;
    const both = await a.create({ video: [good, broken], content: ["Waves"] });
    const only = await a.create({ video: [broken], content: ["Tide"] });
    const { videoId } = jobs.filter((job) => job.videoId).at(-1)!;

    // Its files would come back if it were deleted while converting.
    expect((await a.form(`media/${videoId}/delete/`, {})).status).toBe(409);
    reply = () => Response.json({ error: "Broken." }, { status: 422 });
    await convert();
    hooks = [];

    const refused = await a.micropub({ action: "update", url: only, delete: ["video"] });
    expect(refused.status).toBe(400);
    expect(hooks).toEqual([]);

    expect((await a.form(`media/${videoId}/delete/`, {})).status).toBe(303);
    expect(hooks).toMatchObject([{ event: "media.deleted" }]);
    expect(await publication(db, await a.postId(both))).toMatchObject({ attempt: 1 });
    expect((await a.source(both)).video).toEqual([good]);
    expect((await a.source(only))["post-status"]).toEqual(["draft"]);
    const originals = await objects(bindings.MEDIA_ORIGINALS);
    expect(originals).toHaveLength(1);

    await a.micropub({
      action: "update",
      url: only,
      replace: { video: [good], "post-status": ["published"] },
    });
    expect((await a.source(only))["post-status"]).toEqual(["published"]);
  });

  it("video/ISC-12 saves the place, never the coordinates", async () => {
    const worker = { ...testEnv, MAPS_CO_GEOCODE_KEY: "key" };
    const a = await setup(worker);
    await db.prepare("UPDATE sites SET location_lookup=1").run();
    await a.upload(videoFile());
    reply = () => done({ gps: { lat: 28.6139, lon: 77.209 } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ address: { city: "Delhi", country: "India", country_code: "in" } }),
      ),
    );
    await runVideoJob(worker, jobs[0]!, step);
    expect((await a.media()).items).toMatchObject([{ location: { city: "Delhi" } }]);
    expect(await a.view("media/")).toContain("Delhi");
    expect(JSON.stringify(await db.prepare("SELECT * FROM media_assets").all())).not.toContain(
      "28.6139",
    );
  });

  it("video/ISC-18 leaves videos out of image backfills", async () => {
    const a = await setup();
    await a.upload(videoFile());
    await a.upload(sampleImageFile("image/png", "tree.png"));
    await convert();
    const before = await new D1MediaRepository(db).listAllBySite(a.site.id);
    const response = await a.form("media/backfill/", {});
    expect(savedNotice(response).get("notice")).toBe("media_backfill_noop");
    expect(await new D1MediaRepository(db).listAllBySite(a.site.id)).toEqual(before);
  });
});

it("video/ISC-21 answers range requests so videos can seek", async () => {
  const a = await setup();
  const url = (await a.upload(videoFile())).headers.get("location")!;
  await convert();
  const get = (range?: string) =>
    app.fetch(
      new Request(`${origin}/media-files${new URL(url).pathname}`, {
        headers: range ? { Range: range } : {},
      }),
      testEnv,
    );
  const total = converted.length;
  for (const [range, expected, text] of [
    ["bytes=0-1", `bytes 0-1/${total}`, "co"],
    ["bytes=10-", `bytes 10-${total - 1}/${total}`, "mp4 bytes"],
    ["bytes=-5", `bytes ${total - 5}-${total - 1}/${total}`, "bytes"],
    ["bytes=14-999", `bytes 14-${total - 1}/${total}`, "bytes"],
  ] as const) {
    const response = await get(range);
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(expected);
    expect(await response.text()).toBe(text);
  }
  const beyond = await get("bytes=999-");
  expect(beyond.status).toBe(416);
  expect(beyond.headers.get("Content-Range")).toBe(`bytes */${total}`);
  const whole = await get();
  expect(whole.status).toBe(200);
  expect(whole.headers.get("Accept-Ranges")).toBe("bytes");
  expect(whole.headers.get("Content-Type")).toBe("video/mp4");
});
