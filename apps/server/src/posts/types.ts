export const POST_TYPES = ["article", "note", "photo", "bookmark", "reply"] as const;
export type PostType = (typeof POST_TYPES)[number];

export type PostStatus = "published" | "draft";
export type ContentFormat = "markdown" | "html";

export interface PhotoItem {
  value: string;
  alt?: string;
}

export interface PostRecord {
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
  bookmarkOf: string | null;
  inReplyTo: string | null;
  tags: string[];
  publishedAt: string;
  updatedAt: string;
  deletedAt: string | null;
  createdAt: string;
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
  bookmarkOf?: string | null;
  inReplyTo?: string | null;
  tags?: string[];
  publishedAt?: string;
  updatedAt: string;
}
