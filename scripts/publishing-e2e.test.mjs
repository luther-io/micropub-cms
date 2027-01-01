import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runPublishingTest } from "./publishing-e2e.mjs";

const cms = "https://staging-cms.example";
const origin = "https://journal.example";
const site = `${cms}/destinations/${"a".repeat(24)}`;
const control = `${cms}/destinations/${"b".repeat(24)}`;
const photo = `${cms}/media-files/${"a".repeat(24)}/2026/12/0123456789ab-lake-123-w960.webp`;
const targets = {
  SERVER_BASE_URL: cms,
  MPCMS_SITE: site,
  MPCMS_PUBLIC_URL: origin,
  CONTROL_SITE: control,
  CONTROL_URL: "https://control.invalid",
  PHOTO_URL: photo,
};
const env = {
  CMS_ENVIRONMENT: "staging",
  PUBLISHING_TARGETS: JSON.stringify(targets),
  WRITER_TOKEN: "synthetic-writer",
  CONTROL_TOKEN: "synthetic-control",
};
const settings = (patch) => ({
  ...env,
  PUBLISHING_TARGETS: JSON.stringify({ ...targets, ...patch }),
});

function fixture(fault) {
  const posts = new Map();
  const deleted = [];
  const logs = [];
  const requests = [];
  let clock = 0;
  let builds = 0;
  let imageChecks = 0;
  let published;
  const missing = () => new Response(null, { status: 404 });
  function render(path) {
    if (path.startsWith("/articles/"))
      return fault === "hidden page" ? new Response("leak") : missing();
    if (fault === "stall" || !published)
      return path.startsWith("/photos/") ? missing() : new Response("empty");
    const link = `/photos/${published["mp-slug"][0]}/`;
    const [image] = published.photo;
    const leak = fault === "leak" ? [...posts.values()].map((p) => p.content[0]).join() : "";
    const src = fault === "wrong photo" ? "unrelated" : image.value;
    return new Response(`<a href="${link}">${published.name[0]}</a>
      <img src="${src}" alt="${image.alt}">${published.url[0]} ${leak}`);
  }
  async function request(input, init) {
    const url = new URL(input);
    requests.push({ input, init });
    if (input === photo) {
      imageChecks++;
      return new Response("RIFF0000WEBPdata", { headers: { "Content-Type": "image/webp" } });
    }
    if (url.origin === origin) return render(url.pathname);
    const isControl = init.headers.Authorization === `Bearer ${env.CONTROL_TOKEN}`;
    const uid = isControl ? control : site;
    const base = isControl ? targets.CONTROL_URL : origin;
    if (url.pathname === "/token")
      return Response.json({ scope: isControl ? "create delete" : "create update delete" });
    if (url.searchParams.get("q") === "config") {
      const destination = [{ uid, url: base }];
      if (fault === "wrong Site" && isControl) destination[0].uid = site;
      if (fault === "extra Site") destination.push({ uid: control, url: targets.CONTROL_URL });
      return Response.json({ destination });
    }
    if (url.searchParams.get("q") === "source") {
      const properties = posts.get(url.searchParams.get("url"));
      if (!properties) return missing();
      if (fault === "unrelated" && isControl)
        return Response.json({ properties: { ...properties, content: ["owner post"] } });
      return Response.json({ properties });
    }
    const body = JSON.parse(init.body);
    if (body["mp-destination"] !== uid) throw new Error("wrong writer");
    if (!body.action) {
      const p = body.properties;
      const location = `${base}/${p.photo ? "photos" : "articles"}/${p["mp-slug"][0]}/`;
      posts.set(location, { ...p, url: [location] });
      if (p.photo) {
        published = posts.get(location);
        builds++;
        if (fault === "lost response") throw new Error(`${env.WRITER_TOKEN} ${cms}`);
      }
      return new Response(null, { status: 201, headers: { location } });
    }
    const p = posts.get(body.url);
    if (!p) return missing();
    if (body.action === "update") {
      if (fault === "edit") return new Response(`${cms} ${env.WRITER_TOKEN}`, { status: 503 });
      Object.assign(p, body.replace);
      builds++;
      return Response.json({ url: body.url });
    }
    if (body.action !== "delete") throw new Error("unexpected action");
    if (fault === "cleanup" && isControl) return new Response(null, { status: 500 });
    deleted.push(body.url);
    posts.delete(body.url);
    if (p.photo) {
      if (fault !== "stale deletion") published = undefined;
      builds++;
    }
    return Response.json({ deleted: true });
  }
  return {
    posts,
    deleted,
    logs,
    requests,
    counts: () => ({ builds, imageChecks }),
    run: (config = env) =>
      runPublishingTest(config, {
        request,
        log: (message) => logs.push(message),
        now: () => clock,
        pause: async (ms) => {
          clock += ms;
        },
      }),
  };
}

