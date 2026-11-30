import { sha256Hex } from "../crypto";
import { slugifyText } from "../posts/slug";
import type { SiteRecord } from "../sites/site-repo";
import type { MediaAssetRecord, MediaRepository } from "./media-repo";
import type { MediaStore } from "./media-store";

export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

export const MEDIA_TYPE_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
} as const;

export type MediaContentType = keyof typeof MEDIA_TYPE_EXTENSIONS;

export class MediaError extends Error {
  constructor(
    public readonly status: 400 | 413,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** Identify a supported web image from its leading bytes, ignoring the client-declared type. */
export function detectMediaContentType(bytes: Uint8Array): MediaContentType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return "image/png";
  const gifHeader = ascii(bytes, 0, 6);
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp") {
    const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
    // The box holds a major brand, a minor version, and 4-byte compatible brands, all inside the file.
    if (boxSize < 16 || boxSize % 4 !== 0 || boxSize > bytes.length) return null;
    const boxEnd = Math.min(boxSize, 64);
    for (let offset = 8; offset + 4 <= boxEnd; offset += 4) {
      // Offset 12 is the minor version, not a brand.
      if (offset === 12) continue;
      const brand = ascii(bytes, offset, offset + 4);
      if (brand === "avif" || brand === "avis") return "image/avif";
    }
  }
  return null;
}

function sanitizeMediaName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const stem = base.replace(/\.[^.]*$/, "");
  return slugifyText(stem).slice(0, 64).replace(/-+$/g, "") || "image";
}

/** Build `<site-id>/YYYY/MM/<short-hash>-<sanitized-name>.<ext>`. */
export function buildMediaKey(input: {
  siteId: string;
  sha256: string;
  filename: string;
  contentType: MediaContentType;
  uploadedAt: Date;
}): string {
  const year = input.uploadedAt.getUTCFullYear();
  const month = String(input.uploadedAt.getUTCMonth() + 1).padStart(2, "0");
  const shortHash = input.sha256.slice(0, 12);
  const name = sanitizeMediaName(input.filename);
  const ext = MEDIA_TYPE_EXTENSIONS[input.contentType];
  return `${input.siteId}/${year}/${month}/${shortHash}-${name}.${ext}`;
}

const MEDIA_KEY_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]+/\\d{4}/\\d{2}/[0-9a-f]{12}-[a-z0-9-]+\\.(?:${Object.values(MEDIA_TYPE_EXTENSIONS).join("|")})$`,
);

/** Whether a storage key has the shape {@link buildMediaKey} produces. */
export function isMediaKey(key: string): boolean {
  return MEDIA_KEY_PATTERN.test(key);
}

/** Public URL for a Media Asset on the Site's media origin (or the server default). */
export function buildMediaUrl(
  site: Pick<SiteRecord, "mediaBaseUrl">,
  defaultMediaBaseUrl: string,
  r2Key: string,
): string {
  const base = (site.mediaBaseUrl ?? defaultMediaBaseUrl).replace(/\/+$/, "");
  return `${base}/${r2Key}`;
}

export interface PreparedMediaUpload {
  bytes: Uint8Array;
  contentType: MediaContentType;
  filename: string;
}

/** Validate file size and magic-byte image type before writing anything to storage. */
export async function prepareMediaUpload(file: File): Promise<PreparedMediaUpload> {
  if (file.size > MAX_MEDIA_BYTES) {
    throw new MediaError(413, "invalid_request", "File exceeds the 20 MB upload limit");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_MEDIA_BYTES) {
    throw new MediaError(413, "invalid_request", "File exceeds the 20 MB upload limit");
  }

  const contentType = detectMediaContentType(bytes);
  if (!contentType) {
    throw new MediaError(
      400,
      "invalid_request",
      "Unsupported media type: expected a JPEG, PNG, WebP, GIF, or AVIF image",
    );
  }

  return { bytes, contentType, filename: file.name };
}

/** Deduplicate a validated upload per Site by SHA-256 and persist to storage and D1. */
export async function storePreparedMediaAsset(deps: {
  mediaRepo: MediaRepository;
  mediaStore: MediaStore;
  site: SiteRecord;
  upload: PreparedMediaUpload;
}): Promise<MediaAssetRecord> {
  const { mediaRepo, mediaStore, site, upload } = deps;
  const { bytes, contentType, filename } = upload;

  const sha256 = await sha256Hex(bytes);
  const existing = await mediaRepo.findBySha256(site.id, sha256);
  if (existing) return existing;

  const uploadedAt = new Date();
  const r2Key = buildMediaKey({
    siteId: site.id,
    sha256,
    filename,
    contentType,
    uploadedAt,
  });
  await mediaStore.put(r2Key, bytes, contentType);

  try {
    return await mediaRepo.create({
      siteId: site.id,
      sha256,
      r2Key,
      filename: filename || r2Key.slice(r2Key.lastIndexOf("/") + 1),
      contentType,
      sizeBytes: bytes.length,
      createdAt: uploadedAt.toISOString(),
    });
  } catch (error) {
    // An identical concurrent upload shares our R2 key (same bytes, name, and month). Only remove
    // the object when no Media Asset row points at it, whatever made our own insert fail.
    const findWinner = () => mediaRepo.findBySha256(site.id, sha256);
    let winner: MediaAssetRecord | null;
    try {
      winner = await findWinner();
    } catch {
      // Ownership is unknown; an orphaned object is safer than a deleted live image.
      throw error;
    }
    if (winner) {
      if (winner.r2Key !== r2Key) {
        await mediaStore.delete(r2Key).catch(() => {});
      }
      return winner;
    }

    await mediaStore.delete(r2Key).catch(() => {});
    // A concurrent upload may have saved its row between the lookup and the delete; restore it.
    const lateWinner = await findWinner().catch(() => null);
    if (lateWinner) {
      if (lateWinner.r2Key === r2Key) {
        await mediaStore.put(r2Key, bytes, contentType);
      }
      return lateWinner;
    }
    throw error;
  }
}

/** Validate, deduplicate per Site by SHA-256, and persist an uploaded image. */
export async function storeMediaAsset(deps: {
  mediaRepo: MediaRepository;
  mediaStore: MediaStore;
  site: SiteRecord;
  file: File;
}): Promise<MediaAssetRecord> {
  const upload = await prepareMediaUpload(deps.file);
  return storePreparedMediaAsset({
    mediaRepo: deps.mediaRepo,
    mediaStore: deps.mediaStore,
    site: deps.site,
    upload,
  });
}
