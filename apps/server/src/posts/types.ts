export const POST_TYPES = ["article", "note", "photo", "bookmark", "reply", "video"] as const;
export type PostType = (typeof POST_TYPES)[number];

export interface PostTypeDefinition {
  readonly type: PostType;
  readonly name: string;
  readonly pathPrefix: string;
}

export const POST_TYPE_DEFINITIONS: readonly PostTypeDefinition[] = [
  { type: "article", name: "Article", pathPrefix: "/articles" },
  { type: "note", name: "Note", pathPrefix: "/notes" },
  { type: "photo", name: "Photo", pathPrefix: "/photos" },
  { type: "bookmark", name: "Bookmark", pathPrefix: "/bookmarks" },
  { type: "reply", name: "Reply", pathPrefix: "/replies" },
  { type: "video", name: "Video", pathPrefix: "/videos" },
] as const;

export const POST_TYPE_PATH_PREFIXES = Object.fromEntries(
  POST_TYPE_DEFINITIONS.map((def) => [def.type, def.pathPrefix]),
) as Record<PostType, string>;

/** Return an ISO timestamp guaranteed to sort strictly after `previousIso`. */
export function nextMonotonicTimestamp(previousIso: string, nowMs = Date.now()): string {
  const prevMs = Date.parse(previousIso);
  const nextMs = Number.isFinite(prevMs) ? Math.max(nowMs, prevMs + 1) : nowMs;
  return new Date(nextMs).toISOString();
}

export type PostStatus = "published" | "draft";
export type ContentFormat = "markdown" | "html";

export interface PhotoItem {
  value: string;
  alt?: string;
}

/** A video URL, with the same optional alt text as a photo. */
export type VideoItem = PhotoItem;

export interface PostRecord {
  syndication?: string[];
  id: string;
  siteId: string;
  type: PostType;
  slug: string;
  canonicalUrl: string;
  status: PostStatus;
  title: string | null;
  summary: string | null;
  content: string;
  contentFormat: ContentFormat;
  photos: PhotoItem[];
  videos: VideoItem[];
  bookmarkOf: string | null;
  inReplyTo: string | null;
  tags: string[];
  publishedAt: string;
  updatedAt: string;
  deletedAt: string | null;
  createdAt: string;
}

/** The property a Post of this type can't be published without, if the Post lacks it. */
export function missingProperty(
  post: Pick<PostRecord, "type" | "photos" | "videos" | "bookmarkOf" | "inReplyTo">,
): string | null {
  if (post.type === "photo" && post.photos.length === 0) return "photo";
  if (post.type === "video" && post.videos.length === 0) return "video";
  if (post.type === "bookmark" && !post.bookmarkOf) return "bookmark-of";
  if (post.type === "reply" && !post.inReplyTo) return "in-reply-to";
  return null;
}

export interface CreatePostInput {
  siteId: string;
  type: PostType;
  slug: string;
  canonicalUrl: string;
  status: PostStatus;
  title?: string | null;
  summary?: string | null;
  content: string;
  contentFormat: ContentFormat;
  photos: PhotoItem[];
  videos?: VideoItem[];
  bookmarkOf?: string | null;
  inReplyTo?: string | null;
  tags: string[];
  publishedAt: string;
}

export interface UpdatePostInput {
  status?: PostStatus;
  title?: string | null;
  summary?: string | null;
  content?: string;
  contentFormat?: ContentFormat;
  photos?: PhotoItem[];
  videos?: VideoItem[];
  bookmarkOf?: string | null;
  inReplyTo?: string | null;
  tags?: string[];
  publishedAt?: string;
  updatedAt: string;
}
