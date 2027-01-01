import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

// Only the protected staging environment supplies targets. No dispatch inputs or CLI overrides.
function settings(env) {
  const pins = JSON.parse(env.PUBLISHING_TARGETS);
  const cms = pins.SERVER_BASE_URL;
  const target = { uid: pins.MPCMS_SITE, origin: pins.MPCMS_PUBLIC_URL, token: env.WRITER_TOKEN };
  const control = { uid: pins.CONTROL_SITE, origin: pins.CONTROL_URL, token: env.CONTROL_TOKEN };
  const photo = pins.PHOTO_URL;
  const origin = (value) => {
    const url = URL.parse(value);
    return (
      url?.protocol === "https:" && url.origin === value && /^[a-z0-9.-]+\.[a-z]+$/.test(url.host)
    );
  };
  const validSite = ({ uid, origin: base, token }) =>
    origin(base) &&
    uid?.startsWith(`${cms}/destinations/`) &&
    /^[a-f0-9]{24}$/.test(uid.slice(`${cms}/destinations/`.length)) &&
    token?.trim();
  if (
    env.CMS_ENVIRONMENT !== "staging" ||
    !origin(cms) ||
    !/^https:\/\/staging[.-]/.test(cms) ||
    !validSite(target) ||
    !validSite(control) ||
    target.uid === control.uid ||
    target.token === control.token ||
    new Set([cms, target.origin, control.origin]).size !== 3 ||
    !control.origin.endsWith(".invalid")
  )
    throw new Error("Invalid staging configuration");
  const media = `${cms}/media-files/${target.uid.split("/").at(-1)}/`;
  if (
    !photo?.startsWith(media) ||
    !/^\d{4}\/\d{2}\/[a-f0-9]{12}-[a-z0-9-]+-w960\.webp$/.test(photo.slice(media.length))
  ) {
    throw new Error("Invalid staging display photo");
  }
  return { cms, target, control, photo };
}