test("only a manual main run can access the staging writers", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/publishing-e2e.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /on:\s+workflow_dispatch:\s+permissions:/);
  assert.match(workflow, /github.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment: staging/);
  assert.doesNotMatch(workflow, /inputs\.|secrets\.(?:CLOUDFLARE|D1)|pull_request|production/);
});

test("invalid staging hosts, destinations, media and credentials fail before any request", async () => {
  const t = fixture();
  for (const key of Object.keys(targets)) {
    await assert.rejects(t.run(settings({ [key]: "" })), /validate staging settings/);
  }
  for (const invalid of [
    { SERVER_BASE_URL: "https://cms.example" },
    { MPCMS_SITE: "https://cms.example/destinations/aaaaaaaaaaaaaaaaaaaaaaaa" },
    { CONTROL_SITE: site },
    { MPCMS_PUBLIC_URL: `${origin}/../` },
    { CONTROL_URL: origin },
    { PHOTO_URL: photo.replace("media-files", "originals") },
  ]) {
    await assert.rejects(t.run(settings(invalid)), /validate staging settings/);
  }
  for (const invalid of [
    { CMS_ENVIRONMENT: "production" },
    { WRITER_TOKEN: "" },
    { CONTROL_TOKEN: env.WRITER_TOKEN },
  ]) {
    await assert.rejects(t.run({ ...env, ...invalid }), /validate staging settings/);
  }
  assert.equal(t.requests.length, 0);
});

test("check both single-Site grants and origins before writes or public probes", async () => {
  for (const fault of ["wrong Site", "extra Site", undefined]) {
    const t = fixture(fault);
    const config = fault ? env : settings({ MPCMS_PUBLIC_URL: "https://production.example" });
    await assert.rejects(t.run(config), /writer or Site mismatch/);
    assert.ok(
      t.requests.every(({ input, init }) => input.startsWith(`${cms}/`) && init.method === "GET"),
    );
  }
});

test("publishing/ISC-6 and ISC-7: create, edit, remove and isolate a staging photo", async () => {
  const t = fixture();
  await t.run();
  assert.deepEqual(t.counts(), { builds: 3, imageChecks: 3 });
  assert.equal(t.posts.size, 0);
  assert.equal(new Set(t.deleted).size, 5);
  assert.equal(t.deleted.filter((url) => url.startsWith(targets.CONTROL_URL)).length, 1);
  for (const { input, init } of t.requests) {
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    if (input === photo || input.startsWith(origin)) {
      assert.equal(init.headers, undefined);
      assert.equal(init.body, undefined);
    } else assert.ok(input.startsWith(`${cms}/`));
  }
});

for (const [fault, expected] of [
  ["stall", /verify publication and isolation: timed out/],
  ["edit", /edit photo: HTTP 503/],
  ["lost response", /publish photo: request or validation failed/],
  ["leak", /excluded marker exposed/],
  ["hidden page", /excluded permalink exposed/],
  ["wrong photo", /timed out/],
  ["stale deletion", /verify removal and isolation: timed out/],
]) {
  test(`clean up this run after ${fault} without disclosing settings`, async () => {
    const t = fixture(fault);
    await assert.rejects(t.run(), (error) => {
      assert.match(error.message, expected);
      assert.doesNotMatch([...t.logs, error.message].join("\n"), /synthetic-|\.example|\.invalid/);
      return true;
    });
    assert.equal(t.posts.size, 0);
    assert.equal(t.deleted.length, 5);
    assert.ok(t.requests.length < 400);
  });
}

test("cleanup reports an unverified or undeletable post and still removes the others", async () => {
  for (const fault of ["unrelated", "cleanup"]) {
    const t = fixture(fault);
    await assert.rejects(t.run(), /cleanup incomplete: test-control-/);
    assert.equal(t.posts.size, 1);
    assert.ok(t.deleted.every((url) => url.startsWith(origin)));
    assert.equal(t.deleted.length, fault === "unrelated" ? 2 : 4);
  }
});
