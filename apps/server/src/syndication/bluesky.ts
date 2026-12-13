import { Parser } from "htmlparser2";
import { marked } from "marked";
import { assertSafeDeployWebhookUrl } from "../http-url";
import type { PostRecord } from "../posts/types";

const encoder = new TextEncoder();
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

function shorten(text: string, limit: number, bytes: number) {
  let count = 0;
  let end = 0;
  for (const { segment } of segmenter.segment(text)) {
    bytes -= encoder.encode(segment).length;
    if (++count > limit || bytes < 0) return text.slice(0, end).trimEnd() + "…";
    end += segment.length;
  }
  return text;
}

const blocks = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "div",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "p",
  "pre",
  "section",
  "td",
  "tr",
]);
const hidden = new Set(["script", "style", "template"]);

function plainText(post: PostRecord) {
  const html =
    post.contentFormat === "html" ? post.content : marked.parse(post.content, { async: false });
  const parts: string[] = [];
  let depth = 0;
  new Parser({
    onopentag(name) {
      if (hidden.has(name)) depth++;
      if (!depth && blocks.has(name)) parts.push(" ");
    },
    onclosetag(name) {
      if (hidden.has(name)) depth--;
      if (!depth && blocks.has(name)) parts.push(" ");
    },
    ontext(text) {
      if (!depth) parts.push(text);
    },
  }).end(html);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export function blueskyText(post: PostRecord) {
  const content = plainText(post) || post.summary?.trim() || "";
  const title = post.type === "article" ? post.title?.trim() : "";
  // Leave room for an excerpt even when the title alone exceeds both budgets.
  const body = title && content ? `${shorten(title, 99, 996)}\n\n${content}` : title || content;
  const target =
    post.type === "bookmark" ? post.bookmarkOf : post.type === "reply" ? post.inReplyTo : null;
  const links = target ? [target, post.canonicalUrl] : [post.canonicalUrl];
  const labels = links.map((url, i) =>
    url.length > 120 ? (i === 0 && target ? "Original" : "Permalink") : url,
  );
  const suffix = labels.join("\n");
  // Reserve a newline and ellipsis, and respect the separate 3,000 byte record limit.
  const prefix = shorten(body, 298 - suffix.length, 2996 - encoder.encode(suffix).length);
  let text = prefix;
  const facets = links.map((uri, i) => {
    if (text) text += "\n";
    const byteStart = encoder.encode(text).length;
    text += labels[i];
    return {
      index: { byteStart, byteEnd: encoder.encode(text).length },
      features: [{ $type: "app.bsky.richtext.facet#link", uri }],
    };
  });
  return { text, facets };
}

export class DeliveryError extends Error {}

async function fetchPhoto(url: string) {
  const signal = AbortSignal.timeout(15000);
  let next = new URL(url);
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(assertSafeDeployWebhookUrl(next.href), {
      redirect: "manual",
      signal,
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location) break;
    next = new URL(location, next);
  }
  throw new DeliveryError("Could not follow photo redirects.");
}

async function imageBytes(url: string, images: ImagesBinding) {
  const response = await fetchPhoto(url).catch(() => {
    throw new DeliveryError("Could not fetch the photo. Check its public HTTPS URL and redirects.");
  });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("image/"))
    throw new DeliveryError("Could not load a public photo.");
  // Convert public display variants to metadata-free JPEGs within the Bluesky blob limit.
  let bytes: ArrayBuffer;
  try {
    const result = await images
      .input(response.body)
      .transform({ width: 1200, height: 1200, fit: "scale-down" })
      .output({ format: "image/jpeg", quality: 80 });
    bytes = await result.response().arrayBuffer();
  } catch {
    throw new DeliveryError(
      "Could not convert the photo to JPEG. Check the image format and file.",
    );
  }
  if (!bytes.byteLength || bytes.byteLength > 1_000_000)
    throw new DeliveryError("Photo could not fit the Bluesky image size limit.");
  return bytes;
}

