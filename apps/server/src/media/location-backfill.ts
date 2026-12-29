import { extractExifFromBytes } from "./exif";
import { locationFailure, lookupAndSaveLocation } from "./location";
import { MAX_MEDIA_BYTES } from "./media-service";
import type { MediaStore } from "./media-store";

// Bound R2 reads, Maps.co calls and D1 operations per admin request.
const batchSize = 8;

interface Candidate {
  cursor: number;
  id: string;
  original_r2_key: string | null;
  r2_key: string;
}

interface BackfillInput {
  db: D1Database;
  siteId: string;
  key: string;
  mediaStore: MediaStore;
  originalsStore: MediaStore;
  after: number;
}

async function checkPhoto(input: BackfillInput, asset: Candidate) {
  // Before private originals were introduced, r2_key pointed at the uploaded file.
  const store = asset.original_r2_key ? input.originalsStore : input.mediaStore;
  const file = await store.get(asset.original_r2_key ?? asset.r2_key);
  if (!file || file.size > MAX_MEDIA_BYTES) {
    await file?.body.cancel();
    return locationFailure("original");
  }
  const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
  const { gps } = extractExifFromBytes(bytes, true);
  if (!gps) return "skipped";
  return lookupAndSaveLocation(input.db, input.key, input.siteId, asset.id, gps);
}

interface BackfillSummary {
  processed: number;
  skipped: number;
  failed: number;
  status: "more" | "complete" | "throttled" | "disabled";
  next: number;
}

export async function backfillLocations(input: BackfillInput): Promise<BackfillSummary> {
  const { db, siteId, after } = input;
  // A successful lookup removes its row from this query, so OFFSET would skip images.
  const { results } = await db
    .prepare(`SELECT rowid AS cursor, id, original_r2_key, r2_key FROM media_assets
      WHERE site_id = ? AND location_json IS NULL AND video_status IS NULL AND rowid > ?
      ORDER BY rowid LIMIT ?`)
    .bind(siteId, after, batchSize + 1)
    .all<Candidate>();
  const counts = { processed: 0, skipped: 0, failed: 0 };
  let cursor = after;
  for (const asset of results.slice(0, batchSize)) {
    try {
      const status = await checkPhoto(input, asset);
      if (status === "throttled" || status === "disabled") {
        return { ...counts, status, next: cursor };
      }
      counts[status]++;
    } catch {
      locationFailure("original");
      counts.failed++;
    }
    cursor = asset.cursor;
  }
  return { ...counts, status: results.length > batchSize ? "more" : "complete", next: cursor };
}
