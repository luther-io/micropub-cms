import { randomHex } from "../crypto";
import type {
  ContentFormat,
  CreatePostInput,
  PhotoItem,
  PostRecord,
  PostStatus,
  PostType,
  UpdatePostInput,
  VideoItem,
} from "./types";

export interface ListPostsOptions {
  limit: number;
  offset: number;
  includeDrafts: boolean;
  statusOnly?: PostStatus;
  /** Include soft-deleted posts (admin viewer only; never for Micropub queries). */
  includeDeleted?: boolean;
  /** Leave out posts whose uploaded video isn't converted yet. */
  onlyPlayable?: boolean;
}

export interface PostRepository {
  create(input: CreatePostInput): Promise<PostRecord>;
  /** Look up a post by id, including soft-deleted posts; callers must check Site ownership. */
  findById(id: string): Promise<PostRecord | null>;
  findBySlug(siteId: string, type: PostType, slug: string): Promise<PostRecord | null>;
  findByUrl(
    siteId: string,
    canonicalUrl: string,
    includeDeleted?: boolean,
  ): Promise<PostRecord | null>;
  list(siteId: string, options: ListPostsOptions): Promise<{ items: PostRecord[]; total: number }>;
  listDistinctTags(siteId: string, includeDrafts?: boolean): Promise<string[]>;
  update(
    id: string,
    siteId: string,
    patch: UpdatePostInput,
    expectedUpdatedAt?: string,
  ): Promise<PostRecord | null>;
  softDelete(id: string, siteId: string, deletedAt: string): Promise<boolean>;
  undelete(id: string, siteId: string, updatedAt: string): Promise<boolean>;
}

interface PostRow {
  syndication: string | null;
  id: string;
  site_id: string;
  type: string;
  slug: string;
  canonical_url: string;
  status: string;
  title: string | null;
  summary: string | null;
  content: string;
  content_format: string;
  photos_json: string;
  videos_json: string;
  bookmark_of: string | null;
  in_reply_to: string | null;
  tags_json: string;
  published_at: string;
  updated_at: string;
  deleted_at: string | null;
  created_at: string;
}

function safeJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapPostRow(row: PostRow): PostRecord {
  return {
    ...(row.syndication && row.syndication !== "[]"
      ? { syndication: JSON.parse(row.syndication) as string[] }
      : {}),
    id: row.id,
    siteId: row.site_id,
    type: row.type as PostType,
    slug: row.slug,
    canonicalUrl: row.canonical_url,
    status: row.status as PostStatus,
    title: row.title,
    summary: row.summary,
    content: row.content,
    contentFormat: row.content_format as ContentFormat,
    photos: safeJsonArray<PhotoItem>(row.photos_json),
    videos: safeJsonArray<VideoItem>(row.videos_json),
    bookmarkOf: row.bookmark_of,
    inReplyTo: row.in_reply_to,
    tags: safeJsonArray<string>(row.tags_json),
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
  };
}

const POST_COLS = `(SELECT json_group_array(DISTINCT url) FROM destination_deliveries
  WHERE post_id = posts.id AND status = 'published' AND url IS NOT NULL) AS syndication,
  id, site_id, type, slug, canonical_url, status, title, summary, content, content_format,
  photos_json, videos_json, bookmark_of, in_reply_to, tags_json, published_at, updated_at, deleted_at, created_at`;

export class D1PostRepository implements PostRepository {
  constructor(private readonly db: D1Database) {}

  async create(input: CreatePostInput): Promise<PostRecord> {
    const id = randomHex(12);
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO posts (
          id, site_id, type, slug, canonical_url, status, title, summary, content, content_format,
          photos_json, videos_json, bookmark_of, in_reply_to, tags_json, published_at, updated_at, deleted_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        id,
        input.siteId,
        input.type,
        input.slug,
        input.canonicalUrl,
        input.status,
        input.title ?? null,
        input.summary ?? null,
        input.content,
        input.contentFormat,
        JSON.stringify(input.photos),
        JSON.stringify(input.videos ?? []),
        input.bookmarkOf ?? null,
        input.inReplyTo ?? null,
        JSON.stringify(input.tags),
        input.publishedAt,
        now,
        now,
      )
      .run();

    return {
      id,
      siteId: input.siteId,
      type: input.type,
      slug: input.slug,
      canonicalUrl: input.canonicalUrl,
      status: input.status,
      title: input.title ?? null,
      summary: input.summary ?? null,
      content: input.content,
      contentFormat: input.contentFormat,
      photos: input.photos,
      videos: input.videos ?? [],
      bookmarkOf: input.bookmarkOf ?? null,
      inReplyTo: input.inReplyTo ?? null,
      tags: input.tags,
      publishedAt: input.publishedAt,
      updatedAt: now,
      deletedAt: null,
      createdAt: now,
    };
  }