// A stable AT Protocol TID keeps a manual retry from duplicating an accepted write.
function recordKey(post: PostRecord) {
  let value =
    BigInt(Date.parse(post.createdAt)) * 1024000n +
    BigInt(parseInt(post.id.slice(0, 8), 16) % 1024000);
  let key = "";
  for (let i = 0; i < 13; i++) {
    key = "234567abcdefghijklmnopqrstuvwxyz"[Number(value & 31n)] + key;
    value >>= 5n;
  }
  return key;
}

const collection = "app.bsky.feed.post";
type Session = { did: string; accessJwt: string };

// A lost createRecord response is ambiguous. Only RecordNotFound permits a new write.
export async function confirmedPost(
  post: PostRecord,
  session: Session,
  previousDid: string | null,
) {
  const repo = previousDid ?? session.did;
  const rkey = recordKey(post);
  const query = new URLSearchParams({ repo, collection, rkey });
  const response = await fetch(`https://bsky.social/xrpc/com.atproto.repo.getRecord?${query}`, {
    headers: { Authorization: `Bearer ${session.accessJwt}` },
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  const record = await response.json<{
    error?: string;
    uri?: string;
    value?: { $type: string; facets?: { features: { uri?: string; $type: string }[] }[] };
  }>();
  if (!response.ok) {
    if ((response.status === 400 || response.status === 404) && record.error === "RecordNotFound")
      return null;
    throw new DeliveryError("Could not check the previous Bluesky post. Try again later.");
  }
  if (
    record.uri !== `at://${repo}/${collection}/${rkey}` ||
    record.value?.$type !== collection ||
    !record.value.facets?.some((f) =>
      f.features.some(
        (feature) =>
          feature.$type === "app.bsky.richtext.facet#link" && feature.uri === post.canonicalUrl,
      ),
    )
  ) {
    throw new DeliveryError("The existing Bluesky record does not match this post.");
  }
  return `https://bsky.app/profile/${repo}/post/${rkey}`;
}

export async function publish(
  post: PostRecord,
  session: Session,
  images: ImagesBinding,
  beforeWrite: () => Promise<void>,
) {
  async function send(method: string, body: string | ArrayBuffer, type: string) {
    const response = await fetch(`https://bsky.social/xrpc/com.atproto.repo.${method}`, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(20000),
      redirect: "manual",
      headers: { Authorization: `Bearer ${session.accessJwt}`, "Content-Type": type },
    });
    if (!response.ok)
      throw new DeliveryError(
        `Bluesky rejected the ${method === "uploadBlob" ? "photo" : "post"} (HTTP ${response.status}).`,
      );
    return response;
  }
  const uploads = [];
  if (post.type === "photo") {
    for (const photo of post.photos.slice(0, 4)) {
      const bytes = await imageBytes(photo.value, images);
      const response = await send("uploadBlob", bytes, "image/jpeg");
      const { blob } = await response.json<{ blob: unknown }>();
      if (!blob) throw new DeliveryError("Bluesky did not return an image.");
      uploads.push({ image: blob, alt: photo.alt ?? "" });
    }
    if (!uploads.length) throw new DeliveryError("No photos were available.");
  }
  const record = {
    $type: collection,
    ...blueskyText(post),
    createdAt: new Date().toISOString(),
    ...(uploads.length ? { embed: { $type: "app.bsky.embed.images", images: uploads } } : {}),
  };
  const rkey = recordKey(post);
  const body = JSON.stringify({ repo: session.did, collection, rkey, record });
  await beforeWrite();
  const response = await send("createRecord", body, "application/json");
  const { uri } = await response.json<{ uri: string }>();
  const prefix = `at://${session.did}/${collection}/`;
  if (uri !== prefix + rkey) throw new DeliveryError("Bluesky did not confirm the post URL.");
  return `https://bsky.app/profile/${session.did}/post/${uri.slice(prefix.length)}`;
}
