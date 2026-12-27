import type { Bindings } from "../env";
import { assertSafeDeployWebhookUrl } from "../http-url";
import { buildMediaUrl, isMediaKey } from "../media/media-service";
import { R2MediaStore } from "../media/media-store";
import type { PostRecord } from "../posts/types";
import { D1SiteRepository } from "../sites/site-repo";
import { DeliveryError, socialContent } from "./content";

const segments = new Intl.Segmenter("en", { granularity: "grapheme" });
const utf8 = new TextEncoder();

// Meta counts emoji (including flags and joined sequences) by UTF-8 size.
function textCost(segment: string) {
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20e3]/u.test(segment)
    ? utf8.encode(segment).length
    : segment.length;
}

export function limitText(text: string, limit: number, countEmojiBytes: boolean) {
  let end = 0;
  let beforeEllipsis = 0;
  for (const { segment } of segments.segment(text)) {
    limit -= countEmojiBytes ? textCost(segment) : segment.length;
    if (limit < 0) return text.slice(0, beforeEllipsis).trimEnd() + "…";
    end += segment.length;
    if (limit >= 1) beforeEllipsis = end;
  }
  return text;
}

export function threadsText(post: PostRecord) {
  const { body, links } = socialContent(post);
  const suffix = links.join("\n");
  let available = 500;
  for (const { segment } of segments.segment(suffix)) {
    available -= textCost(segment);
    if (available < 0) throw new DeliveryError("The links exceed the Threads character limit.");
  }
  if (!body || available < 2) return suffix;
  const prefix = limitText(body, available - 1, true);
  // Keep the permalink and any bookmark/reply target even in a link-heavy note.
  const urls = new Set(links);
  for (const match of prefix.matchAll(
    /(?:https?:\/\/[^\s<>]+|\b(?:[\w-]+\.)+[a-z]{2,}\b[^\s<>]*)/gi,
  )) {
    urls.add(match[0]);
    if (urls.size > 5) return `${prefix.slice(0, match.index).trimEnd()}…\n${suffix}`;
  }
  return `${prefix}\n${suffix}`;
}

export async function threadsPhotos(env: Bindings, post: PostRecord) {
  const site = await new D1SiteRepository(env.DB).findById(post.siteId);
  if (!site) throw new DeliveryError("Site no longer exists.");
  const bases = [site, { mediaBaseUrl: null }].map(
    (origin) => new URL(buildMediaUrl(origin, env.MEDIA_BASE_URL, "")).href,
  );
  const store = new R2MediaStore(env.MEDIA);
  const photos = [];
  for (const photo of post.photos.slice(0, 4)) {
    let url: URL;
    try {
      url = assertSafeDeployWebhookUrl(photo.value);
    } catch {
      throw new DeliveryError("Threads requires public HTTPS photo URLs.");
    }
    const path = url.origin + url.pathname;
    const base = bases.find((prefix) => path.startsWith(prefix + site.id + "/"));
    const key = base ? path.slice(base.length) : "";
    // Read only this Site's public display variants. Originals stay private.
    if (base && isMediaKey(key) && key.endsWith(".webp")) {
      const jpegKey = key.replace(/\.webp$/, "-threads.jpg");
      if (!(await env.MEDIA.head(jpegKey))) {
        const source = await store.get(key);
        if (!source) throw new DeliveryError("Could not find the public photo for Threads.");
        const result = await env.IMAGES.input(source.body)
          .transform({ width: 1600, height: 1600, fit: "scale-down" })
          .output({ format: "image/jpeg", quality: 85, anim: false });
        const bytes = new Uint8Array(await result.response().arrayBuffer());
        if (!bytes.length || bytes.length > 8_000_000)
          throw new DeliveryError("Could not fit the photo within the Threads image size limit.");
        await store.put(jpegKey, bytes, "image/jpeg");
      }
      url = new URL(base + jpegKey);
    }
    photos.push({
      image_url: url.href,
      alt_text: limitText(photo.alt ?? "", 1000, false),
      media_type: "IMAGE",
    });
  }
  return photos;
}
