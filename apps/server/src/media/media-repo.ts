import { randomHex } from "../crypto";
import type { MediaExif } from "./exif";
import { DISPLAY_VARIANT_TIERS, type DisplayVariantTier } from "./image-processor";
import { parseLocation, type MediaLocation } from "./location";
import { normalizeRights, parseRights, type MediaRights } from "./rights";

export interface StoredMediaVariant {
  r2Key: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export type MediaVariantsRecord = Partial<Record<DisplayVariantTier, StoredMediaVariant>>;

export interface MediaAssetRecord {
  id: string;
  siteId: string;
  sha256: string;
  r2Key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  originalR2Key: string | null;
  originalContentType: string | null;
  originalSizeBytes: number | null;
  width: number | null;
  height: number | null;
  variants: MediaVariantsRecord;
  exif: MediaExif | null;
  location: MediaLocation | null;
  rights: MediaRights | null;
  /** Set for videos only. */
  video: MediaVideo | null;
}

export interface MediaVideo {
  status: "processing" | "ready" | "failed";
  error: string | null;
  attempt: number;
  durationSeconds: number | null;
}

export interface CreateMediaAssetInput {
  siteId: string;
  sha256: string;
  r2Key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  originalR2Key?: string | null;
  originalContentType?: string | null;
  originalSizeBytes?: number | null;
  width?: number | null;
  height?: number | null;
  variants?: MediaVariantsRecord;
  exif?: MediaExif | null;
  /** Create the asset as a video whose first conversion is starting. */
  video?: boolean;
}

export interface UpdateMediaEnrichmentInput {
  originalContentType?: string | null;
  originalSizeBytes?: number | null;
  width: number;
  height: number;
  variants: MediaVariantsRecord;
  exif: MediaExif;
}

export interface ListMediaOptions {
  limit: number;
  offset: number;
}

export interface MediaRepository {
  findBySha256(siteId: string, sha256: string): Promise<MediaAssetRecord | null>;
  /** Look up an asset by id; callers must check Site ownership. */
  findById(id: string): Promise<MediaAssetRecord | null>;
  /** Stop uploads of the same file from reusing an asset that is being deleted. */
  markDeleting(siteId: string, id: string): Promise<void>;
  delete(siteId: string, id: string): Promise<void>;
  create(input: CreateMediaAssetInput): Promise<MediaAssetRecord>;
  list(
    siteId: string,
    options: ListMediaOptions,
  ): Promise<{ items: MediaAssetRecord[]; total: number }>;
  listAllBySite(siteId: string): Promise<MediaAssetRecord[]>;
  updateEnrichment(id: string, input: UpdateMediaEnrichmentInput): Promise<void>;
  /** Saves an asset's rights, or clears them with `null`. */
  setRights(
    siteId: string,
    id: string,
    rights: MediaRights | null,
  ): Promise<"changed" | "unchanged" | "missing">;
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
  original_r2_key: string | null;
  original_content_type: string | null;
  original_size_bytes: number | null;
  width: number | null;
  height: number | null;
  variants_json: string | null;
  exif_json: string | null;
  location_json: string | null;
  rights_json: string | null;
  video_status: MediaVideo["status"] | null;
  video_error: string | null;
  video_attempt: number;
  duration_seconds: number | null;
}

function parseVariantsJson(raw: string | null): MediaVariantsRecord {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: MediaVariantsRecord = {};
    for (const tier of DISPLAY_VARIANT_TIERS) {
      const entry = (parsed as Record<string, unknown>)[tier];
      if (
        entry &&
        typeof entry === "object" &&
        typeof (entry as StoredMediaVariant).r2Key === "string" &&
        typeof (entry as StoredMediaVariant).width === "number" &&
        typeof (entry as StoredMediaVariant).height === "number" &&
        typeof (entry as StoredMediaVariant).sizeBytes === "number"
      ) {
        out[tier] = {
          r2Key: (entry as StoredMediaVariant).r2Key,
          width: (entry as StoredMediaVariant).width,
          height: (entry as StoredMediaVariant).height,
          sizeBytes: (entry as StoredMediaVariant).sizeBytes,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function parseExifJson(raw: string | null): MediaExif | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as MediaExif;
  } catch {
    return {};
  }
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
    originalR2Key: row.original_r2_key ?? null,
    originalContentType: row.original_content_type ?? null,
    originalSizeBytes:
      row.original_size_bytes === null || row.original_size_bytes === undefined
        ? null
        : Number(row.original_size_bytes),
    width: row.width === null || row.width === undefined ? null : Number(row.width),
    height: row.height === null || row.height === undefined ? null : Number(row.height),
    variants: parseVariantsJson(row.variants_json),
    exif: parseExifJson(row.exif_json),
    location: parseLocation(row.location_json),
    rights: parseRights(row.rights_json),
    video: row.video_status && {
      status: row.video_status,
      error: row.video_error,
      attempt: row.video_attempt,
      durationSeconds: row.duration_seconds,
    },
  };
}

const DELETING_PREFIX = "deleting-";

/** Whether an earlier attempt to delete this asset was interrupted. */
export const isDeleting = (asset: MediaAssetRecord) => asset.sha256.startsWith(DELETING_PREFIX);

const MEDIA_COLS = `id, site_id, sha256, r2_key, filename, content_type, size_bytes, created_at,
  original_r2_key, original_content_type, original_size_bytes, width, height, variants_json, exif_json, location_json, rights_json,
  video_status, video_error, video_attempt, duration_seconds`;

export class D1MediaRepository implements MediaRepository {
  constructor(private readonly db: D1Database) {}

  async findBySha256(siteId: string, sha256: string): Promise<MediaAssetRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${MEDIA_COLS} FROM media_assets WHERE site_id = ? AND sha256 = ?`)
      .bind(siteId, sha256)
      .first<MediaAssetRow>();
    return row ? mapMediaAssetRow(row) : null;
  }

  async findById(id: string): Promise<MediaAssetRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${MEDIA_COLS} FROM media_assets WHERE id = ?`)
      .bind(id)
      .first<MediaAssetRow>();
    return row ? mapMediaAssetRow(row) : null;
  }

