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

function plainText(post: PostRecord) {
  if (post.contentFormat !== "html") return post.content.trim();
  return post.content
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function blueskyText(post: PostRecord) {
  const content = plainText(post) || post.summary?.trim() || "";
  const body =
    post.type === "article" ? [post.title, content].filter(Boolean).join("\n\n") : content;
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

async function imageBytes(url: string, images: ImagesBinding) {
  const response = await fetch(assertSafeDeployWebhookUrl(url), {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("image/"))
    throw new DeliveryError("Could not load a public photo.");
  // Convert public display variants to metadata-free JPEGs within the Bluesky blob limit.
  const result = await images
    .input(response.body)
    .transform({ width: 1200, height: 1200, fit: "scale-down" })
    .output({ format: "image/jpeg", quality: 80 });
  const bytes = await result.response().arrayBuffer();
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

export async function publish(
  post: PostRecord,
  session: { did: string; accessJwt: string },
  images: ImagesBinding,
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
  const collection = "app.bsky.feed.post";
  const record = {
    $type: collection,
    ...blueskyText(post),
    createdAt: new Date().toISOString(),
    ...(uploads.length ? { embed: { $type: "app.bsky.embed.images", images: uploads } } : {}),
  };
  const response = await send(
    "createRecord",
    JSON.stringify({ repo: session.did, collection, rkey: recordKey(post), record }),
    "application/json",
  );
  const { uri } = await response.json<{ uri: string }>();
  const prefix = `at://${session.did}/${collection}/`;
  if (!uri?.startsWith(prefix) || !/^[a-zA-Z0-9_-]+$/.test(uri.slice(prefix.length)))
    throw new DeliveryError("Bluesky did not confirm the post URL.");
  return `https://bsky.app/profile/${session.did}/post/${uri.slice(prefix.length)}`;
}
