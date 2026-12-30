import { introspectWorkflowInstance } from "cloudflare:test";
import { env, type WorkflowStep } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { fetchPageTitle, runTitleJob, saveTitle, type TitleJob } from "../src/posts/page-title";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const bindings = env as unknown as Bindings;
const origin = "http://localhost:8787";
const essay = "https://example.org/essay";
const hookUrl = "https://hooks.example.org/build";

let jobs: TitleJob[];
let pages: Record<string, () => Response>;
let requests: Request[];

const testEnv = {
  ...bindings,
  BLUESKY: {
    create: async ({ params }: { params: TitleJob }) => {
      if ("titlePostId" in params) jobs.push(params);
    },
  },
} as unknown as Bindings;

const step = {
  do: (_name: string, options: unknown, run?: () => unknown) =>
    (run ?? (options as () => unknown))(),
} as unknown as WorkflowStep;

const html =
  (body: string | Uint8Array, type = "text/html; charset=utf-8") =>
  () =>
    new Response(body, { headers: { "Content-Type": type } });
const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { Location: location } });

beforeEach(async () => {
  await resetDb(bindings.DB);
  jobs = [];
  pages = {};
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input instanceof URL ? input.href : input, init);
      requests.push(request);
      return pages[request.url]?.() ?? new Response(null, { status: 404 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(worker = testEnv) {
  const app = createApp({
    githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    deployHook: { notify: async () => {} },
  });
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
  const { site } = await admin<{ site: { id: string } }>("/admin/sites", {
    name: "Garden",
    site_url: "https://garden.example.org",
    deploy_webhook_url: hookUrl,
  });
  const { token } = await admin<{ token: string }>("/admin/tokens", {
    name: "Phone",
    site_id: site.id,
    scopes: "create update delete read",
  });
  const send = (body: object) =>
    app.fetch(
      new Request(`${origin}/micropub`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      worker,
    );
  const create = async (properties: object) => {
    const response = await send({ type: ["h-entry"], properties });
    expect(response.status).toBe(201);
    return response.headers.get("location")!;
  };
  return { send, create };
}

const row = (url: string) =>
  bindings.DB.prepare("SELECT id, title, updated_at FROM posts WHERE canonical_url=?")
    .bind(url)
    .first<{ id: string; title: string | null; updated_at: string }>();
const builds = () => requests.filter(({ url }) => url === hookUrl);

describe("Bookmark titles", () => {
  it("bookmark-titles/ISC-1 fills in a missing title after saving", async () => {
    const a = await setup();
    pages[essay] = html("<title>The essay</title>");
    const url = await a.create({ "bookmark-of": [essay], visibility: ["private"] });
    expect(requests).toEqual([]);
    const before = (await row(url))!;
    expect(before.title).toBeNull();

    await runTitleJob(testEnv, jobs[0]!, step);
    const after = (await row(url))!;
    expect(after.title).toBe("The essay");
    expect(after.updated_at > before.updated_at).toBe(true);
    expect(builds()).toEqual([]);
  });

  it("bookmark-titles/ISC-1 runs in the Workflow", async () => {
    const a = await setup();
    pages[essay] = html("<title>The essay</title>");
    const url = await a.create({ "bookmark-of": [essay], visibility: ["private"] });
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(bindings.BLUESKY, id);
    await bindings.BLUESKY.create({ id, params: jobs[0]! });
    await instance.waitForStatus("complete");
    expect((await row(url))!.title).toBe("The essay");
  });

  it("bookmark-titles/ISC-2 keeps a title from the owner", async () => {
    const a = await setup();
    await a.create({ "bookmark-of": [essay], name: ["Mine"] });
    await a.create({ "in-reply-to": [essay], content: ["Hi"] });
    await a.create({ content: ["Note"] });
    expect(jobs).toEqual([]);

    const url = await a.create({ "bookmark-of": [essay] });
    await a.send({ action: "update", url, replace: { name: ["Added later"] } });
    await saveTitle(testEnv, jobs[0]!.titlePostId, "The essay");
    await runTitleJob(testEnv, jobs[0]!, step);
    expect((await row(url))!.title).toBe("Added later");
    expect(requests).toEqual([]);
  });

  it("bookmark-titles/ISC-3 builds the site again only for a post it shows", async () => {
    const a = await setup();
    pages[essay] = html("<title>The essay</title>");
    await a.create({ "bookmark-of": [essay] });
    await a.create({ "bookmark-of": [essay], "post-status": ["draft"] });
    const deleted = await a.create({ "bookmark-of": [essay] });
    await a.send({ action: "delete", url: deleted });
    for (const job of jobs) await runTitleJob(testEnv, job, step);
    expect(builds()).toHaveLength(1);
    expect((await row(deleted))!.title).toBeNull();
  });

  it("bookmark-titles/ISC-4 saves the bookmark when the lookup can't start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      ...testEnv,
      BLUESKY: { create: () => Promise.reject(new Error("Unavailable")) },
    } as unknown as Bindings;
    const a = await setup(broken);
    expect(await row(await a.create({ "bookmark-of": [essay] }))).toMatchObject({ title: null });
  });

  it("bookmark-titles/ISC-4 leaves the title empty when a page has none to give", async () => {
    for (const response of [
      () => new Response(null, { status: 403 }),
      html("<title>File</title>", "application/pdf"),
      html("<p>No title</p>"),
      html("<title>  </title>"),
      redirect(essay),
    ]) {
      pages[essay] = response;
      expect(await fetchPageTitle(essay)).toBeNull();
    }
    for (const status of [429, 503]) {
      pages[essay] = () => new Response(null, { status });
      await expect(fetchPageTitle(essay)).rejects.toThrow(`HTTP ${status}`);
    }
  });

  it("bookmark-titles/ISC-5 fetches only public addresses, without credentials", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://169.254.169.254/latest",
      "http://localhost:8787/",
      "https://user:pass@example.org/",
      "ftp://example.org/",
    ])
      expect(await fetchPageTitle(url)).toBeNull();
    expect(requests).toEqual([]);

    pages[essay] = redirect("http://10.0.0.1/");
    expect(await fetchPageTitle(essay)).toBeNull();
    expect(requests).toHaveLength(1);

    pages[essay] = redirect("/final");
    pages["https://example.org/final"] = html("<title>Moved</title>");
    expect(await fetchPageTitle(essay)).toBe("Moved");
    for (const { headers } of requests)
      expect([...headers.keys()].sort()).toEqual(["accept", "user-agent"]);
  });

  it("bookmark-titles/ISC-6 reads titles as people see them", async () => {
    const title = async (body: string | Uint8Array, type?: string) => {
      pages[essay] = html(body, type);
      return fetchPageTitle(essay);
    };
    expect(
      await title(
        `<head><title>Essay | Example News</title><meta property="og:title" content="Tom &amp; Ann&#8217;s &quot;essay&quot;"></head>`,
      ),
    ).toBe(`Tom & Ann’s "essay"`);
    expect(
      await title("<title>\n  Fish &amp;amp; chips\n </title><svg><title>Icon</title></svg>"),
    ).toBe("Fish &amp; chips");
    expect(await title("<!-- <title>Old</title> --><title>New</title>")).toBe("New");
    const latin = Uint8Array.from("<title>Caf\xe9</title>", (c) => c.charCodeAt(0));
    expect(await title(latin, "text/html; charset=iso-8859-1")).toBe("Café");
    expect(await title(`<title>${"a".repeat(400)}</title>`)).toHaveLength(300);
    expect(await title(`<title>Big</title>${"x".repeat(3 * 1024 * 1024)}`)).toBe("Big");
  });
});