  async findById(id: string): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${POST_COLS} FROM posts WHERE id = ?`)
      .bind(id)
      .first<PostRow>();
    return row ? mapPostRow(row) : null;
  }

  async findBySlug(siteId: string, type: PostType, slug: string): Promise<PostRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${POST_COLS} FROM posts WHERE site_id = ? AND type = ? AND slug = ?`)
      .bind(siteId, type, slug)
      .first<PostRow>();
    return row ? mapPostRow(row) : null;
  }

  async findByUrl(
    siteId: string,
    canonicalUrl: string,
    includeDeleted = false,
  ): Promise<PostRecord | null> {
    const trimmed = canonicalUrl.trim();
    const withSlash = trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
    const withoutSlash = withSlash.slice(0, -1);
    const deletedClause = includeDeleted ? "" : "AND deleted_at IS NULL";

    const row = await this.db
      .prepare(
        `SELECT ${POST_COLS} FROM posts
         WHERE site_id = ? AND canonical_url IN (?, ?) ${deletedClause}
         LIMIT 1`,
      )
      .bind(siteId, withSlash, withoutSlash)
      .first<PostRow>();

    return row ? mapPostRow(row) : null;
  }

  async list(
    siteId: string,
    options: ListPostsOptions,
  ): Promise<{ items: PostRecord[]; total: number }> {
    const conditions = ["site_id = ?"];
    if (!options.includeDeleted) {
      conditions.push("deleted_at IS NULL");
    }
    if (options.onlyPlayable) {
      conditions.push(
        "NOT EXISTS (SELECT 1 FROM post_videos v WHERE v.post_id = posts.id AND v.status != 'ready')",
      );
    }
    const bindings: unknown[] = [siteId];

    if (options.statusOnly) {
      conditions.push("status = ?");
      bindings.push(options.statusOnly);
    } else if (!options.includeDrafts) {
      conditions.push("status = 'published'");
    }

    const where = conditions.join(" AND ");
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM posts WHERE ${where}`)
      .bind(...bindings)
      .first<{ count: number }>();

    const { results } = await this.db
      .prepare(
        `SELECT ${POST_COLS} FROM posts
         WHERE ${where}
         ORDER BY published_at DESC, created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...bindings, options.limit, options.offset)
      .all<PostRow>();

    return {
      items: results.map(mapPostRow),
      total: Number(countRow?.count ?? 0),
    };
  }

  async listDistinctTags(siteId: string, includeDrafts = false): Promise<string[]> {
    const statusClause = includeDrafts ? "" : "AND status = 'published'";
    const { results } = await this.db
      .prepare(
        `SELECT tags_json FROM posts WHERE site_id = ? AND deleted_at IS NULL ${statusClause}`,
      )
      .bind(siteId)
      .all<{ tags_json: string }>();

    const tags = new Set<string>();
    for (const row of results) {
      for (const tag of safeJsonArray<string>(row.tags_json)) {
        const cleaned = String(tag).trim();
        if (cleaned) tags.add(cleaned);
      }
    }
    return Array.from(tags).sort((a, b) => a.localeCompare(b));
  }

  async update(
    id: string,
    siteId: string,
    patch: UpdatePostInput,
    expectedUpdatedAt?: string,
  ): Promise<PostRecord | null> {
    const sets: string[] = ["updated_at = ?"];
    const bindings: unknown[] = [patch.updatedAt];

    if (patch.status !== undefined) {
      sets.push("status = ?");
      bindings.push(patch.status);
    }
    if (patch.title !== undefined) {
      sets.push("title = ?");
      bindings.push(patch.title);
    }
    if (patch.summary !== undefined) {
      sets.push("summary = ?");
      bindings.push(patch.summary);
    }
    if (patch.content !== undefined) {
      sets.push("content = ?");
      bindings.push(patch.content);
    }
    if (patch.contentFormat !== undefined) {
      sets.push("content_format = ?");
      bindings.push(patch.contentFormat);
    }
    if (patch.photos !== undefined) {
      sets.push("photos_json = ?");
      bindings.push(JSON.stringify(patch.photos));
    }
    if (patch.videos !== undefined) {
      sets.push("videos_json = ?");
      bindings.push(JSON.stringify(patch.videos));
    }
    if (patch.bookmarkOf !== undefined) {
      sets.push("bookmark_of = ?");
      bindings.push(patch.bookmarkOf);
    }
    if (patch.inReplyTo !== undefined) {
      sets.push("in_reply_to = ?");
      bindings.push(patch.inReplyTo);
    }
    if (patch.tags !== undefined) {
      sets.push("tags_json = ?");
      bindings.push(JSON.stringify(patch.tags));
    }
    if (patch.publishedAt !== undefined) {
      sets.push("published_at = ?");
      bindings.push(patch.publishedAt);
    }

    const where = [
      "id = ?",
      "site_id = ?",
      "deleted_at IS NULL",
      ...(expectedUpdatedAt !== undefined ? ["updated_at = ?"] : []),
    ];
    const whereBindings =
      expectedUpdatedAt !== undefined ? [id, siteId, expectedUpdatedAt] : [id, siteId];

    const res = await this.db
      .prepare(`UPDATE posts SET ${sets.join(", ")} WHERE ${where.join(" AND ")}`)
      .bind(...bindings, ...whereBindings)
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return null;
    }

    const row = await this.db
      .prepare(`SELECT ${POST_COLS} FROM posts WHERE id = ? AND site_id = ?`)
      .bind(id, siteId)
      .first<PostRow>();
    return row ? mapPostRow(row) : null;
  }

  async softDelete(id: string, siteId: string, deletedAt: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        "UPDATE posts SET deleted_at = ?, updated_at = ? WHERE id = ? AND site_id = ? AND deleted_at IS NULL",
      )
      .bind(deletedAt, deletedAt, id, siteId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async undelete(id: string, siteId: string, updatedAt: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        "UPDATE posts SET deleted_at = NULL, updated_at = ? WHERE id = ? AND site_id = ? AND deleted_at IS NOT NULL",
      )
      .bind(updatedAt, id, siteId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }
}