  async markDeleting(siteId: string, id: string): Promise<void> {
    await this.db
      .prepare("UPDATE media_assets SET sha256 = ? || id WHERE site_id = ? AND id = ?")
      .bind(DELETING_PREFIX, siteId, id)
      .run();
  }

  async delete(siteId: string, id: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM media_assets WHERE site_id = ? AND id = ?")
      .bind(siteId, id)
      .run();
  }

  async create(input: CreateMediaAssetInput): Promise<MediaAssetRecord> {
    const id = randomHex(12);
    const originalR2Key = input.originalR2Key ?? null;
    const originalContentType = input.originalContentType ?? null;
    const originalSizeBytes = input.originalSizeBytes ?? null;
    const width = input.width ?? null;
    const height = input.height ?? null;
    const variants = input.variants ?? {};
    const variantsJson = Object.keys(variants).length > 0 ? JSON.stringify(variants) : null;
    const exif = input.exif === undefined ? null : input.exif;
    const exifJson = exif === null ? null : JSON.stringify(exif);

    await this.db
      .prepare(
        `INSERT INTO media_assets (${MEDIA_COLS}, video_updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, NULL, ?)`,
      )
      .bind(
        id,
        input.siteId,
        input.sha256,
        input.r2Key,
        input.filename,
        input.contentType,
        input.sizeBytes,
        input.createdAt,
        originalR2Key,
        originalContentType,
        originalSizeBytes,
        width,
        height,
        variantsJson,
        exifJson,
        input.video ? "processing" : null,
        input.video ? 1 : 0,
        input.video ? input.createdAt : null,
      )
      .run();

    return {
      id,
      siteId: input.siteId,
      sha256: input.sha256,
      r2Key: input.r2Key,
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      createdAt: input.createdAt,
      originalR2Key,
      originalContentType,
      originalSizeBytes,
      width,
      height,
      variants,
      exif,
      location: null,
      rights: null,
      video: input.video
        ? { status: "processing", error: null, attempt: 1, durationSeconds: null }
        : null,
    };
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

  async listAllBySite(siteId: string): Promise<MediaAssetRecord[]> {
    const rows = await this.db
      .prepare(
        `SELECT ${MEDIA_COLS} FROM media_assets WHERE site_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .bind(siteId)
      .all<MediaAssetRow>();
    return rows.results.map(mapMediaAssetRow);
  }

  async updateEnrichment(id: string, input: UpdateMediaEnrichmentInput): Promise<void> {
    await this.db
      .prepare(
        `UPDATE media_assets
         SET original_content_type = COALESCE(?, original_content_type),
             original_size_bytes = COALESCE(?, original_size_bytes),
             width = ?,
             height = ?,
             variants_json = ?,
             exif_json = ?
         WHERE id = ?`,
      )
      .bind(
        input.originalContentType ?? null,
        input.originalSizeBytes ?? null,
        input.width,
        input.height,
        JSON.stringify(input.variants),
        JSON.stringify(input.exif),
        id,
      )
      .run();
  }

  async setRights(
    siteId: string,
    id: string,
    input: MediaRights | null,
  ): Promise<"changed" | "unchanged" | "missing"> {
    const { rights, invalid } = normalizeRights(input ?? {});
    if (invalid.length > 0) throw new Error(`Invalid media rights: ${invalid.join(", ")}`);
    const json = rights && JSON.stringify(rights);
    const result = await this.db
      .prepare(
        `UPDATE media_assets SET rights_json = ?
         WHERE site_id = ? AND id = ? AND rights_json IS NOT ?`,
      )
      .bind(json, siteId, id, json)
      .run();
    if (result.meta.changes > 0) return "changed";
    const exists = await this.db
      .prepare("SELECT 1 FROM media_assets WHERE site_id = ? AND id = ?")
      .bind(siteId, id)
      .first();
    return exists ? "unchanged" : "missing";
  }
}
