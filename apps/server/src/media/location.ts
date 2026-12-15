import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context";
import type { SiteRecord } from "../sites/site-repo";
import type { GpsCoordinates } from "./exif";

const place = z.string().trim().min(1).max(200);
const locationSchema = z.object({
  city: place.nullable(),
  region: place.nullable(),
  country: place,
  countryCode: z
    .string()
    .regex(/^[a-z]{2}$/i)
    .toUpperCase(),
  attribution: z.literal("© OpenStreetMap contributors"),
});
export type MediaLocation = z.infer<typeof locationSchema>;

export function parseLocation(raw: string | null): MediaLocation | null {
  if (!raw) return null;
  try {
    return locationSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function reverseGeocode(key: string, gps: GpsCoordinates) {
  const url = new URL("https://geocode.maps.co/reverse");
  url.search = new URLSearchParams({
    lat: String(gps.lat),
    lon: String(gps.lon),
    zoom: "10",
    addressdetails: "1",
    namedetails: "0",
    extratags: "0",
  }).toString();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${key}` },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return response.status === 429 ? "throttled" : null;
  }

  if (!response.body) return null;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 64 * 1024) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  // Never persist the provider's coordinates, street address, or display_name.
  const { address } = JSON.parse(text + decoder.decode()) as { address?: Record<string, unknown> };
  if (!address) return null;
  const result = locationSchema.safeParse({
    city: address.city ?? address.town ?? address.village ?? address.municipality ?? null,
    region: address.state ?? address.province ?? address.region ?? null,
    country: address.country,
    countryCode: address.country_code,
    attribution: "© OpenStreetMap contributors",
  });
  return result.success ? result.data : null;
}

// Claim one slot across all Worker instances. Leave headroom under 5/s, then
// switch to the free account's 1/s rate after the first 25,000 requests.
async function claimLookup(db: D1Database, siteId: string, assetId: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    const claim = await db
      .prepare(`UPDATE mapsco_usage
        SET requests = requests + 1,
            next_ms = ? + CASE WHEN requests + 1 >= 25000 THEN 1100 ELSE 250 END
        WHERE id = 1 AND next_ms <= ?
          AND EXISTS (SELECT 1 FROM media_assets a JOIN sites s ON s.id = a.site_id
            WHERE a.id = ? AND a.site_id = ? AND a.location_json IS NULL AND s.location_lookup = 1)`)
      .bind(now, now, assetId, siteId)
      .run();
    if (claim.meta.changes) return "ready";

    const state = await db
      .prepare(`SELECT s.location_lookup, a.location_json IS NOT NULL AS saved, u.next_ms
        FROM media_assets a JOIN sites s ON s.id = a.site_id CROSS JOIN mapsco_usage u
        WHERE a.id = ? AND a.site_id = ?`)
      .bind(assetId, siteId)
      .first<{ location_lookup: number; saved: number; next_ms: number }>();
    if (!state?.location_lookup) return "disabled";
    if (state.saved) return "skipped";
    const delay = state.next_ms - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return "throttled";
}

/** Recheck consent after reading the original and again before saving a late result. */
export async function lookupAndSaveLocation(
  db: D1Database,
  key: string,
  siteId: string,
  assetId: string,
  gps: GpsCoordinates,
) {
  const slot = await claimLookup(db, siteId, assetId);
  if (slot !== "ready") return slot;
  const location = await reverseGeocode(key, gps);
  if (location === "throttled") return "throttled";
  if (!location) return "failed";
  const saved = await db
    .prepare(`UPDATE media_assets SET location_json = ?
      WHERE id = ? AND site_id = ? AND location_json IS NULL
        AND EXISTS (SELECT 1 FROM sites WHERE id = ? AND location_lookup = 1)`)
    .bind(JSON.stringify(location), assetId, siteId, siteId)
    .run();
  return saved.meta.changes ? "processed" : "skipped";
}

export type LocationLookup = (assetId: string, gps: GpsCoordinates) => void;

/** Serialize lookups within a multipart upload, independently of the upload response. */
export function createLocationLookup(
  c: Context<AppEnv>,
  site: SiteRecord,
): LocationLookup | undefined {
  const key = c.env.MAPS_CO_GEOCODE_KEY?.trim();
  if (!site.locationLookup || !key) return;
  const db = c.env.DB;
  let pending = Promise.resolve();
  let stopped = false;
  return (assetId, gps) => {
    pending = pending
      .then(async () => {
        if (stopped) return;
        const status = await lookupAndSaveLocation(db, key, site.id, assetId, gps);
        stopped = status === "throttled" || status === "disabled";
      })
      .catch(() => {
        // Transport errors can contain the full request URL, including coordinates.
      });
    try {
      c.executionCtx.waitUntil(pending);
    } catch {
      // Direct app.fetch calls may have no Worker execution context.
    }
  };
}