export async function runPublishingTest(
  env,
  { request = fetch, now = Date.now, pause = sleep, log = console.log } = {},
) {
  const id = randomUUID();
  const pending = new Set();
  let step = "validate staging settings";
  let reason = "";
  const start = (name) => {
    step = name;
    reason = "";
    log(`Starting: ${name}`);
  };
  function fail(message) {
    reason = message;
    throw new Error(message);
  }

  // Keep the timeout active through body consumption. Never forward credentials on redirects.
  async function read(url, init = {}) {
    const response = await request(url, {
      ...init,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 404 && !response.ok) fail(`HTTP ${response.status}`);
    return response;
  }

  let cms;
  async function api(site, path, body) {
    const response = await read(`${cms}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${site.token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify({ ...body, "mp-destination": site.uid }),
    });
    if (response.status === 404) return null;
    return response;
  }

  async function authorize(site, required) {
    const info = await (await api(site, "/token")).json();
    const scopes = info.scope.split(" ");
    if (!required.every((scope) => scopes.includes(scope))) fail("missing writer scope");
    const { destination } = await (await api(site, "/micropub?q=config")).json();
    if (
      destination.length !== 1 ||
      destination[0].uid !== site.uid ||
      destination[0].url !== site.origin
    )
      fail("writer or Site mismatch");
  }

  async function source(post) {
    const query = new URLSearchParams({
      q: "source",
      url: post.url,
      "mp-destination": post.site.uid,
    });
    const response = await api(post.site, `/micropub?${query}`);
    if (!response) return null;
    const { properties } = await response.json();
    if (
      properties.url[0] !== post.url ||
      properties["mp-slug"][0] !== post.slug ||
      !properties.content[0].includes(post.slug)
    )
      fail("post ownership mismatch");
    return properties;
  }

  async function create(post, extra = {}) {
    const { site, slug, visibility, status } = post;
    // A lost response can still mean the CMS committed the post.
    pending.add(post);
    const response = await api(site, "/micropub", {
      type: ["h-entry"],
      properties: {
        "mp-slug": [slug],
        "post-status": [status],
        visibility: [visibility],
        name: [`Testing an article ${slug}`],
        content: [slug],
        ...extra,
      },
    });
    if (response?.status !== 201 || response.headers.get("location") !== post.url) {
      fail("unexpected post permalink");
    }
    const saved = await source(post);
    if (saved?.visibility[0] !== visibility || saved["post-status"][0] !== status) {
      fail("unexpected visibility or status");
    }
  }

  async function remove(post) {
    if (await source(post)) {
      const response = await api(post.site, "/micropub", { action: "delete", url: post.url });
      if (!response || !(await response.json()).deleted || (await source(post)))
        fail("delete failed");
    }
    pending.delete(post);
  }

  async function checkPhoto(photo) {
    const response = await read(photo);
    const header = new TextDecoder().decode((await response.arrayBuffer()).slice(0, 12));
    if (
      response.status !== 200 ||
      response.headers.get("content-type") !== "image/webp" ||
      !header.startsWith("RIFF") ||
      !header.endsWith("WEBP")
    )
      fail("display photo unavailable");
  }

  let failure;
  try {
    const config = settings(env);
    cms = config.cms;
    const { target, control, photo } = config;
    start("verify both staging writers");
    await authorize(target, ["create", "update", "delete"]);
    await authorize(control, ["create", "delete"]);
    await checkPhoto(photo);
    const item = (kind, site = target, visibility = "public", status = "published") => {
      const slug = `test-${kind}-${id}`;
      const path = `/${kind === "photo" ? "photos" : "articles"}/${slug}/`;
      return { kind, site, slug, visibility, status, path, url: site.origin + path };
    };
    const hidden = [
      item("draft", target, "public", "draft"),
      item("private", target, "private"),
      item("control", control),
      item("unlisted", target, "unlisted"),
    ];
    const post = item("photo");
    const before = `first-${post.slug}`;
    const after = `edited-${post.slug}`;
    const alt = `Test display photo ${id}`;
    const fields = (marker) => ({ name: [`Testing a photo ${marker}`], content: [marker] });

    async function waitForSite(marker) {
      const deadline = now() + 300000;
      const pages = ["/", post.path, "/journal.json", "/archive/", "/feed.xml"];
      while (now() < deadline) {
        const [home, detail, journal, archive, feed] = await Promise.all(
          pages.map(async (path) => {
            const response = await read(target.origin + path);
            return { status: response.status, text: await response.text() };
          }),
        );
        const all = [home, detail, journal, archive, feed].map((page) => page.text).join("\n");
        if (hidden.some(({ slug }) => all.includes(slug))) fail("excluded marker exposed");
        const ready = [home, journal, archive, feed].every(({ status }) => status === 200);
        const rendered = (page) =>
          page.status === 200 &&
          page.text.includes(marker) &&
          page.text
            .match(/<img\b[^>]*>/g)
            ?.some((tag) => tag.includes(`src="${photo}"`) && tag.includes(`alt="${alt}"`));
        const found = marker
          ? rendered(home) &&
            rendered(detail) &&
            home.text.includes(`href="${post.path}"`) &&
            journal.text.includes(post.url) &&
            archive.text.includes(marker) &&
            feed.text.includes(marker) &&
            (marker !== after || !all.includes(before))
          : detail.status === 404 && !all.includes(post.slug);
        if (ready && found) {
          if (marker) await checkPhoto(photo);
          for (const excluded of hidden) {
            const response = await read(target.origin + excluded.path);
            if (response.status !== 404) fail("excluded permalink exposed");
          }
          return;
        }
        await pause(5000);
      }
      fail("timed out waiting for Astro");
    }

    log(`Run: ${id}`);
    for (const excluded of hidden) {
      start(`seed ${excluded.kind} marker`);
      await create(excluded);
    }
    start("publish photo");
    await create(post, { ...fields(before), photo: [{ value: photo, alt }] });
    start("verify publication and isolation");
    await waitForSite(before);
    start("edit photo");
    const updated = await api(target, "/micropub", {
      action: "update",
      url: post.url,
      replace: fields(after),
    });
    if (!updated || (await updated.json()).url !== post.url) fail("unexpected update result");
    start("verify edit and isolation");
    await waitForSite(after);
    start("delete photo");
    await remove(post);
    start("verify removal and isolation");
    await waitForSite(null);
  } catch {
    failure = `${step}: ${reason || "request or validation failed"}`;
  } finally {
    const leftovers = [];
    for (const post of [...pending].reverse()) {
      try {
        await remove(post);
      } catch {
        leftovers.push(post.slug);
      }
    }
    if (leftovers.length) {
      failure = [failure, `cleanup incomplete: ${leftovers.join(", ")}`].filter(Boolean).join("; ");
    }
  }
  if (failure) throw new Error(failure);
  log("Passed: publish, edit, delete, isolation and cleanup.");
}

if (import.meta.main) {
  try {
    await runPublishingTest(process.env);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
