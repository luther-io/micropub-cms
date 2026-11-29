import { randomHex } from "../crypto";
import type { PostRepository } from "./post-repo";
import type { PhotoItem, PostType } from "./types";

export const TYPE_PATH_PREFIXES: Record<PostType, string> = {
  article: "/articles",
  note: "/notes",
  photo: "/photos",
  bookmark: "/bookmarks",
  reply: "/replies",
};

export function buildCanonicalUrl(siteUrl: string, type: PostType, slug: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  const prefix = TYPE_PATH_PREFIXES[type];
  return `${base}${prefix}/${slug}/`;
}

export function slugifyText(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function stripTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function deriveBaseSlug(input: {
  mpSlug?: string | null;
  title?: string | null;
  content: string;
  photos: PhotoItem[];
  bookmarkOf?: string | null;
  inReplyTo?: string | null;
}): string {
  if (input.mpSlug) {
    const explicit = slugifyText(input.mpSlug);
    if (explicit) return explicit;
  }

  if (input.title) {
    const fromTitle = slugifyText(input.title).slice(0, 80).replace(/-+$/g, "");
    if (fromTitle) return fromTitle;
  }

  const plain = stripTags(input.content);
  if (plain) {
    const words = plain.split(/\s+/).slice(0, 7).join(" ");
    const fromContent = slugifyText(words).slice(0, 64).replace(/-+$/g, "");
    if (fromContent) return fromContent;
  }

  const firstAlt = input.photos.find((p) => p.alt?.trim())?.alt;
  if (firstAlt) {
    const fromAlt = slugifyText(firstAlt.split(/\s+/).slice(0, 7).join(" "))
      .slice(0, 64)
      .replace(/-+$/g, "");
    if (fromAlt) return fromAlt;
  }

  const targetUrl = input.bookmarkOf ?? input.inReplyTo;
  if (targetUrl) {
    try {
      const parsed = new URL(targetUrl);
      const lastSeg = parsed.pathname.split("/").filter(Boolean).pop() ?? parsed.hostname;
      const fromUrl = slugifyText(lastSeg).slice(0, 64).replace(/-+$/g, "");
      if (fromUrl) return fromUrl;
    } catch {
      // Ignore malformed URL fallback; random ID below handles it.
    }
  }

  return randomHex(4);
}

export async function allocateUniqueSlug(
  postRepo: PostRepository,
  siteId: string,
  type: PostType,
  baseSlug: string,
): Promise<string> {
  let candidate = baseSlug;
  let suffix = 2;
  while (await postRepo.findBySlug(siteId, type, candidate)) {
    candidate = `${baseSlug}-${suffix++}`;
  }
  return candidate;
}
