import { randomHex, sha256Hex } from "../crypto";
import { slugifyText } from "../posts/slug";
import type { SiteRecord } from "../sites/site-repo";
import { extractExifFromBytes } from "./exif";
import {
  DEFAULT_DISPLAY_VARIANT_TIER,
  DISPLAY_VARIANT_TIERS,
  TIER_MAX_WIDTHS,
  type DisplayVariantTier,
  type ImageProcessor,
} from "./image-processor";
import type {
  MediaAssetRecord,
  MediaRepository,
  MediaVariantsRecord,
  StoredMediaVariant,
} from "./media-repo";
import type { MediaStore } from "./media-store";
import type { LocationLookup } from "./location";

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
    public readonly status: 400 | 413 | 502,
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

export function sanitizeMediaName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const stem = base.replace(/\.[^.]*$/, "");
  return slugifyText(stem).slice(0, 64).replace(/-+$/g, "") || "image";
}

export function yearMonthPrefix(uploadedAt: Date): string {
  const year = uploadedAt.getUTCFullYear();
  const month = String(uploadedAt.getUTCMonth() + 1).padStart(2, "0");
  return `${year}/${month}`;
}

/** Build `<site-id>/YYYY/MM/<short-hash>-<sanitized-name>.<ext>`. */
export function buildMediaKey(input: {
  siteId: string;
  sha256: string;
  filename: string;
  contentType: MediaContentType;
  uploadedAt: Date;
}): string {
  const shortHash = input.sha256.slice(0, 12);
  const name = sanitizeMediaName(input.filename);
  const ext = MEDIA_TYPE_EXTENSIONS[input.contentType];
  return `${input.siteId}/${yearMonthPrefix(input.uploadedAt)}/${shortHash}-${name}.${ext}`;
}

/** Build private original key stored in the dedicated `MEDIA_ORIGINALS` bucket. */
export function buildOriginalMediaKey(input: {
  siteId: string;
  sha256: string;
  attemptId: string;
  filename: string;
  contentType: MediaContentType;
  uploadedAt: Date;
}): string {
  const shortHash = input.sha256.slice(0, 12);
  const name = sanitizeMediaName(input.filename);
  const ext = MEDIA_TYPE_EXTENSIONS[input.contentType];
  return `originals/${input.siteId}/${yearMonthPrefix(input.uploadedAt)}/${shortHash}-${input.attemptId}-${name}.${ext}`;
}

/** Build public WebP Display Variant key `<site-id>/YYYY/MM/<short-hash>-<name>-<attempt>-w<tier>.webp`. */
export function buildVariantMediaKey(input: {
  siteId: string;
  sha256: string;
  attemptId: string;
  filename: string;
  tier: DisplayVariantTier;
  uploadedAt: Date;
}): string {
  const shortHash = input.sha256.slice(0, 12);
  const name = sanitizeMediaName(input.filename);
  return `${input.siteId}/${yearMonthPrefix(input.uploadedAt)}/${shortHash}-${name}-${input.attemptId}-w${input.tier}.webp`;
}

function deriveVariantKeyFromExistingKey(
  existingKey: string,
  tier: DisplayVariantTier,
  isGeneratedVariantKey: boolean,
): string {
  const stem = isGeneratedVariantKey
    ? existingKey.replace(/-w\d+\.webp$/, "")
    : existingKey.replace(/\.[^./]+$/, "");
  return `${stem}-w${tier}.webp`;
}

const PUBLIC_MEDIA_KEY_PATTERN = new RegExp(
  `^(?!originals\\/)[A-Za-z0-9_-]+\\/\\d{4}\\/\\d{2}\\/[0-9a-f]{12}-[a-z0-9-]+\\.(?:${Object.values(MEDIA_TYPE_EXTENSIONS).join("|")}|mp4)$`,
);

