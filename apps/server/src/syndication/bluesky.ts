import { assertSafeDeployWebhookUrl } from "../http-url";
import type { PostRecord } from "../posts/types";
import { uploadVideo, type VideoSession } from "./bluesky-video";
import { DeliveryError, shorten, socialContent } from "./content";
import type { SharedVideo } from "./video";

const encoder = new TextEncoder();

export function blueskyText(post: PostRecord) {
  const { body, links, target } = socialContent(post);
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

// A lost createRecord response is ambiguous. Only RecordNotFound permits a new write.
export async function confirmedPost(
  post: PostRecord,
  session: VideoSession,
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
  session: VideoSession,
  images: ImagesBinding,
  video: { file: SharedVideo; media: R2Bucket; keepSending: () => Promise<void> } | null,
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
    if (!response.ok) {
      const { error } = await response.json<{ error?: string }>().catch(() => ({ error: "" }));
      // Bluesky deletes uploads that no post uses, but can still offer them for a repeated upload.
      if (error === "BlobNotFound")
        throw new DeliveryError(
          "Bluesky deleted its copy of the media before the post was created. Trim or re-export the file, upload it, and update the post before retrying.",
        );
      throw new DeliveryError(
        `Bluesky rejected the ${method === "uploadBlob" ? "photo" : "post"} (HTTP ${response.status}).`,
      );
    }
    return response;
  }
  let embed: object | undefined;
  if (video) {
    const { file, media, keepSending } = video;
    embed = {
      $type: "app.bsky.embed.video",
      video: await uploadVideo(session, file, media, keepSending),
      aspectRatio: { width: file.width, height: file.height },
      ...(file.alt ? { alt: file.alt } : {}),
    };
  }
  if (post.type === "photo") {
    const uploads = [];
    for (const photo of post.photos.slice(0, 4)) {
      const bytes = await imageBytes(photo.value, images);
      const response = await send("uploadBlob", bytes, "image/jpeg");
      const { blob } = await response.json<{ blob: unknown }>();
      if (!blob) throw new DeliveryError("Bluesky did not return an image.");
      uploads.push({ image: blob, alt: photo.alt ?? "" });
    }
    if (!uploads.length) throw new DeliveryError("No photos were available.");
    embed = { $type: "app.bsky.embed.images", images: uploads };
  }
  const record = {
    $type: collection,
    ...blueskyText(post),
    createdAt: new Date().toISOString(),
    ...(embed ? { embed } : {}),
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
