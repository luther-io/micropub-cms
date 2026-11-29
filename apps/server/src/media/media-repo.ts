import { randomHex } from "../crypto";

export interface MediaAssetRecord {
  id: string;
  siteId: string;
  sha256: string;
  r2Key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CreateMediaAssetInput {
  siteId: string;
  sha256: string;
  r2Key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ListMediaOptions {
  limit: number;
  offset: number;
}

export interface MediaRepository {
  findBySha256(siteId: string, sha256: string): Promise<MediaAssetRecord | null>;
  create(input: CreateMediaAssetInput): Promise<MediaAssetRecord>;
  list(
    siteId: string,
    options: ListMediaOptions,
  ): Promise<{ items: MediaAssetRecord[]; total: number }>;
}

interface MediaAssetRow {
  id: string;
  site_id: string;
  sha256: string;
  r2_key: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

function mapMediaAssetRow(row: MediaAssetRow): MediaAssetRecord {
  return {
    id: row.id,
    siteId: row.site_id,
    sha256: row.sha256,
    r2Key: row.r2_key,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at,
  };
}

const MEDIA_COLS = `id, site_id, sha256, r2_key, filename, content_type, size_bytes, created_at`;

export class D1MediaRepository implements MediaRepository {
  constructor(private readonly db: D1Database) {}

  async findBySha256(siteId: string, sha256: string): Promise<MediaAssetRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${MEDIA_COLS} FROM media_assets WHERE site_id = ? AND sha256 = ?`)
      .bind(siteId, sha256)
      .first<MediaAssetRow>();
    return row ? mapMediaAssetRow(row) : null;
  }

  async create(input: CreateMediaAssetInput): Promise<MediaAssetRecord> {
    const id = randomHex(12);
    await this.db
      .prepare(`INSERT INTO media_assets (${MEDIA_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        id,
        input.siteId,
        input.sha256,
        input.r2Key,
        input.filename,
        input.contentType,
        input.sizeBytes,
        input.createdAt,
      )
      .run();
    return { id, ...input };
  }

  async list(
    siteId: string,
    options: ListMediaOptions,
  ): Promise<{ items: MediaAssetRecord[]; total: number }> {
    const [rows, count] = await Promise.all([
      this.db
        .prepare(
          `SELECT ${MEDIA_COLS} FROM media_assets WHERE site_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
        )
        .bind(siteId, options.limit, options.offset)
        .all<MediaAssetRow>(),
      this.db
        .prepare(`SELECT COUNT(*) AS count FROM media_assets WHERE site_id = ?`)
        .bind(siteId)
        .first<{ count: number }>(),
    ]);
    return { items: rows.results.map(mapMediaAssetRow), total: Number(count?.count ?? 0) };
  }
}