/** Whether a storage key is a publicly servable Display Variant, video, or legacy Media Asset key. */
export function isMediaKey(key: string): boolean {
  if (key.startsWith("originals/")) return false;
  return PUBLIC_MEDIA_KEY_PATTERN.test(key);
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

export interface PublicMediaVariant {
  url: string;
  width: number;
  height: number;
}

export type PublicMediaVariants = Partial<Record<DisplayVariantTier, PublicMediaVariant>>;

/** Resolve stored R2 variant keys into public CDN URLs on the Site's media origin. */
export function buildPublicMediaVariants(
  site: Pick<SiteRecord, "mediaBaseUrl">,
  defaultMediaBaseUrl: string,
  variants: MediaVariantsRecord,
): PublicMediaVariants {
  const out: PublicMediaVariants = {};
  for (const tier of DISPLAY_VARIANT_TIERS) {
    const entry = variants[tier];
    if (entry) {
      out[tier] = {
        url: buildMediaUrl(site, defaultMediaBaseUrl, entry.r2Key),
        width: entry.width,
        height: entry.height,
      };
    }
  }
  return out;
}

/** Distinct non-upscaled Display Variant tiers applicable for an upright image width. */
export function expectedVariantTiers(uprightWidth: number): DisplayVariantTier[] {
  const tiers: DisplayVariantTier[] = [];
  if (uprightWidth > TIER_MAX_WIDTHS["480"]) {
    tiers.push("480");
  }
  tiers.push("960");
  if (uprightWidth > TIER_MAX_WIDTHS["960"]) {
    tiers.push("1200");
  }
  if (uprightWidth > TIER_MAX_WIDTHS["1200"]) {
    tiers.push("1600");
  }
  return tiers;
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

interface PendingStoredObject {
  bucket: "media" | "originals";
  key: string;
  bytes: Uint8Array;
  contentType: string;
}

function ownedObjectIds(asset: MediaAssetRecord): Set<string> {
  const ids = new Set<string>([`media:${asset.r2Key}`]);
  if (asset.originalR2Key) ids.add(`originals:${asset.originalR2Key}`);
  for (const variant of Object.values(asset.variants)) {
    if (variant) ids.add(`media:${variant.r2Key}`);
  }
  return ids;
}

type Size = Pick<StoredMediaVariant, "width" | "height">;

/** Whether one image is portrait and the other landscape. Square images match either. */
function shapesDiffer(a: Size, b: Size): boolean {
  return (a.width - a.height) * (b.width - b.height) < 0;
}

/**
 * The original's size as displayed. The Images binding can report the size before or after
 * rotation, so the shape comes from a Display Variant, which is always upright.
 */
function uprightSize(inspected: Size, variant: Size): Size {
  return shapesDiffer(inspected, variant)
    ? { width: inspected.height, height: inspected.width }
    : { width: inspected.width, height: inspected.height };
}

/** Deduplicate a validated upload per Site by SHA-256, generate WebP variants, extract EXIF, and persist. */
export async function storePreparedMediaAsset(deps: {
  mediaRepo: MediaRepository;
  mediaStore: MediaStore;
  originalsStore: MediaStore;
  imageProcessor: ImageProcessor;
  site: SiteRecord;
  upload: PreparedMediaUpload;
  lookupLocation?: LocationLookup;
}): Promise<MediaAssetRecord> {
  const { mediaRepo, mediaStore, originalsStore, imageProcessor, site, upload } = deps;
  const { bytes, contentType, filename } = upload;

  const sha256 = await sha256Hex(bytes);
  const existing = await mediaRepo.findBySha256(site.id, sha256);
  if (existing) return existing;

  const parsedExif = extractExifFromBytes(bytes, Boolean(deps.lookupLocation));

  let inspected: Size;
  try {
    inspected = await imageProcessor.inspect(bytes);
  } catch {
    throw new MediaError(400, "invalid_request", "Uploaded image could not be decoded");
  }

  const animated = contentType === "image/gif" || contentType === "image/webp";

  // The default 960 px Display Variant is required; never fall back to exposing the raw original.
  let defaultGenerated: { bytes: Uint8Array; width: number; height: number };
  try {
    defaultGenerated = await imageProcessor.toWebpVariant(bytes, {
      maxWidth: TIER_MAX_WIDTHS[DEFAULT_DISPLAY_VARIANT_TIER],
      animated,
    });
  } catch {
    throw new MediaError(
      502,
      "media_processing_failed",
      "Failed to generate optimized WebP display image",
    );
  }

  const upright = uprightSize(inspected, defaultGenerated);

  // Per-attempt unique IDs guarantee concurrent identical uploads never share object keys.
  const attemptId = randomHex(4);
  const originalAttemptId = randomHex(8);
  const uploadedAt = new Date();
  const originalR2Key = buildOriginalMediaKey({
    siteId: site.id,
    sha256,
    attemptId: originalAttemptId,
    filename,
    contentType,
    uploadedAt,
  });

  const defaultVariantKey = buildVariantMediaKey({
    siteId: site.id,
    sha256,
    attemptId,
    filename,
    tier: DEFAULT_DISPLAY_VARIANT_TIER,
    uploadedAt,
  });

  const generatedByTier = new Map<DisplayVariantTier, { key: string; bytes: Uint8Array }>([
    [DEFAULT_DISPLAY_VARIANT_TIER, { key: defaultVariantKey, bytes: defaultGenerated.bytes }],
  ]);
  const variants: MediaVariantsRecord = {
    [DEFAULT_DISPLAY_VARIANT_TIER]: {
      r2Key: defaultVariantKey,
      width: defaultGenerated.width,
      height: defaultGenerated.height,
      sizeBytes: defaultGenerated.bytes.length,
    },
  };

  const optionalTiers = expectedVariantTiers(upright.width).filter(
    (tier) => tier !== DEFAULT_DISPLAY_VARIANT_TIER,
  );
  if (optionalTiers.length > 0) {
    const optionalResults = await Promise.allSettled(
      optionalTiers.map(async (tier) => {
        const out = await imageProcessor.toWebpVariant(bytes, {
          maxWidth: TIER_MAX_WIDTHS[tier],
          animated,
        });
        return { tier, out };
      }),
    );
    for (const settled of optionalResults) {
      if (settled.status === "fulfilled") {
        const { tier, out } = settled.value;
        const key = buildVariantMediaKey({
          siteId: site.id,
          sha256,
          attemptId,
          filename,
          tier,
          uploadedAt,
        });
        generatedByTier.set(tier, { key, bytes: out.bytes });
        variants[tier] = {
          r2Key: key,
          width: out.width,
          height: out.height,
          sizeBytes: out.bytes.length,
        };
      } else {
        console.warn("Optional display variant generation failed", {
          siteId: site.id,
          error: settled.reason instanceof Error ? settled.reason.message : "UnknownError",
        });
      }
    }
  }

  // Originals go exclusively to the dedicated private MEDIA_ORIGINALS bucket; MEDIA holds only public WebP variants.
  const objectsToWrite: PendingStoredObject[] = [
    { bucket: "originals", key: originalR2Key, bytes, contentType },
    ...Array.from(generatedByTier.values()).map((entry) => ({
      bucket: "media" as const,
      key: entry.key,
      bytes: entry.bytes,
      contentType: "image/webp",
    })),
  ];

  const storeFor = (bucket: PendingStoredObject["bucket"]): MediaStore =>
    bucket === "originals" ? originalsStore : mediaStore;

  const deleteObjects = async (
    objs: readonly PendingStoredObject[],
    keep?: ReadonlySet<string>,
  ) => {
    await Promise.all(
      objs
        .filter((obj) => !keep?.has(`${obj.bucket}:${obj.key}`))
        .map((obj) =>
          storeFor(obj.bucket)
            .delete(obj.key)
            .catch(() => {}),
        ),
    );
  };

  const written: PendingStoredObject[] = [];
  try {
    for (const obj of objectsToWrite) {
      await storeFor(obj.bucket).put(obj.key, obj.bytes, obj.contentType);
      written.push(obj);
    }
  } catch (writeError) {
    // Only delete objects from this attempt; even if a mock forced shared keys, never delete a committed row's objects.
    const winner = await mediaRepo.findBySha256(site.id, sha256).catch(() => undefined);
    if (winner !== undefined) {
      await deleteObjects(written, winner ? ownedObjectIds(winner) : undefined);
    }
    throw writeError;
  }

  let asset: MediaAssetRecord;
  try {
    asset = await mediaRepo.create({
      siteId: site.id,
      sha256,
      r2Key: defaultVariantKey,
      filename: filename || defaultVariantKey.slice(defaultVariantKey.lastIndexOf("/") + 1),
      contentType: "image/webp",
      sizeBytes: defaultGenerated.bytes.length,
      createdAt: uploadedAt.toISOString(),
      originalR2Key,
      originalContentType: contentType,
      originalSizeBytes: bytes.length,
      ...upright,
      variants,
      exif: parsedExif.exif,
    });
  } catch (error) {
    const findWinner = () => mediaRepo.findBySha256(site.id, sha256);
    let winner: MediaAssetRecord | null;
    try {
      winner = await findWinner();
    } catch {
      // Ownership is unknown; orphaned objects are safer than deleting a live image.
      throw error;
    }
    if (winner) {
      await deleteObjects(written, ownedObjectIds(winner));
      return winner;
    }

    await deleteObjects(written);
    const lateWinner = await findWinner().catch(() => null);
    if (lateWinner) {
      const keep = ownedObjectIds(lateWinner);
      await Promise.all(
        written
          .filter((obj) => keep.has(`${obj.bucket}:${obj.key}`))
          .map((obj) => storeFor(obj.bucket).put(obj.key, obj.bytes, obj.contentType)),
      );
      return lateWinner;
    }
    throw error;
  }
  if (parsedExif.gps) deps.lookupLocation?.(asset.id, parsedExif.gps);
  return asset;
}

/** Validate, deduplicate per Site by SHA-256, generate WebP variants, extract EXIF, and persist. */
export async function storeMediaAsset(deps: {
  mediaRepo: MediaRepository;
  mediaStore: MediaStore;
  originalsStore: MediaStore;
  imageProcessor: ImageProcessor;
  site: SiteRecord;
  file: File;
  lookupLocation?: LocationLookup;
}): Promise<MediaAssetRecord> {
  const upload = await prepareMediaUpload(deps.file);
  return storePreparedMediaAsset({ ...deps, upload });
}

export interface MediaBackfillSummary {
  total: number;
  processed: number;
  skipped: number;
  failed: number;
  /** Assets passed so far, counted from the first one. */
  checked: number;
  /** Pass as `after` to continue, or `null` when every asset was checked. */
  next: string | null;
}

function isAssetFullyBackfilled(asset: MediaAssetRecord): boolean {
  const { width, height } = asset;
  if (width === null || height === null || asset.exif === null) return false;
  const display = asset.variants[DEFAULT_DISPLAY_VARIANT_TIER];
  if (display && shapesDiffer({ width, height }, display)) return false;
  return expectedVariantTiers(width).every((tier) => Boolean(asset.variants[tier]));
}

/**
 * Generate missing WebP Display Variants, correct swapped sizes, and extract camera/capture EXIF
 * for a Site's existing uploads, keeping existing URLs and making zero external network calls.
 * With `limit`, stops after that many assets needed work so a large Site fits in several requests.
 */
export async function backfillSiteMediaAssets(deps: {
  site: SiteRecord;
  mediaRepo: MediaRepository;
  mediaStore: MediaStore;
  originalsStore: MediaStore;
  imageProcessor: ImageProcessor;
  after?: string;
  limit?: number;
}): Promise<MediaBackfillSummary> {
  const { site, mediaRepo, mediaStore, originalsStore, imageProcessor } = deps;
  const assets = (await mediaRepo.listAllBySite(site.id)).filter((asset) => !asset.video);

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  // Oldest first, so new uploads join the end and an unknown cursor starts over.
  let checked = assets.findIndex((asset) => asset.id === deps.after) + 1;

  for (const asset of assets.slice(checked)) {
    if (processed + failed >= (deps.limit ?? Infinity)) break;
    checked++;
    if (isAssetFullyBackfilled(asset)) {
      skipped++;
      continue;
    }

    const hasPrivateOriginal = asset.originalR2Key !== null;
    const sourceKey = asset.originalR2Key ?? asset.r2Key;
    const stored = await (hasPrivateOriginal ? originalsStore : mediaStore).get(sourceKey);
    if (!stored) {
      failed++;
      continue;
    }

    try {
      const bytes = new Uint8Array(await new Response(stored.body).arrayBuffer());
      const detectedType = detectMediaContentType(bytes) ?? (asset.contentType as MediaContentType);
      const parsedExif = extractExifFromBytes(bytes);
      const inspected = await imageProcessor.inspect(bytes);
      const animated = detectedType === "image/gif" || detectedType === "image/webp";
      const nextVariants: MediaVariantsRecord = { ...asset.variants };
      const ensureVariant = async (tier: DisplayVariantTier): Promise<StoredMediaVariant> => {
        const saved = nextVariants[tier];
        if (saved) return saved;
        const out = await imageProcessor.toWebpVariant(bytes, {
          maxWidth: TIER_MAX_WIDTHS[tier],
          animated,
        });
        const variantKey = deriveVariantKeyFromExistingKey(asset.r2Key, tier, hasPrivateOriginal);
        if (!hasPrivateOriginal && variantKey === sourceKey) {
          throw new Error("Derived backfill variant key collided with source key");
        }
        const variantMeta: StoredMediaVariant = {
          r2Key: variantKey,
          width: out.width,
          height: out.height,
          sizeBytes: out.bytes.length,
        };
        await mediaStore.put(variantKey, out.bytes, "image/webp");
        nextVariants[tier] = variantMeta;
        return variantMeta;
      };

      const upright = uprightSize(inspected, await ensureVariant(DEFAULT_DISPLAY_VARIANT_TIER));
      for (const tier of expectedVariantTiers(upright.width)) await ensureVariant(tier);

      await mediaRepo.updateEnrichment(asset.id, {
        originalContentType: asset.originalContentType ?? detectedType,
        originalSizeBytes: asset.originalSizeBytes ?? bytes.length,
        ...upright,
        variants: nextVariants,
        exif: asset.exif ?? parsedExif.exif,
      });
      processed++;
    } catch (error) {
      failed++;
      console.warn("Media backfill failed for asset", {
        siteId: site.id,
        assetId: asset.id,
        error: error instanceof Error ? error.message : "UnknownError",
      });
    }
  }

  return {
    total: assets.length,
    processed,
    skipped,
    failed,
    checked,
    next: checked < assets.length ? assets[checked - 1]!.id : null,
  };
}
