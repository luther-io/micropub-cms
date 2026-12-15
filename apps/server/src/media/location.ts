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

const providerTimeoutMs = 5000;
const dispatchWindowMs = 1000;
// Allow a cancelled invocation's slot to expire after its last possible fetch times out.
const recoveryMs = providerTimeoutMs + 1500;

type FailureReason = "provider" | "transport" | "invalid_response" | "database" | "original";

export function locationFailure(reason: FailureReason, status?: number) {
  // Transport exceptions and provider bodies can contain the full GPS query.
  console.warn("Photo location lookup failed", { reason, status });
  return "failed" as const;
}

function retryDeadline(header: string | null) {
  const now = Date.now();
  const value = header?.trim() ?? "";
  const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isSafeInteger(deadline) && deadline > now ? deadline : now + 60_000;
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
    signal: AbortSignal.timeout(providerTimeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      return { retryAt: retryDeadline(response.headers.get("Retry-After")) };
    }
    return locationFailure("provider", response.status);
  }

  if (!response.body) return locationFailure("invalid_response");
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 64 * 1024) return locationFailure("invalid_response");
    text += decoder.decode(chunk, { stream: true });
  }
  // Never persist the provider's coordinates, street address, or display_name.
  let address: Record<string, unknown> | undefined;
  try {
    address = JSON.parse(text + decoder.decode())?.address;
  } catch {
    return locationFailure("invalid_response");
  }
  if (!address) return locationFailure("invalid_response");
  const result = locationSchema.safeParse({
    city: address.city ?? address.town ?? address.village ?? address.municipality ?? null,
    region: address.state ?? address.province ?? address.region ?? null,
    country: address.country,
    countryCode: address.country_code,
    attribution: "© OpenStreetMap contributors",
  });
  return result.success ? result.data : locationFailure("invalid_response");
}

// The Site is already disabled in D1, so no new reservation can succeed.
// Drain the short dispatch window before acknowledging opt-out, not the HTTP response.
export async function finishLocationOptOut(db: D1Database, siteId: string) {
  const deadline = await db
    .prepare("SELECT dispatch_until_ms FROM mapsco_usage WHERE active_site_id = ?")
    .bind(siteId)
    .first<number>("dispatch_until_ms");
  const remaining = (deadline ?? 0) - Date.now();
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

// Keep one lookup in flight across Sites. Its request number fences late releases.
async function claimLookup(db: D1Database, siteId: string, assetId: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    const deadline = now + dispatchWindowMs;
    const claim = await db
      .prepare(`UPDATE mapsco_usage
        SET requests = requests + 1, active_site_id = ?, dispatch_until_ms = ?
        WHERE id = 1 AND next_ms <= ?
          AND (active_site_id IS NULL OR dispatch_until_ms + ? <= ?)
          AND EXISTS (SELECT 1 FROM media_assets a JOIN sites s ON s.id = a.site_id
            WHERE a.id = ? AND a.site_id = ? AND a.location_json IS NULL AND s.location_lookup = 1)
        RETURNING requests`)
      .bind(siteId, deadline, now, recoveryMs, now, assetId, siteId)
      .first<number>("requests");
    if (claim !== null) return { number: claim, deadline };

    const state = await db
      .prepare(`SELECT s.location_lookup, a.location_json IS NOT NULL AS saved, u.next_ms, u.active_site_id
        FROM media_assets a JOIN sites s ON s.id = a.site_id CROSS JOIN mapsco_usage u
        WHERE a.id = ? AND a.site_id = ?`)
      .bind(assetId, siteId)
      .first<{
        location_lookup: number;
        saved: number;
        next_ms: number;
        active_site_id: string | null;
      }>();
    if (!state) return "skipped";
    if (!state.location_lookup) return "disabled";
    if (state.saved) return "skipped";
    const delay = state.active_site_id ? 500 : state.next_ms - Date.now();
    if (delay > 1100) return "throttled";
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return "throttled";
}

export async function lookupAndSaveLocation(
  db: D1Database,
  key: string,
  siteId: string,
  assetId: string,
  gps: GpsCoordinates,
) {
  try {
    return await dispatchLookup(db, key, siteId, assetId, gps);
  } catch {
    return locationFailure("database");
  }
}

async function dispatchLookup(
  db: D1Database,
  key: string,
  siteId: string,
  assetId: string,
  gps: GpsCoordinates,
) {
  const slot = await claimLookup(db, siteId, assetId);
  if (typeof slot === "string") return slot;
  let next = 0;
  try {
    const enabled = await db
      .prepare("SELECT location_lookup FROM sites WHERE id = ?")
      .bind(siteId)
      .first<number>("location_lookup");
    if (!enabled) return "disabled";
    // No await between checking the dispatch deadline and starting fetch.
    const start = Date.now();
    if (start >= slot.deadline) return "throttled";
    next = start + (slot.number >= 25000 ? 1100 : 250);
    const location = await reverseGeocode(key, gps).catch(() => locationFailure("transport"));
    if (location === "failed") return location;
    if ("retryAt" in location) {
      next = Math.max(next, location.retryAt);
      locationFailure("provider", 429);
      return "throttled";
    }
    const saved = await db
      .prepare(`UPDATE media_assets SET location_json = ?
        WHERE id = ? AND site_id = ? AND location_json IS NULL
          AND EXISTS (SELECT 1 FROM sites WHERE id = ? AND location_lookup = 1)`)
      .bind(JSON.stringify(location), assetId, siteId, siteId)
      .run();
    return saved.meta.changes ? "processed" : "skipped";
  } finally {
    await db
      .prepare(`UPDATE mapsco_usage
      SET active_site_id = NULL, dispatch_until_ms = 0, next_ms = MAX(next_ms, ?)
      WHERE id = 1 AND requests = ?`)
      .bind(next, slot.number)
      .run();
  }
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
    pending = pending.then(async () => {
      if (stopped) return;
      const status = await lookupAndSaveLocation(db, key, site.id, assetId, gps);
      stopped = status === "throttled" || status === "disabled";
    });
    try {
      c.executionCtx.waitUntil(pending);
    } catch {
      // Direct app.fetch calls may have no Worker execution context.
    }
  };
}
