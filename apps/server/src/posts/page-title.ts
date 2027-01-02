import type { WorkflowStep } from "cloudflare:workers";
import { HttpDeployHookNotifier, type DeployHookNotifier } from "../deploy/deploy-hook";
import type { Bindings } from "../env";
import { parsePublicHttpUrl } from "../http-url";
import { hasUnfinishedVideo } from "../media/video";
import { D1SiteRepository } from "../sites/site-repo";
import { D1PostRepository } from "./post-repo";
import { isOnSite, nextMonotonicTimestamp, type PostRecord } from "./types";

export interface TitleJob {
  titlePostId: string;
}

const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_TITLE_LENGTH = 300;
const MAX_REDIRECTS = 5;

/** Look up the page title of a new bookmark that was saved without one. */
export async function scheduleTitle(env: Bindings, post: PostRecord) {
  if (post.type !== "bookmark" || post.title || !post.bookmarkOf) return;
  try {
    await env.BLUESKY.create({ id: `title-${post.id}`, params: { titlePostId: post.id } });
  } catch (error) {
    // The bookmark is already saved, so the client must not send it again.
    console.error("Could not schedule the page title", {
      postId: post.id,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

export async function runTitleJob(env: Bindings, job: TitleJob, step: WorkflowStep) {
  const title = await step.do(
    "read page title",
    { retries: { limit: 3, delay: "30 seconds", backoff: "exponential" }, timeout: "1 minute" },
    async () => {
      const post = await new D1PostRepository(env.DB).findById(job.titlePostId);
      if (!post?.bookmarkOf || post.title || post.deletedAt) return null;
      return fetchPageTitle(post.bookmarkOf);
    },
  );
  if (!title) return;
  await step.do("save page title", () => saveTitle(env, job.titlePostId, title));
}

/** Save a title unless the owner added one first, and rebuild the site if it shows the post. */
export async function saveTitle(
  env: Bindings,
  postId: string,
  title: string,
  notifier: DeployHookNotifier = new HttpDeployHookNotifier(),
) {
  const posts = new D1PostRepository(env.DB);
  const before = await posts.findById(postId);
  if (!before || before.deletedAt) return;
  if (!before.title) {
    const patch = { title, updatedAt: nextMonotonicTimestamp(before.updatedAt) };
    // The step runs again if the post changed since it was read.
    if (!(await posts.update(postId, before.siteId, patch, before.updatedAt)))
      throw new Error("Post changed while saving its title");
  } else if (before.title !== title) return;

  if (!isOnSite(before) || (await hasUnfinishedVideo(env.DB, postId))) return;
  const site = await new D1SiteRepository(env.DB).findById(before.siteId);
  if (!site?.deployWebhookUrl) return;
  await notifier.notify({
    siteId: site.id,
    siteUrl: site.siteUrl,
    deployWebhookUrl: site.deployWebhookUrl,
    event: "post.updated",
    postUrl: before.canonicalUrl,
  });
}

/** Read a public page's title. Throws if trying again later may help. */
export async function fetchPageTitle(pageUrl: string): Promise<string | null> {
  const signal = AbortSignal.timeout(15_000);
  let url = parsePublicHttpUrl(pageUrl);
  for (let i = 0; url && i <= MAX_REDIRECTS; i++) {
    const response = await fetch(url, {
      redirect: "manual",
      signal,
      headers: { "User-Agent": "Micropub-CMS/1.0", Accept: "text/html" },
    });
    const type = response.headers.get("content-type") ?? "";
    if (response.ok && /^(?:text\/html|application\/xhtml\+xml)\b/i.test(type))
      return readTitle(await readStart(response), type);
    await response.body?.cancel();
    if (response.status === 429 || response.status >= 500)
      throw new Error(`The page returned HTTP ${response.status}`);
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return null;
    url = URL.canParse(location, url) ? parsePublicHttpUrl(new URL(location, url).href) : null;
  }
  return null;
}

/** Read the start of a page. Titles are near the top, and a page can be any size. */
async function readStart(response: Response): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      const part = chunk.subarray(0, MAX_PAGE_BYTES - size);
      chunks.push(part);
      size += part.length;
      if (size >= MAX_PAGE_BYTES) break;
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function decodePage(bytes: Uint8Array, contentType: string): string {
  const charset = /charset\s*=\s*["']?([\w-]+)/i;
  const start = new TextDecoder().decode(bytes.subarray(0, 1024));
  const label = (charset.exec(contentType) ?? charset.exec(start))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

async function readTitle(bytes: Uint8Array, contentType: string): Promise<string | null> {
  let shared = "";
  let title = "";
  let titles = 0;
  await new HTMLRewriter()
    // The sharing title usually leaves out the site's name.
    .on('meta[property="og:title"]', {
      element(element) {
        shared ||= cleanTitle(element.getAttribute("content") ?? "");
      },
    })
    .on("title", {
      element() {
        titles++;
      },
      text(chunk) {
        // Later titles belong to inline SVGs.
        if (titles === 1) title += chunk.text;
      },
    })
    .transform(new Response(decodePage(bytes, contentType)))
    .arrayBuffer();
  return shared || cleanTitle(title) || null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  middot: "·",
  bull: "•",
  laquo: "«",
  raquo: "»",
};

export function decodeText(raw: string): string {
  return raw
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, decimal, hex, name) => {
      if (name) return ENTITIES[name] ?? match;
      const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
}

function cleanTitle(raw: string): string {
  const text = decodeText(raw);
  const characters = [...text];
  return characters.length > MAX_TITLE_LENGTH
    ? `${characters.slice(0, MAX_TITLE_LENGTH - 1).join("")}…`
    : text;
}
