import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildWranglerConfig,
  parseJsonc,
  renderWranglerConfigJsonc,
} from "../../../scripts/wrangler-config.mjs";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import {
  extractExifFromBytes,
  hasEmbeddedExifOrXmp,
  stripWebpMetadataChunks,
  type ExifOrientation,
} from "../src/media/exif";
import { CloudflareImageProcessor, type ImageProcessor } from "../src/media/image-processor";
import { D1MediaRepository } from "../src/media/media-repo";
import { expectedVariantTiers } from "../src/media/media-service";
import { R2MediaStore } from "../src/media/media-store";
import {
  savedNotice,
  buildSolidPngBytes,
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
  sampleImageBytes,
} from "./helpers";
import rawWranglerJsonc from "../wrangler.jsonc?raw";

const testEnv = env as unknown as Bindings;

interface ExifFixtureOptions {
  littleEndian?: boolean;
  orientation?: ExifOrientation;
  make?: string;
  model?: string;
  lens?: string;
  focalLength?: [number, number];
  fNumber?: [number, number];
  exposureTime?: [number, number];
  iso?: number;
  dateTimeOriginal?: string;
  offsetTimeOriginal?: string;
  includeGps?: boolean;
  longitude?: number;
}

/** Build a real TIFF EXIF buffer (II or MM) with IFD0, Exif SubIFD, and optional GPS SubIFD. */
function buildTestExifTiff(opts: ExifFixtureOptions): Uint8Array {
  const little = opts.littleEndian ?? true;
  const bytes: number[] = [];
  const pushU16 = (val: number) => {
    if (little) {
      bytes.push(val & 0xff, (val >>> 8) & 0xff);
    } else {
      bytes.push((val >>> 8) & 0xff, val & 0xff);
    }
  };
  const pushU32 = (val: number) => {
    if (little) {
      bytes.push(val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff, (val >>> 24) & 0xff);
    } else {
      bytes.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
    }
  };

  interface PendingTag {
    tag: number;
    type: number;
    count: number;
    inlineOrData: Uint8Array;
  }

  const encodeAscii = (text: string): PendingTag["inlineOrData"] =>
    new TextEncoder().encode(`${text}\0`);
  const encodeShort = (val: number): Uint8Array => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, val, little);
    return b;
  };
  const encodeLong = (val: number): Uint8Array => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, val, little);
    return b;
  };
  const encodeRational = (num: number, den: number): Uint8Array => {
    const b = new Uint8Array(8);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, num, little);
    dv.setUint32(4, den, little);
    return b;
  };

  const subTags: PendingTag[] = [];
  if (opts.exposureTime) {
    subTags.push({
      tag: 0x829a,
      type: 5,
      count: 1,
      inlineOrData: encodeRational(opts.exposureTime[0], opts.exposureTime[1]),
    });
  }
  if (opts.fNumber) {
    subTags.push({
      tag: 0x829d,
      type: 5,
      count: 1,
      inlineOrData: encodeRational(opts.fNumber[0], opts.fNumber[1]),
    });
  }
  if (opts.iso !== undefined) {
    subTags.push({ tag: 0x8827, type: 3, count: 1, inlineOrData: encodeShort(opts.iso) });
  }
  if (opts.dateTimeOriginal) {
    const d = encodeAscii(opts.dateTimeOriginal);
    subTags.push({ tag: 0x9003, type: 2, count: d.length, inlineOrData: d });
  }
  if (opts.offsetTimeOriginal) {
    const d = encodeAscii(opts.offsetTimeOriginal);
    subTags.push({ tag: 0x9011, type: 2, count: d.length, inlineOrData: d });
  }
  if (opts.focalLength) {
    subTags.push({
      tag: 0x920a,
      type: 5,
      count: 1,
      inlineOrData: encodeRational(opts.focalLength[0], opts.focalLength[1]),
    });
  }
  if (opts.lens) {
    const d = encodeAscii(opts.lens);
    subTags.push({ tag: 0xa434, type: 2, count: d.length, inlineOrData: d });
  }

  const gpsTags: PendingTag[] = [];
  if (opts.includeGps) {
    const latRef = encodeAscii("N");
    gpsTags.push({ tag: 0x0001, type: 2, count: latRef.length, inlineOrData: latRef });
    const latVals = new Uint8Array(24);
    const dv = new DataView(latVals.buffer);
    dv.setUint32(0, 27, little);
    dv.setUint32(4, 1, little);
    dv.setUint32(8, 10, little);
    dv.setUint32(12, 1, little);
    dv.setUint32(16, 30, little);
    dv.setUint32(20, 1, little);
    gpsTags.push({ tag: 0x0002, type: 5, count: 3, inlineOrData: latVals });
    if (opts.longitude !== undefined) {
      gpsTags.push({ tag: 3, type: 2, count: 2, inlineOrData: encodeAscii("W") });
      const lonVals = new Uint8Array(24);
      lonVals.set(encodeRational(opts.longitude, 1));
      lonVals.set(encodeRational(15, 1), 8);
      lonVals.set(encodeRational(0, 1), 16);
      gpsTags.push({ tag: 4, type: 5, count: 3, inlineOrData: lonVals });
    }
  }

  const ifd0Tags: PendingTag[] = [];
  if (opts.make) {
    const d = encodeAscii(opts.make);
    ifd0Tags.push({ tag: 0x010f, type: 2, count: d.length, inlineOrData: d });
  }
  if (opts.model) {
    const d = encodeAscii(opts.model);
    ifd0Tags.push({ tag: 0x0110, type: 2, count: d.length, inlineOrData: d });
  }
  if (opts.orientation !== undefined) {
    ifd0Tags.push({ tag: 0x0112, type: 3, count: 1, inlineOrData: encodeShort(opts.orientation) });
  }

  // Header (8 bytes): "II" or "MM", 0x002a, IFD0 offset = 8.
  if (little) {
    bytes.push(0x49, 0x49);
  } else {
    bytes.push(0x4d, 0x4d);
  }
  pushU16(0x002a);
  pushU32(8);

  const hasSub = subTags.length > 0;
  const hasGps = gpsTags.length > 0;
  const ifd0EntryCount = ifd0Tags.length + (hasSub ? 1 : 0) + (hasGps ? 1 : 0);
  const ifd0Size = 2 + ifd0EntryCount * 12 + 4;
  let heapOffset = 8 + ifd0Size;

  const heapChunks: Uint8Array[] = [];
  const allocHeap = (data: Uint8Array): number => {
    const start = heapOffset;
    const paddedLen = data.length + (data.length % 2);
    const padded = new Uint8Array(paddedLen);
    padded.set(data, 0);
    heapChunks.push(padded);
    heapOffset += paddedLen;
    return start;
  };

  const writeIfd = (tags: PendingTag[]): Uint8Array => {
    const ifdStart = heapOffset;
    const ifdLen = 2 + tags.length * 12 + 4;
    heapOffset += ifdLen;
    const buf = new Uint8Array(ifdLen);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, tags.length, little);
    tags.forEach((t, idx) => {
      const base = 2 + idx * 12;
      dv.setUint16(base, t.tag, little);
      dv.setUint16(base + 2, t.type, little);
      dv.setUint32(base + 4, t.count, little);
      if (t.inlineOrData.length <= 4) {
        buf.set(t.inlineOrData, base + 8);
      } else {
        const ptr = allocHeap(t.inlineOrData);
        dv.setUint32(base + 8, ptr, little);
      }
    });
    // Reserved slot in heapChunks must stay aligned at ifdStart; return offset & buffer.
    void ifdStart;
    return buf;
  };

  // Resolve IFD0 external values first.
  const resolvedIfd0: Array<{ tag: number; type: number; count: number; raw4: Uint8Array }> = [];
  for (const t of ifd0Tags) {
    const raw4 = new Uint8Array(4);
    if (t.inlineOrData.length <= 4) {
      raw4.set(t.inlineOrData, 0);
    } else {
      const ptr = allocHeap(t.inlineOrData);
      new DataView(raw4.buffer).setUint32(0, ptr, little);
    }
    resolvedIfd0.push({ tag: t.tag, type: t.type, count: t.count, raw4 });
  }

  if (hasSub) {
    const subIfdOffset = heapOffset;
    const placeholderIndex = heapChunks.length;
    heapChunks.push(new Uint8Array(0));
    const subBuf = writeIfd(subTags);
    heapChunks[placeholderIndex] = subBuf;
    resolvedIfd0.push({
      tag: 0x8769,
      type: 4,
      count: 1,
      raw4: encodeLong(subIfdOffset),
    });
  }

  if (hasGps) {
    const gpsIfdOffset = heapOffset;
    const placeholderIndex = heapChunks.length;
    heapChunks.push(new Uint8Array(0));
    const gpsBuf = writeIfd(gpsTags);
    heapChunks[placeholderIndex] = gpsBuf;
    resolvedIfd0.push({
      tag: 0x8825,
      type: 4,
      count: 1,
      raw4: encodeLong(gpsIfdOffset),
    });
  }

  resolvedIfd0.sort((a, b) => a.tag - b.tag);
  pushU16(resolvedIfd0.length);
  for (const entry of resolvedIfd0) {
    pushU16(entry.tag);
    pushU16(entry.type);
    pushU32(entry.count);
    bytes.push(...entry.raw4);
  }
  pushU32(0); // next IFD = 0

  const head = new Uint8Array(bytes);
  let total = head.length;
  for (const c of heapChunks) total += c.length;
  const out = new Uint8Array(total);
  out.set(head, 0);
  let pos = head.length;
  for (const c of heapChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** Inject an `APP1` `Exif\0\0` segment into a valid JPEG. */
function injectJpegExif(jpeg: Uint8Array, exifTiff: Uint8Array): Uint8Array {
  const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"
  const segLen = 2 + exifHeader.length + exifTiff.length;
  const out = new Uint8Array(jpeg.length + 2 + segLen);
  out.set(jpeg.subarray(0, 2), 0);
  out[2] = 0xff;
  out[3] = 0xe1;
  out[4] = (segLen >>> 8) & 0xff;
  out[5] = segLen & 0xff;
  out.set(exifHeader, 6);
  out.set(exifTiff, 12);
  out.set(jpeg.subarray(2), 4 + segLen);
  return out;
}

describe("Image Handling", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seedSite(customDeps: Parameters<typeof createApp>[0] = {}, handle = "photos") {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient, ...customDeps });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    async function adminJson<T>(path: string, body?: Record<string, unknown>): Promise<T> {
      const res = await app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: body ? "POST" : "GET",
          headers: {
            Cookie: cookieHeader,
            ...(body ? { "X-CSRF-Token": csrfToken, "Content-Type": "application/json" } : {}),
            Accept: "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        testEnv,
      );
      expect(res.status).toBeLessThan(300);
      return (await res.json()) as T;
    }

    const { site } = await adminJson<{ site: { id: string; slug: string; siteUrl: string } }>(
      "/admin/sites",
      {
        name: "Photo Journal",
        handle,
        site_url: `https://${handle}.example.com`,
      },
    );

    const writeToken = (
      await adminJson<{ token: string }>("/admin/tokens", {
        name: "OutPost",
        scopes: "create update delete media read draft",
        site_id: site.id,
      })
    ).token;

    const readToken = (
      await adminJson<{ token: string }>("/admin/tokens", {
        name: "Astro Loader",
        scopes: "read",
        site_id: site.id,
      })
    ).token;

    async function uploadFile(file: File, bearer = writeToken): Promise<Response> {
      const fd = new FormData();
      fd.append("file", file);
      return app.fetch(
        new Request("http://localhost:8787/media", {
          method: "POST",
          headers: { Authorization: `Bearer ${bearer}` },
          body: fd,
        }),
        testEnv,
      );
    }

    return { app, site, cookieHeader, csrfToken, writeToken, readToken, uploadFile, adminJson };
  }

  describe("Maps.co", () => {
    beforeEach(async () => {
      await testEnv.DB.prepare(
        "UPDATE mapsco_usage SET requests = 0, next_ms = 0, active_site_id = NULL, dispatch_until_ms = 0",
      ).run();
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    const unconfigured = { ...testEnv, MAPS_CO_GEOCODE_KEY: undefined };
    const configured = { ...testEnv, MAPS_CO_GEOCODE_KEY: "synthetic-maps-key" };
    const location = {
      city: "Example Town",
      region: "Example Region",
      country: "Example Country",
      countryCode: "US",
      attribution: "© OpenStreetMap contributors",
    };
    const result = () =>
      Response.json({
        lat: "27.175",
        lon: "-80.25",
        display_name: "Private Address",
        address: {
          town: location.city,
          state: location.region,
          country: location.country,
          country_code: "us",
          road: "Private Road",
          postcode: "12345",
        },
      });

    async function setup(handle = "photos") {
      const notify = vi.fn(async () => {});
      const { app, site, cookieHeader, csrfToken, readToken, writeToken, adminJson } =
        await seedSite({ deployHook: { notify } }, handle);
      const path = `/admin/sites/${site.slug}/`;
      const admin = async (page: string, bindings: Bindings = configured) =>
        (
          await app.fetch(
            new Request(`http://localhost:8787${path}${page}/`, {
              headers: { Cookie: cookieHeader },
            }),
            bindings,
          )
        ).text();
      function toggle(on: boolean, revision: number, bindings: Bindings = configured) {
        return app.fetch(
          new Request(`http://localhost:8787${path}`, {
            method: "POST",
            headers: { Cookie: cookieHeader },
            body: new URLSearchParams({
              csrf_token: csrfToken,
              site_id: site.id,
              site_edit_revision: String(revision),
              location_lookup_present: "true",
              ...(on ? { location_lookup: "true" } : {}),
            }),
          }),
          bindings,
        );
      }
      async function startUpload(
        longitudes: (number | undefined)[],
        endpoint = "media",
        bindings: Bindings = configured,
      ) {
        const ctx = createExecutionContext();
        const form = new FormData();
        if (endpoint === "micropub") {
          form.append("h", "entry");
          form.append("category", "original-tag");
        }
        for (const longitude of longitudes) {
          const tiff = buildTestExifTiff({
            includeGps: true,
            longitude,
            littleEndian: endpoint === "media",
          });
          const bytes = injectJpegExif(sampleImageBytes("image/jpeg"), tiff);
          form.append(
            endpoint === "media" ? "file" : "photo",
            new File([bytes], "photo.jpg", { type: "image/jpeg" }),
          );
        }
        const response = await app.fetch(
          new Request(`http://localhost:8787/${endpoint}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${writeToken}` },
            body: form,
          }),
          bindings,
          ctx,
        );
        expect(response.status).toBe(201);
        return ctx;
      }
      async function upload(
        longitude?: number,
        endpoint = "media",
        bindings: Bindings = configured,
      ) {
        await waitOnExecutionContext(await startUpload([longitude], endpoint, bindings));
      }
      async function list() {
        const res = await app.fetch(
          new Request("http://localhost:8787/media?q=source&limit=10", {
            headers: { Authorization: `Bearer ${readToken}` },
          }),
          testEnv,
        );
        expect(res.status).toBe(200);
        return (await res.json<{ items: { location: unknown }[] }>()).items;
      }
      function backfill(
        options: {
          bindings?: Bindings;
          siteId?: string;
          csrf?: string;
          after?: number;
          partial?: boolean;
          json?: boolean;
          html?: boolean;
        } = {},
      ) {
        const fields = {
          csrf_token: options.csrf ?? csrfToken,
          site_id: options.siteId ?? site.id,
          after: String(options.after ?? 0),
          partial: options.partial ? "1" : "0",
        };
        return app.fetch(
          new Request(`http://localhost:8787${path}media/backfill-locations/`, {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              Accept: options.html ? "text/html" : "application/json",
              ...(options.json ? { "Content-Type": "Application/JSON; charset=utf-8" } : {}),
            },
            body: options.json ? JSON.stringify(fields) : new URLSearchParams(fields),
          }),
          options.bindings ?? configured,
        );
      }
      return { admin, toggle, startUpload, upload, list, notify, adminJson, path, backfill, site };
    }

    it("media/ISC-10 requires Site opt-in, a Worker secret, CSRF and the matching Site ID", async () => {
      const { admin, upload, toggle, backfill } = await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      await upload(80);
      expect((await admin("media")).includes("backfill-locations/"), "Site opted out").toBe(false);
      expect((await backfill()).status).toBe(409);
      expect((await toggle(true, 0)).status).toBe(303);
      expect((await admin("media", unconfigured)).includes("backfill-locations/"), "no key").toBe(
        false,
      );
      expect((await backfill({ bindings: unconfigured })).status).toBe(409);
      expect((await backfill({ csrf: "" })).status).toBe(403);
      expect((await backfill({ siteId: "replaced-site" })).status).toBe(409);
      expect(request).not.toHaveBeenCalled();
      expect((await backfill({ json: true })).status).toBe(200);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("media/ISC-10 backfills only this Site's missing locations from private and legacy originals", async () => {
      const { admin, upload, toggle, backfill, list, notify, adminJson, site, path } =
        await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      await upload(80);
      await upload();
      const other = await adminJson<{ site: { id: string } }>("/admin/sites", {
        name: "Other",
        handle: "other",
        site_url: "https://other.example.org",
      });
      const legacy = injectJpegExif(
        sampleImageBytes("image/jpeg"),
        buildTestExifTiff({
          includeGps: true,
          longitude: 81,
        }),
      );
      for (const id of [site.id, other.site.id]) {
        const key = `${id}/2026/11/abcdef012345-legacy.jpg`;
        await testEnv.MEDIA.put(key, legacy);
        await testEnv.DB.prepare(`INSERT INTO media_assets
          (id, site_id, sha256, r2_key, filename, content_type, size_bytes, created_at)
          VALUES (?, ?, 'legacy', ?, 'legacy.jpg', 'image/jpeg', ?, '2026-11-01T00:00:00Z')`)
          .bind(`legacy-${id}`, id, key, legacy.byteLength)
          .run();
      }
      expect((await toggle(true, 0)).status).toBe(303);
      const page = await admin("media");
      expect(page).toContain(`action="${path}media/backfill-locations/"`);
      expect(page).toContain("Backfill Locations");
      expect(page).toContain("Backfill WebP &amp; EXIF");
      const response = await backfill();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        processed: 2,
        skipped: 1,
        failed: 0,
        status: "complete",
      });
      expect((await list()).map((item) => item.location)).toEqual([null, location, location]);
      expect(
        await testEnv.DB.prepare("SELECT location_json FROM media_assets WHERE site_id = ?")
          .bind(other.site.id)
          .first("location_json"),
      ).toBeNull();
      const retry = await backfill({ html: true });
      expect(retry.status).toBe(303);
      expect(retry.headers.get("Location")).toBe(`${path}media/`);
      expect(savedNotice(retry).get("notice")).toBe("locations_complete");
      expect(request).toHaveBeenCalledTimes(2);
      expect(notify).not.toHaveBeenCalled();
    });

    it("media/ISC-10 pauses on 429, resumes at the refused photo and keeps previous results", async () => {
      const { upload, toggle, backfill, list } = await setup();
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(result())
        .mockResolvedValueOnce(new Response("private provider error", { status: 429 }))
        .mockImplementation(async () => result());
      vi.stubGlobal("fetch", request);
      await upload(80);
      await upload(81);
      await upload(82);
      await toggle(true, 0);
      const paused = await backfill({ html: true });
      const saved = savedNotice(paused);
      expect(saved.get("notice")).toBe("locations_throttled");
      expect(request).toHaveBeenCalledTimes(2);
      expect((await list()).map((item) => item.location)).toEqual([null, null, location]);
      expect(await (await backfill()).json()).toMatchObject({ status: "throttled" });
      expect(request).toHaveBeenCalledTimes(2);
      await testEnv.DB.prepare("UPDATE mapsco_usage SET next_ms = 0").run();
      const resumed = await backfill({ after: Number(saved.get("after")) });
      expect(await resumed.json()).toMatchObject({ processed: 2, status: "complete" });
      expect(
        request.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("lon")),
      ).toEqual(["-80.25", "-81.25", "-81.25", "-82.25"]);
      expect((await list()).map((item) => item.location)).toEqual([location, location, location]);
    });

    it("media/ISC-10 honors Retry-After across Sites and preserves failures through a throttled resume", async () => {
      const { upload, toggle, backfill, list, path } = await setup();
      const other = await setup("other");
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response("private provider error", { status: 403 }))
        .mockResolvedValueOnce(
          new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
        )
        .mockImplementation(async () => result());
      vi.stubGlobal("fetch", request);
      await upload(80);
      await upload(81);
      await toggle(true, 0);
      await other.toggle(true, 0);
      const start = Date.now();
      const params = savedNotice(await backfill());
      expect(params.get("notice")).toBe("locations_throttled");
      expect(params.get("partial")).toBe("1");
      expect(
        await testEnv.DB.prepare("SELECT next_ms FROM mapsco_usage").first("next_ms"),
      ).toBeGreaterThanOrEqual(start + 120_000);
      await other.upload(82);
      expect(request).toHaveBeenCalledTimes(2);
      await testEnv.DB.prepare("UPDATE mapsco_usage SET next_ms = 0").run();
      const resumed = await backfill({
        html: true,
        after: Number(params.get("after")),
        partial: params.get("partial") === "1",
      });
      expect(resumed.headers.get("Location")).toBe(`${path}media/`);
      expect(savedNotice(resumed).get("notice")).toBe("locations_partial");
      expect((await list()).map((item) => item.location)).toEqual([location, null]);
      expect(await (await backfill()).json()).toMatchObject({ processed: 1, partial: false });
    });

    it("media/ISC-10 keeps earlier failures across ordinary HTML batch redirects", async () => {
      const { upload, toggle, backfill, path } = await setup();
      vi.stubGlobal(
        "fetch",
        vi
          .fn<typeof fetch>()
          .mockRejectedValueOnce(new Error("private error"))
          .mockImplementation(async () => result()),
      );
      await upload(80);
      for (let i = 0; i < 7; i++) await upload(181 + i);
      await upload(81);
      await toggle(true, 0);
      const first = await backfill({ html: true });
      const params = savedNotice(first);
      expect(params.get("notice")).toBe("locations_more");
      expect(params.get("partial")).toBe("1");
      const last = await backfill({
        html: true,
        after: Number(params.get("after")),
        partial: params.get("partial") === "1",
      });
      expect(last.headers.get("Location")).toBe(`${path}media/`);
      expect(savedNotice(last).get("notice")).toBe("locations_partial");
    });

    it("media/ISC-10 shares free-plan pacing between uploads and backfills at 25,000 requests", async () => {
      const { upload, toggle, backfill } = await setup();
      const times: number[] = [];
      vi.stubGlobal("fetch", async () => {
        times.push(Date.now());
        return result();
      });
      await upload(80);
      await toggle(true, 0);
      await testEnv.DB.prepare("UPDATE mapsco_usage SET requests = 24998").run();
      await upload(81);
      await backfill();
      await upload(82);
      expect(times).toHaveLength(3);
      expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(200);
      expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(1000);
      expect(await testEnv.DB.prepare("SELECT requests FROM mapsco_usage").first("requests")).toBe(
        25001,
      );
    });

    it("media/ISC-10 continues past a batch of untagged images without skipping rows", async () => {
      const { upload, toggle, backfill, list } = await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      await upload(80);
      for (let i = 0; i < 7; i++) await upload(181 + i);
      await upload(81);
      await toggle(true, 0);
      const batch = await (await backfill()).json<{ next: number }>();
      expect(batch).toMatchObject({ processed: 1, skipped: 7, status: "more" });
      const last = await backfill({ after: batch.next });
      expect(await last.json()).toMatchObject({ processed: 1, status: "complete" });
      expect((await list()).filter((item) => item.location)).toHaveLength(2);
      expect(request).toHaveBeenCalledTimes(2);
    });

    it("media/ISC-5 defaults off and skips missing keys, partial GPS, invalid coordinates and duplicates", async () => {
      const { admin, toggle, upload, list } = await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      const edit = await admin("edit");
      expect(edit).toContain('name="location_lookup"');
      expect(edit).not.toMatch(/name="location_lookup"[^>]*checked/);
      expect(edit).not.toContain(configured.MAPS_CO_GEOCODE_KEY);
      expect(await admin("edit", unconfigured)).toContain("no Maps.co API key");
      expect((await toggle(true, 0, unconfigured)).status).toBe(400);
      await upload(75);
      expect((await toggle(true, 0)).status).toBe(303);
      await upload(76, "media", unconfigured);
      await upload();
      await upload(181);
      await upload(75);
      expect(request).not.toHaveBeenCalled();
      expect(await list()).toHaveLength(4);
    });

    it.each(["media", "micropub"])(
      "media/ISC-5 and media/ISC-13: /%s completes before Maps.co and saves only coarse places",
      async (endpoint) => {
        const { admin, toggle, startUpload, list, notify, adminJson, path } = await setup();
        await adminJson(path, { deploy_webhook_url: "https://build.example.org/deploy" });
        expect((await toggle(true, 1)).status).toBe(303);
        let resolve!: (response: Response) => void;
        const delayed = new Promise<Response>((done) => {
          resolve = done;
        });
        const request = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => delayed);
        vi.stubGlobal("fetch", request);
        const ctx = await startUpload([80], endpoint);
        expect((await list())[0]?.location).toBeNull();
        resolve(result());
        await waitOnExecutionContext(ctx);
        expect(request).toHaveBeenCalledTimes(1);
        const [input, init] = request.mock.calls[0]!;
        const url = new URL(String(input));
        expect(url.origin + url.pathname).toBe("https://geocode.maps.co/reverse");
        expect(Number(url.searchParams.get("lat"))).toBeCloseTo(27.175);
        expect(url.searchParams.get("lon")).toBe("-80.25");
        expect(url.href).not.toContain(configured.MAPS_CO_GEOCODE_KEY);
        expect(init?.redirect).toBe("manual");
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          `Bearer ${configured.MAPS_CO_GEOCODE_KEY}`,
        );
        const row = await testEnv.DB.prepare(
          "SELECT location_json, exif_json FROM media_assets",
        ).first<{ location_json: string; exif_json: string }>();
        expect(JSON.parse(row!.location_json)).toEqual(location);
        expect(JSON.parse(row!.exif_json)).toEqual({});
        const items = await list();
        expect(items[0]?.location).toEqual(location);
        const html = await admin("media");
        expect(html).toContain("Example Town, Example Region, Example Country");
        expect(html).toContain(location.attribution);
        expect(JSON.stringify([items, html])).not.toMatch(
          /27\.175|-80\.25|Private Address|Private Road|synthetic-maps-key/,
        );
        expect(notify).toHaveBeenCalledTimes(endpoint === "micropub" ? 1 : 0);
        if (endpoint === "micropub") {
          expect(await testEnv.DB.prepare("SELECT tags_json FROM posts").first("tags_json")).toBe(
            '["original-tag"]',
          );
        }
      },
    );

    it("media/ISC-6 stops new requests after opt-out and keeps saved locations visible", async () => {
      const { admin, toggle, upload, list } = await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      expect((await toggle(true, 0)).status).toBe(303);
      await upload(80);
      expect((await toggle(false, 1)).status).toBe(303);
      expect((await toggle(true, 1)).status).toBe(409);
      await upload(81);
      expect(request).toHaveBeenCalledTimes(1);
      expect((await list()).map((item) => item.location)).toEqual([null, location]);
      expect(await admin("media")).toContain(location.attribution);
    });

    it("media/ISC-6 rechecks consent when opt-out lands between reservation and dispatch", async () => {
      const { toggle, upload, list } = await setup();
      const request = vi.fn(async () => result());
      vi.stubGlobal("fetch", request);
      await toggle(true, 0);
      await testEnv.DB.prepare(`CREATE TRIGGER disable_after_claim AFTER UPDATE OF requests ON mapsco_usage
        BEGIN UPDATE sites SET location_lookup = 0 WHERE id = NEW.active_site_id; END`).run();
      try {
        await upload(80);
        expect(request).not.toHaveBeenCalled();
        expect((await list())[0]?.location).toBeNull();
      } finally {
        await testEnv.DB.prepare("DROP TRIGGER disable_after_claim").run();
      }
    });

    it("media/ISC-6 drops an in-flight result and skips queued photos after opt-out", async () => {
      const { toggle, startUpload, list } = await setup();
      expect((await toggle(true, 0)).status).toBe(303);
      let resolve!: (response: Response) => void;
      const delayed = new Promise<Response>((done) => {
        resolve = done;
      });
      const request = vi.fn(() => delayed);
      vi.stubGlobal("fetch", request);
      const ctx = await startUpload([80, 81], "micropub");
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      const dispatchUntil = await testEnv.DB.prepare(
        "SELECT dispatch_until_ms FROM mapsco_usage",
      ).first<number>("dispatch_until_ms");
      expect((await toggle(false, 1)).status).toBe(303);
      expect(Date.now()).toBeGreaterThanOrEqual(dispatchUntil!);
      resolve(result());
      await waitOnExecutionContext(ctx);
      expect(request).toHaveBeenCalledTimes(1);
      expect((await list()).map((item) => item.location)).toEqual([null, null]);
    });

    it("media/ISC-5 keeps uploads and posts successful on throttling, transport and response errors", async () => {
      const { toggle, startUpload, upload, list } = await setup();
      const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 429 }))
        .mockRejectedValueOnce(
          new Error("https://geocode.maps.co/reverse?lat=27.175&lon=-80.25 synthetic-maps-key"),
        )
        .mockResolvedValueOnce(Response.redirect("https://redirect.example.org/"))
        .mockResolvedValueOnce(Response.json({ address: { street: "Private" } }));
      vi.stubGlobal("fetch", request);
      expect((await toggle(true, 0)).status).toBe(303);
      await waitOnExecutionContext(await startUpload([77, 78], "micropub"));
      expect(request).toHaveBeenCalledTimes(1);
      await testEnv.DB.prepare("UPDATE mapsco_usage SET next_ms = 0").run();
      await upload(79, "micropub");
      await upload(80);
      await upload(81);
      expect(request).toHaveBeenCalledTimes(4);
      expect(warnings.mock.calls.map(([, details]) => details)).toEqual([
        { reason: "provider", status: 429 },
        { reason: "transport" },
        { reason: "provider", status: 302 },
        { reason: "invalid_response" },
      ]);
      expect(JSON.stringify(warnings.mock.calls)).not.toMatch(
        /27\.175|-80\.25|geocode\.maps\.co|Private|synthetic-maps-key/,
      );
      expect((await list()).map((item) => item.location)).toEqual([null, null, null, null, null]);
    });
  });

  it("media/ISC-1 & media/ISC-2: generates 480/960/1200/1600 WebP variants up front without upscaling, strips EXIF/GPS, deduplicates by SHA-256, and keeps originals private", async () => {
    const { app, site, writeToken, readToken, uploadFile } = await seedSite();

    // Coded 2400x1800 with EXIF Orientation=6 (90 CW) + GPS -> upright is 1800x2400!
    const exifTiff = buildTestExifTiff({
      orientation: 6,
      make: "FUJIFILM",
      model: "X-T5",
      lens: "XF35mmF2 R WR",
      focalLength: [35, 1],
      fNumber: [28, 10],
      exposureTime: [1, 250],
      iso: 400,
      dateTimeOriginal: "2026:11:15 09:00:00",
      offsetTimeOriginal: "+05:30",
      includeGps: true,
    });
    const largeRotatedPng = buildSolidPngBytes({
      width: 2400,
      height: 1800,
      exifTiff,
      seed: "agra-morning",
    });

    const res = await uploadFile(
      new File([largeRotatedPng], "Agra Morning.PNG", { type: "image/png" }),
    );
    expect(res.status).toBe(201);
    const defaultUrl = res.headers.get("location")!;
    expect(defaultUrl).toMatch(
      new RegExp(
        `^http://localhost:8787/media-files/${site.id}/\\d{4}/\\d{2}/[0-9a-f]{12}-agra-morning-[0-9a-f]{8}-w960\\.webp$`,
      ),
    );

    // Repeat upload with same original bytes deduplicates to the exact same default WebP URL.
    const dupRes = await uploadFile(
      new File([largeRotatedPng], "duplicate-name.png", { type: "image/png" }),
    );
    expect(dupRes.status).toBe(201);
    expect(dupRes.headers.get("location")).toBe(defaultUrl);

    // Check D1 row for private original key and all four WebP variants.
    const dbRow = await testEnv.DB.prepare(
      "SELECT r2_key, original_r2_key, width, height, variants_json FROM media_assets WHERE site_id = ?",
    )
      .bind(site.id)
      .first<{
        r2_key: string;
        original_r2_key: string;
        width: number;
        height: number;
        variants_json: string;
      }>();
    expect(dbRow).not.toBeNull();
    expect(dbRow!.original_r2_key).toMatch(
      new RegExp(
        `^originals/${site.id}/\\d{4}/\\d{2}/[0-9a-f]{12}-[0-9a-f]{16}-agra-morning\\.png$`,
      ),
    );
    expect(dbRow!.width).toBe(1800);
    expect(dbRow!.height).toBe(2400);

    // Original exists ONLY in the dedicated private MEDIA_ORIGINALS bucket — NEVER in public MEDIA!
    const storedOriginal = await testEnv.MEDIA_ORIGINALS.get(dbRow!.original_r2_key);
    expect(storedOriginal).not.toBeNull();
    expect(storedOriginal!.size).toBe(largeRotatedPng.byteLength);
    expect(await testEnv.MEDIA.head(dbRow!.original_r2_key)).toBeNull();
    expect((await testEnv.MEDIA.list({ prefix: "originals/" })).objects).toHaveLength(0);

    const privateAttempt = await app.fetch(
      new Request(`http://localhost:8787/media-files/${dbRow!.original_r2_key}`),
      testEnv,
    );
    expect(privateAttempt.status).toBe(404);
    const encodedPrivateAttempt = await app.fetch(
      new Request(
        `http://localhost:8787/media-files/${encodeURIComponent(dbRow!.original_r2_key)}`,
      ),
      testEnv,
    );
    expect(encodedPrivateAttempt.status).toBe(404);

    // All four public WebP variants resolve over GET /media-files/*, have upright aspect ratio, and zero EXIF/XMP.
    const listRes = await app.fetch(
      new Request("http://localhost:8787/media?q=source", {
        headers: { Authorization: `Bearer ${readToken}` },
      }),
      testEnv,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      items: Array<{
        url: string;
        width: number;
        height: number;
        variants: Record<string, { url: string; width: number; height: number }>;
      }>;
    };
    const item = listJson.items[0]!;
    expect(item.url).toBe(defaultUrl);
    expect(item.variants["480"]).toMatchObject({ width: 480, height: 640 });
    expect(item.variants["960"]).toMatchObject({ url: defaultUrl, width: 960, height: 1280 });
    expect(item.variants["1200"]).toMatchObject({ width: 1200, height: 1600 });
    expect(item.variants["1600"]).toMatchObject({ width: 1600, height: 2133 });

    for (const tier of ["480", "960", "1200", "1600"] as const) {
      const variantRes = await app.fetch(new Request(item.variants[tier]!.url), testEnv);
      expect(variantRes.status).toBe(200);
      expect(variantRes.headers.get("content-type")).toBe("image/webp");
      const webpBytes = new Uint8Array(await variantRes.arrayBuffer());
      expect(hasEmbeddedExifOrXmp(webpBytes)).toBe(false);
    }

    // Narrower 800x600 image via multipart POST /micropub is never upscaled beyond 800 px.
    const mediumPng = buildSolidPngBytes({ width: 800, height: 600, seed: "medium-800" });
    const mpForm = new FormData();
    mpForm.append("h", "entry");
    mpForm.append("content", "Medium embed");
    mpForm.append("photo", new File([mediumPng], "medium.png", { type: "image/png" }));
    const mpRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${writeToken}` },
        body: mpForm,
      }),
      testEnv,
    );
    expect(mpRes.status).toBe(201);

    const listAfterMp = (await (
      await app.fetch(
        new Request("http://localhost:8787/media?q=source", {
          headers: { Authorization: `Bearer ${readToken}` },
        }),
        testEnv,
      )
    ).json()) as typeof listJson;
    const mediumItem = listAfterMp.items[0]!;
    expect(mediumItem.width).toBe(800);
    expect(mediumItem.height).toBe(600);
    expect(mediumItem.variants["480"]).toMatchObject({ width: 480, height: 360 });
    expect(mediumItem.variants["960"]).toMatchObject({ width: 800, height: 600 });
    expect(mediumItem.variants["1200"]).toBeUndefined();
    expect(mediumItem.variants["1600"]).toBeUndefined();

    // Pre-existing legacy key in R2 continues to resolve over GET /media-files/*.
    const legacyKey = `${site.id}/2026/11/0123456789ab-legacy-photo.jpg`;
    const legacyBytes = sampleImageBytes("image/jpeg", "legacy");
    await testEnv.MEDIA.put(legacyKey, legacyBytes, {
      httpMetadata: { contentType: "image/jpeg" },
    });
    const legacyRes = await app.fetch(
      new Request(`http://localhost:8787/media-files/${legacyKey}`),
      testEnv,
    );
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.headers.get("content-type")).toBe("image/jpeg");

    // Verify stripWebpMetadataChunks also strips injected EXIF/XMP chunks and VP8X bits.
    const cleanSampleWebp = sampleImageBytes("image/webp", "clean");
    const exifChunk = new Uint8Array([
      0x45, 0x58, 0x49, 0x46, 0x06, 0x00, 0x00, 0x00, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    ]);
    const withExifWebp = new Uint8Array(cleanSampleWebp.length + exifChunk.length);
    withExifWebp.set(cleanSampleWebp, 0);
    withExifWebp.set(exifChunk, cleanSampleWebp.length);
    new DataView(withExifWebp.buffer).setUint32(
      4,
      new DataView(cleanSampleWebp.buffer).getUint32(4, true) + exifChunk.length,
      true,
    );
    expect(hasEmbeddedExifOrXmp(withExifWebp)).toBe(true);
    const stripped = stripWebpMetadataChunks(withExifWebp);
    expect(hasEmbeddedExifOrXmp(stripped)).toBe(false);
  });

  describe.each(["before", "after"] as const)(
    "when the Images binding reports sizes %s rotation",
    (when) => {
      it.each([
        { shape: "rotated portrait", coded: [1800, 1350], orientation: 6, shown: [1350, 1800] },
        { shape: "rotated landscape", coded: [1350, 1800], orientation: 8, shown: [1800, 1350] },
        { shape: "landscape", coded: [1800, 1350], orientation: 1, shown: [1800, 1350] },
        { shape: "rotated square", coded: [1300, 1300], orientation: 6, shown: [1300, 1300] },
      ] as const)(
        "stores the displayed size of a $shape photo, and backfill corrects a swapped one",
        async ({ shape, coded, orientation, shown }) => {
          const original = buildSolidPngBytes({
            width: coded[0],
            height: coded[1],
            exifTiff: buildTestExifTiff({ orientation }),
            seed: `${when}-${shape}`,
          });
          const { app, site, cookieHeader, csrfToken, uploadFile } = await seedSite({
            createImageProcessor: (images) => {
              const real = new CloudflareImageProcessor(images);
              return {
                inspect: async (bytes) => {
                  const info = await real.inspect(bytes);
                  const [width, height] = when === "before" ? coded : shown;
                  return bytes.length === original.length ? { ...info, width, height } : info;
                },
                toWebpVariant: (bytes, options) => real.toWebpVariant(bytes, options),
              };
            },
          });
          const size = () =>
            testEnv.DB.prepare("SELECT width, height, variants_json FROM media_assets").first<{
              width: number;
              height: number;
              variants_json: string;
            }>();
          expect(
            (await uploadFile(new File([original], "phone.png", { type: "image/png" }))).status,
          ).toBe(201);
          const stored = await size();
          expect([stored!.width, stored!.height]).toEqual(shown);

          await testEnv.DB.prepare("UPDATE media_assets SET width = height, height = width").run();
          const backfill = async () => {
            const res = await app.fetch(
              new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
                method: "POST",
                headers: { Cookie: cookieHeader, Accept: "application/json" },
                body: new URLSearchParams({ csrf_token: csrfToken, site_id: site.id }),
              }),
              testEnv,
            );
            return res.json();
          };
          const square = shown[0] === shown[1];
          expect(await backfill()).toMatchObject({
            processed: square ? 0 : 1,
            skipped: square ? 1 : 0,
            failed: 0,
          });
          expect(await size()).toEqual(stored);
          expect(await backfill()).toMatchObject({ processed: 0, skipped: 1 });
        },
      );
    },
  );

  it("backfills in batches that report progress and pass over failures", async () => {
    const { app, site, cookieHeader, csrfToken, uploadFile } = await seedSite();
    for (let i = 0; i < 8; i++) {
      const png = buildSolidPngBytes({ width: 20, height: 10, seed: `batch-${i}` });
      await uploadFile(new File([png], `${i}.png`, { type: "image/png" }));
    }
    const rows = await testEnv.DB.prepare(
      "SELECT id, original_r2_key FROM media_assets ORDER BY created_at, rowid",
    ).all<{ id: string; original_r2_key: string }>();
    const ids = rows.results.map((row) => row.id);
    // Photo 0 is up to date, photo 1 has lost its original, and the rest need work.
    await testEnv.DB.prepare("UPDATE media_assets SET exif_json = NULL WHERE id <> ?")
      .bind(ids[0])
      .run();
    await testEnv.MEDIA_ORIGINALS.delete(rows.results[1]!.original_r2_key);
    const batch = async (after: string) => {
      const res = await app.fetch(
        new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
          method: "POST",
          headers: { Cookie: cookieHeader, Accept: "application/json" },
          body: new URLSearchParams({
            csrf_token: csrfToken,
            site_id: site.id,
            batch: "1",
            after,
          }),
        }),
        testEnv,
      );
      return res.json();
    };
    expect(await batch("")).toMatchObject({
      total: 8,
      processed: 2,
      skipped: 1,
      failed: 1,
      checked: 4,
      next: ids[3],
    });
    expect(await batch(ids[3]!)).toMatchObject({ processed: 3, checked: 7, next: ids[6] });
    expect(await batch(ids[6]!)).toMatchObject({ processed: 1, checked: 8, next: null });
    expect(await batch("")).toMatchObject({ processed: 0, skipped: 7, failed: 1, next: null });
  });

  it("media/ISC-3: fails cleanly without exposing raw original when default 960 px variant fails, and succeeds when 480 or 1600 fails", async () => {
    let failWidths = new Set<number>([960]);
    const { site, readToken, uploadFile, app } = await seedSite({
      createImageProcessor: (images) => {
        const real = new CloudflareImageProcessor(images);
        const wrapper: ImageProcessor = {
          inspect: (bytes) => real.inspect(bytes),
          toWebpVariant: async (bytes, options) => {
            if (failWidths.has(options.maxWidth)) {
              throw new Error(`Simulated transform failure at ${options.maxWidth}px`);
            }
            return real.toWebpVariant(bytes, options);
          },
        };
        return wrapper;
      },
    });

    const bigPng = buildSolidPngBytes({ width: 2000, height: 1500, seed: "isc3-fail-default" });
    const failDefaultRes = await uploadFile(
      new File([bigPng], "fail-default.png", { type: "image/png" }),
    );
    expect(failDefaultRes.status).toBe(502);
    const errBody = (await failDefaultRes.json()) as { error: string };
    expect(errBody.error).toBe("media_processing_failed");

    // Nothing was written to D1 or R2 when default generation failed.
    const countRow = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM media_assets WHERE site_id = ?",
    )
      .bind(site.id)
      .first<{ count: number }>();
    expect(Number(countRow?.count)).toBe(0);
    const r2Objects = await testEnv.MEDIA_ORIGINALS.list({ prefix: `originals/${site.id}/` });
    expect(r2Objects.objects).toHaveLength(0);
    const publicObjects = await testEnv.MEDIA.list({ prefix: `${site.id}/` });
    expect(publicObjects.objects).toHaveLength(0);

    // Now allow 960 + 480 to succeed while 1600 fails: upload succeeds with 480 and 960 variants.
    failWidths = new Set<number>([1600]);
    const partialPng = buildSolidPngBytes({ width: 2000, height: 1500, seed: "isc3-partial-ok" });
    const partialRes = await uploadFile(
      new File([partialPng], "partial-ok.png", { type: "image/png" }),
    );
    expect(partialRes.status).toBe(201);

    const listJson = (await (
      await app.fetch(
        new Request("http://localhost:8787/media?q=source", {
          headers: { Authorization: `Bearer ${readToken}` },
        }),
        testEnv,
      )
    ).json()) as {
      items: Array<{ variants: Record<string, { width: number; height: number }> }>;
    };
    expect(listJson.items[0]!.variants["480"]).toMatchObject({ width: 480, height: 360 });
    expect(listJson.items[0]!.variants["960"]).toMatchObject({ width: 960, height: 720 });
    expect(listJson.items[0]!.variants["1600"]).toBeUndefined();
  });

  it("media/ISC-1 & media/ISC-3: a failing concurrent duplicate upload cannot delete the winning upload's R2 objects", async () => {
    const { app, site, writeToken, uploadFile } = await seedSite();

    const sharedPng = buildSolidPngBytes({ width: 1200, height: 900, seed: "concurrent-safe" });

    // Upload 1 succeeds and commits its unique variant + original keys.
    const firstRes = await uploadFile(new File([sharedPng], "shared.png", { type: "image/png" }));
    expect(firstRes.status).toBe(201);
    const winnerUrl = firstRes.headers.get("location")!;
    const winnerRow = await testEnv.DB.prepare(
      "SELECT r2_key, original_r2_key FROM media_assets WHERE site_id = ?",
    )
      .bind(site.id)
      .first<{ r2_key: string; original_r2_key: string }>();
    expect(winnerRow).not.toBeNull();

    // Simulate a concurrent request that missed findBySha256 and fails partway through R2 writes.
    const deletedMediaKeys: string[] = [];
    const deletedOriginalKeys: string[] = [];
    const racingApp = createApp({
      createMediaStore: (bucket) => {
        const inner = new R2MediaStore(bucket);
        let puts = 0;
        return {
          get: (key) => inner.get(key),
          putStream: (key, chunks, type) => inner.putStream(key, chunks, type),
          size: (key) => inner.size(key),
          delete: async (key) => {
            deletedMediaKeys.push(key);
            await inner.delete(key);
          },
          put: async (key, bytes, contentType) => {
            puts++;
            if (puts === 2) throw new Error("Simulated R2 write failure mid-upload");
            return inner.put(key, bytes, contentType);
          },
        };
      },
      createOriginalsStore: (bucket) => {
        const inner = new R2MediaStore(bucket);
        return {
          put: (key, bytes, contentType) => inner.put(key, bytes, contentType),
          get: (key) => inner.get(key),
          putStream: (key, chunks, type) => inner.putStream(key, chunks, type),
          size: (key) => inner.size(key),
          delete: async (key) => {
            deletedOriginalKeys.push(key);
            await inner.delete(key);
          },
        };
      },
      createRepos: (db) => {
        const real = new D1MediaRepository(db);
        let lookups = 0;
        return {
          media: {
            findById: (id) => real.findById(id),
            markDeleting: (sId, id) => real.markDeleting(sId, id),
            delete: (sId, id) => real.delete(sId, id),
            findBySha256: async (sId, sha) => {
              lookups++;
              // First lookup simulates concurrent miss before upload 1 committed.
              if (lookups === 1) return null;
              return real.findBySha256(sId, sha);
            },
            create: (input) => real.create(input),
            list: (sId, opts) => real.list(sId, opts),
            listAllBySite: (sId) => real.listAllBySite(sId),
            updateEnrichment: (id, patch) => real.updateEnrichment(id, patch),
            setRights: (siteId, id, rights) => real.setRights(siteId, id, rights),
          },
        };
      },
    });

    const fd = new FormData();
    fd.append("file", new File([sharedPng], "shared.png", { type: "image/png" }));
    const failingRes = await racingApp.fetch(
      new Request("http://localhost:8787/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${writeToken}` },
        body: fd,
      }),
      testEnv,
    );
    expect(failingRes.status).toBe(500);

    // Failing attempt cleaned up only its own keys, leaving the winning upload's objects intact.
    expect(deletedMediaKeys).toHaveLength(1);
    expect(deletedOriginalKeys).toHaveLength(1);
    expect(deletedMediaKeys[0]).not.toBe(winnerRow!.r2_key);
    expect(deletedOriginalKeys[0]).not.toBe(winnerRow!.original_r2_key);
    expect(await testEnv.MEDIA.head(winnerRow!.r2_key)).not.toBeNull();
    expect(await testEnv.MEDIA_ORIGINALS.head(winnerRow!.original_r2_key)).not.toBeNull();
    expect((await app.fetch(new Request(winnerUrl), testEnv)).status).toBe(200);
  });

  it("media/ISC-4, media/ISC-7, media/ISC-8: extracts camera EXIF and capture-local time (with or without offset) and exposes details on GET /media?q=source and /admin", async () => {
    const { app, site, cookieHeader, writeToken, readToken, uploadFile } = await seedSite();

    // 1. JPEG with big-endian ("MM") EXIF + timezone offset +05:30.
    const mmExif = buildTestExifTiff({
      littleEndian: false,
      orientation: 6,
      make: "Canon",
      model: "Canon EOS R5",
      lens: "RF50mm F1.2 L USM",
      focalLength: [50, 1],
      fNumber: [12, 10],
      exposureTime: [1, 500],
      iso: 160,
      dateTimeOriginal: "2026:10:04 07:45:12",
      offsetTimeOriginal: "+05:30",
    });
    const jpegWithOffset = injectJpegExif(sampleImageBytes("image/jpeg", "canon-r5"), mmExif);
    expect(extractExifFromBytes(jpegWithOffset)).toEqual({
      orientation: 6,
      exif: {
        make: "Canon",
        model: "Canon EOS R5",
        lens: "RF50mm F1.2 L USM",
        focalLengthMm: 50,
        aperture: 1.2,
        shutterSpeed: "1/500",
        iso: 160,
        capturedAt: "2026-10-04T07:45:12",
        tzOffset: "+05:30",
      },
    });

    // 2. JPEG without OffsetTimeOriginal must preserve wall-clock time without inventing UTC.
    const noOffsetExif = buildTestExifTiff({
      littleEndian: true,
      make: "RICOH IMAGING",
      model: "RICOH GR IIIx",
      focalLength: [261, 10],
      fNumber: [28, 10],
      exposureTime: [2, 1],
      iso: 800,
      dateTimeOriginal: "2026:08:21 21:15:00",
    });
    const jpegNoOffset = injectJpegExif(sampleImageBytes("image/jpeg", "ricoh-gr"), noOffsetExif);

    const res1 = await uploadFile(
      new File([jpegWithOffset], "taj-sunrise.jpg", { type: "image/jpeg" }),
    );
    expect(res1.status).toBe(201);
    const url1 = res1.headers.get("location")!;

    const res2 = await uploadFile(
      new File([jpegNoOffset], "night-street.jpg", { type: "image/jpeg" }),
    );
    expect(res2.status).toBe(201);

    // Publish a Photo post referencing url1 and verify GET /micropub?q=source stays standard mf2.
    const postRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${writeToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: {
            photo: [{ value: url1, alt: "Taj Mahal at dawn" }],
            content: ["Early light"],
          },
        }),
      }),
      testEnv,
    );
    expect(postRes.status).toBe(201);
    const postSourceRes = await app.fetch(
      new Request(
        `http://localhost:8787/micropub?q=source&url=${encodeURIComponent(postRes.headers.get("location")!)}`,
        { headers: { Authorization: `Bearer ${readToken}` } },
      ),
      testEnv,
    );
    expect(postSourceRes.status).toBe(200);
    const postEntry = (await postSourceRes.json()) as {
      type: string[];
      properties: Record<string, unknown>;
    };
    expect(postEntry.type).toEqual(["h-entry"]);
    expect(postEntry.properties.exif).toBeUndefined();
    expect(postEntry.properties.photo).toEqual([{ value: url1, alt: "Taj Mahal at dawn" }]);

    // Verify GET /media?q=source with read-only token exposes dimensions, variants, and EXIF.
    const mediaListRes = await app.fetch(
      new Request("http://localhost:8787/media?q=source", {
        headers: { Authorization: `Bearer ${readToken}` },
      }),
      testEnv,
    );
    expect(mediaListRes.status).toBe(200);
    const mediaList = (await mediaListRes.json()) as {
      items: Array<{
        name: string;
        width: number;
        height: number;
        variants: Record<string, { url: string; width: number; height: number }>;
        exif: Record<string, unknown>;
      }>;
    };
    expect(mediaList.items).toHaveLength(2);
    expect(mediaList.items[0]!.name).toBe("night-street.jpg");
    expect(mediaList.items[0]!.exif).toEqual({
      make: "RICOH IMAGING",
      model: "RICOH GR IIIx",
      focalLengthMm: 26.1,
      aperture: 2.8,
      shutterSpeed: "2",
      iso: 800,
      capturedAt: "2026-08-21T21:15:00",
    });
    expect(mediaList.items[0]!.exif.tzOffset).toBeUndefined();

    expect(mediaList.items[1]!.name).toBe("taj-sunrise.jpg");
    expect(mediaList.items[1]!.exif).toEqual({
      make: "Canon",
      model: "Canon EOS R5",
      lens: "RF50mm F1.2 L USM",
      focalLengthMm: 50,
      aperture: 1.2,
      shutterSpeed: "1/500",
      iso: 160,
      capturedAt: "2026-10-04T07:45:12",
      tzOffset: "+05:30",
    });

    // Verify /admin/sites/{handle}/media/ renders variants and EXIF read-only.
    const adminHtmlRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/`, {
        headers: { Cookie: cookieHeader },
      }),
      testEnv,
    );
    expect(adminHtmlRes.status).toBe(200);
    const adminHtml = await adminHtmlRes.text();
    expect(adminHtml).toContain(
      "Canon EOS R5 · RF50mm F1.2 L USM · 50 mm · ƒ/1.2 · 1/500 s · ISO 160",
    );
    expect(adminHtml).toContain("Captured: 2026-10-04 07:45:12 (+05:30)");
    expect(adminHtml).toContain("RICOH IMAGING RICOH GR IIIx · 26.1 mm · ƒ/2.8 · 2 s · ISO 800");
    expect(adminHtml).toContain("Captured: 2026-08-21 21:15 (camera time)");
    expect(adminHtml).toContain("960w (1×1)");
  });

  it("media/ISC-9: backfills WebP Display Variants and camera EXIF for pre-existing legacy uploads from /admin without breaking legacy URLs or calling external services", async () => {
    let inspectCalls = 0;
    const { app, site, cookieHeader, csrfToken, readToken } = await seedSite({
      createImageProcessor: (images) => {
        const real = new CloudflareImageProcessor(images);
        return {
          inspect: async (bytes) => {
            inspectCalls++;
            return real.inspect(bytes);
          },
          toWebpVariant: (bytes, opts) => real.toWebpVariant(bytes, opts),
        };
      },
    });

    // Seed a pre-feature legacy upload directly in R2 + D1 (original_r2_key/variants_json/exif_json all NULL).
    const legacyExif = buildTestExifTiff({
      orientation: 6,
      make: "FUJIFILM",
      model: "X100VI",
      focalLength: [23, 1],
      fNumber: [20, 10],
      exposureTime: [1, 125],
      iso: 320,
      dateTimeOriginal: "2026:11:01 16:30:00",
    });
    const legacyPngBytes = buildSolidPngBytes({
      width: 2000,
      height: 1500,
      exifTiff: legacyExif,
      seed: "legacy-2000",
    });
    const legacyKey = `${site.id}/2026/11/abcdef012345-legacy-pier.png`;
    await testEnv.MEDIA.put(legacyKey, legacyPngBytes, {
      httpMetadata: { contentType: "image/png" },
    });
    await testEnv.DB.prepare(
      `INSERT INTO media_assets (id, site_id, sha256, r2_key, filename, content_type, size_bytes, created_at)
       VALUES ('legacy-asset-1', ?, 'abcdef0123456789', ?, 'legacy-pier.png', 'image/png', ?, '2026-11-01T16:30:00.000Z')`,
    )
      .bind(site.id, legacyKey, legacyPngBytes.byteLength)
      .run();

    // Unauthenticated or CSRF-missing requests are rejected.
    const noCsrfRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
        method: "POST",
        headers: { Cookie: cookieHeader },
      }),
      testEnv,
    );
    expect(noCsrfRes.status).toBe(403);

    // Trigger backfill via browser form POST (verifying zero external fetch calls occur).
    const originalFetch = globalThis.fetch;
    let outboundFetches = 0;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      outboundFetches++;
      return originalFetch(...args);
    }) as typeof fetch;

    try {
      const formBody = new URLSearchParams({
        csrf_token: csrfToken,
        site_id: site.id,
      });
      const backfillRes = await app.fetch(
        new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formBody,
        }),
        testEnv,
      );
      expect(backfillRes.status).toBe(303);
      expect(backfillRes.headers.get("location")).toBe(`/admin/sites/${site.slug}/media/`);
      expect(savedNotice(backfillRes).get("notice")).toBe("media_backfilled");
      expect(outboundFetches).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Legacy URL still resolves with original PNG bytes!
    const legacyGetRes = await app.fetch(
      new Request(`http://localhost:8787/media-files/${legacyKey}`),
      testEnv,
    );
    expect(legacyGetRes.status).toBe(200);
    expect(legacyGetRes.headers.get("content-type")).toBe("image/png");
    expect((await legacyGetRes.arrayBuffer()).byteLength).toBe(legacyPngBytes.byteLength);

    // GET /media?q=source keeps item.url as the legacy URL (so existing Posts match it) AND includes 480/960/1600 WebP variants + upright EXIF!
    const listJson = (await (
      await app.fetch(
        new Request("http://localhost:8787/media?q=source", {
          headers: { Authorization: `Bearer ${readToken}` },
        }),
        testEnv,
      )
    ).json()) as {
      items: Array<{
        url: string;
        width: number;
        height: number;
        variants: Record<string, { url: string; width: number; height: number }>;
        exif: Record<string, unknown>;
      }>;
    };
    const item = listJson.items[0]!;
    expect(item.url).toBe(`http://localhost:8787/media-files/${legacyKey}`);
    expect(item.width).toBe(1500);
    expect(item.height).toBe(2000);
    expect(item.variants["480"]).toMatchObject({ width: 480, height: 640 });
    expect(item.variants["960"]).toMatchObject({ width: 960, height: 1280 });
    expect(item.variants["1200"]).toMatchObject({ width: 1200, height: 1600 });
    expect(item.variants["1600"]).toMatchObject({ width: 1500, height: 2000 });
    expect(item.exif).toEqual({
      make: "FUJIFILM",
      model: "X100VI",
      focalLengthMm: 23,
      aperture: 2,
      shutterSpeed: "1/125",
      iso: 320,
      capturedAt: "2026-11-01T16:30:00",
    });

    const grid = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/`, {
        headers: { Cookie: cookieHeader },
      }),
      testEnv,
    );
    const gridHtml = await grid.text();
    expect(gridHtml).toContain(`src="${item.variants["480"]!.url}"`);
    expect(gridHtml).toContain(`href="${item.variants["960"]!.url}"`);
    expect(gridHtml).toContain("Backfill WebP &amp; EXIF");
    expect(gridHtml).toContain("1500×2000");

    // Re-running backfill skips the already-populated asset without re-inspecting or re-encoding.
    const inspectCountBeforeRerun = inspectCalls;
    const rerunRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ site_id: site.id }),
      }),
      testEnv,
    );
    expect(rerunRes.status).toBe(200);
    expect(await rerunRes.json()).toEqual({
      ok: true,
      total: 1,
      processed: 0,
      skipped: 1,
      failed: 0,
      checked: 1,
      next: null,
    });
    expect(inspectCalls).toBe(inspectCountBeforeRerun);
  });

  it.each([
    [960, ["480", "960"]],
    [961, ["480", "960", "1200"]],
    [1200, ["480", "960", "1200"]],
    [1201, ["480", "960", "1200", "1600"]],
  ])("a %dpx wide image gets %j", (width, tiers) => {
    expect(expectedVariantTiers(width)).toEqual(tiers);
  });

  it("backfill adds only the 1200 variant to an image that predates it", async () => {
    const { app, site, cookieHeader, csrfToken, readToken, uploadFile } = await seedSite();
    const png = buildSolidPngBytes({ width: 2000, height: 1500, seed: "before-1200" });
    await uploadFile(new File([png], "before.png", { type: "image/png" }));
    const variants = async () => {
      const res = await app.fetch(
        new Request("http://localhost:8787/media?q=source", {
          headers: { Authorization: `Bearer ${readToken}` },
        }),
        testEnv,
      );
      const { items } = (await res.json()) as {
        items: { variants: Record<string, { url: string; width: number }> }[];
      };
      return items[0]!.variants;
    };
    const { "1200": added, ...before } = await variants();
    await testEnv.DB.prepare(
      "UPDATE media_assets SET variants_json = json_remove(variants_json, '$.\"1200\"')",
    ).run();
    await testEnv.MEDIA.delete(added!.url.split("/media-files/")[1]!);
    expect(await variants()).toEqual(before);

    const puts = vi.spyOn(R2MediaStore.prototype, "put");
    const res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/backfill/`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(await res.json()).toMatchObject({ processed: 1, failed: 0 });
    expect(puts).toHaveBeenCalledTimes(1);
    puts.mockRestore();
    expect(await variants()).toEqual({ ...before, "1200": added });
    expect((await app.fetch(new Request(added!.url), testEnv)).status).toBe(200);
    const page = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/media/`, {
        headers: { Cookie: cookieHeader },
      }),
      testEnv,
    );
    expect(await page.text()).toContain("1200w (1200×900)");
  });

  describe("rights", () => {
    const nasa = {
      creator: "NASA",
      copyrightNotice: null,
      licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
      sourceUrl: "https://images.nasa.gov/",
    };

    async function seedImage(customDeps: Parameters<typeof createApp>[0] = {}) {
      const seeded = await seedSite(customDeps);
      const file = () =>
        new File([buildSolidPngBytes({ width: 20, height: 20, seed: "grace" })], "grace.png", {
          type: "image/png",
        });
      expect((await seeded.uploadFile(file())).status).toBe(201);
      const repo = new D1MediaRepository(testEnv.DB);
      const [asset] = await repo.listAllBySite(seeded.site.id);
      const listed = async () => {
        const res = await seeded.app.fetch(
          new Request("http://localhost:8787/media?q=source", {
            headers: { Authorization: `Bearer ${seeded.readToken}` },
          }),
          testEnv,
        );
        return ((await res.json()) as { items: { rights: unknown }[] }).items.map((i) => i.rights);
      };
      return { ...seeded, repo, asset: asset!, listed, file };
    }

    it("saves, keeps across a repeat upload, and clears an asset's rights", async () => {
      const { site, repo, asset, listed, file, uploadFile } = await seedImage();
      expect(await listed()).toEqual([null]);
      expect(await repo.setRights(site.id, asset.id, nasa)).toBe("changed");
      expect(await repo.setRights(site.id, asset.id, nasa)).toBe("unchanged");
      expect((await uploadFile(file())).status).toBe(201);
      expect(await listed()).toEqual([nasa]);
      expect(await repo.setRights(site.id, asset.id, null)).toBe("changed");
      expect(await listed()).toEqual([null]);
    });

    describe("on the Admin Media page", () => {
      const form = {
        creator: "NASA",
        copyright_notice: "",
        license_url: nasa.licenseUrl,
        source_url: nasa.sourceUrl,
      };
      async function seedAdmin() {
        const notify = vi.fn(async (_trigger: unknown) => {});
        const seeded = await seedImage({ deployHook: { notify } });
        const { app, site, asset, cookieHeader, csrfToken } = seeded;
        await testEnv.DB.prepare("UPDATE sites SET deploy_webhook_url = ? WHERE id = ?")
          .bind("https://deploy.example.com/hook", site.id)
          .run();
        const path = `/admin/sites/${site.slug}/media/`;
        const save = (fields: Record<string, string>, id = asset.id, accept = "text/html") =>
          app.fetch(
            new Request(`http://localhost:8787${path}${id}/rights/`, {
              method: "POST",
              headers: { Cookie: cookieHeader, Accept: accept },
              body: new URLSearchParams({
                csrf_token: csrfToken,
                site_id: site.id,
                page: "1",
                ...fields,
              }),
            }),
            testEnv,
          );
        const view = async () =>
          (
            await app.fetch(
              new Request(`http://localhost:8787${path}`, { headers: { Cookie: cookieHeader } }),
              testEnv,
            )
          ).text();
        return { ...seeded, notify, path, save, view };
      }

      it("saves, changes and clears details, and deploys only when they change", async () => {
        const { save, view, listed, notify, path, site } = await seedAdmin();
        expect(await view()).toContain("Nothing saved. The Site owner&#39;s default applies.");
        const saved = await save(form);
        expect(saved.status).toBe(303);
        expect(saved.headers.get("location")).toBe(path);
        expect(savedNotice(saved).get("notice")).toBe("media_rights_saved");
        expect(await listed()).toEqual([nasa]);
        expect(await view()).toContain(`value="${nasa.licenseUrl}"`);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify.mock.calls[0]![0]).toMatchObject({
          siteId: site.id,
          event: "media.updated",
          postUrl: undefined,
        });
        await save(form);
        expect(notify).toHaveBeenCalledTimes(1);
        await save({ ...form, creator: "NASA/JPL" });
        expect(await listed()).toEqual([{ ...nasa, creator: "NASA/JPL" }]);
        await save({ creator: " ", copyright_notice: "", license_url: "", source_url: "" });
        expect(await listed()).toEqual([null]);
        expect(notify).toHaveBeenCalledTimes(3);
      });

      it("reopens the form with the entered values when a URL is invalid", async () => {
        const { save, listed, notify, asset } = await seedAdmin();
        const bad = { ...form, creator: "Kept <b>", license_url: "javascript:alert(1)" };
        const res = await save(bad);
        expect(res.status).toBe(400);
        const html = await res.text();
        expect(html).toMatch(new RegExp(`<dialog id="media-preview-${asset.id}"[^>]* open`));
        expect(html).toContain('value="Kept &lt;b&gt;"');
        expect(html).toContain('value="javascript:alert(1)"');
        expect(html.match(/aria-invalid="true"/g)).toHaveLength(1);
        expect(html).toMatch(/name="license_url"[^>]* autofocus/);
        expect(html).toContain("Copyright and license details were not saved.");
        const json = await save(bad, asset.id, "application/json");
        expect([json.status, await json.json()]).toEqual([
          400,
          { error: "invalid_request", invalid: ["licenseUrl"] },
        ]);
        expect(await listed()).toEqual([null]);
        expect(notify).not.toHaveBeenCalled();
      });

      it("does not clear details when a field is missing, or save to an unknown image", async () => {
        const { save, listed, notify } = await seedAdmin();
        await save(form);
        expect((await save({ creator: "Someone" })).status).toBe(400);
        expect((await save(form, "unknown")).status).toBe(404);
        expect(await listed()).toEqual([nasa]);
        expect(notify).toHaveBeenCalledTimes(1);
      });
    });

    it("cannot change another Site's asset", async () => {
      const { repo, asset, listed } = await seedImage();
      expect(await repo.setRights("another-site", asset.id, nasa)).toBe("missing");
      expect(await listed()).toEqual([null]);
    });

    it.each(["javascript:alert(1)", "ftp://example.org/a", "example.org", "https://"])(
      "rejects %s as a license or source URL and never lists it",
      async (url) => {
        const { site, repo, asset, listed } = await seedImage();
        for (const field of ["licenseUrl", "sourceUrl"] as const)
          await expect(
            repo.setRights(site.id, asset.id, { ...nasa, [field]: url }),
          ).rejects.toThrow(field);
        expect(await listed()).toEqual([null]);
        await testEnv.DB.prepare("UPDATE media_assets SET rights_json = ?")
          .bind(JSON.stringify({ ...nasa, licenseUrl: url }))
          .run();
        expect(await listed()).toEqual([{ ...nasa, licenseUrl: null }]);
      },
    );
  });

  it("media/ISC-11: binds Cloudflare Images (IMAGES) and a separate private MEDIA_ORIGINALS bucket across local and rendered Wrangler configs", () => {
    const localConfig = parseJsonc(rawWranglerJsonc) as {
      images?: { binding?: string; account_id?: string };
      r2_buckets?: Array<{ binding: string; bucket_name: string }>;
    };
    expect(localConfig.images).toEqual({ binding: "IMAGES" });
    expect(localConfig.r2_buckets?.map((b) => b.binding)).toEqual(["MEDIA", "MEDIA_ORIGINALS"]);

    const renderedText = renderWranglerConfigJsonc(
      {
        WORKER_NAME: "micropub-cms-prod",
        D1_DATABASE_NAME: "micropub-cms-prod",
        D1_DATABASE_ID: "11111111-2222-4333-8444-555555555555",
        R2_BUCKET_NAME: "mpcms-prod",
        R2_ORIGINALS_BUCKET_NAME: "mpcms-originals-prod",
        SERVER_BASE_URL: "https://cms.example.com",
        MEDIA_BASE_URL: "https://cms.example.com/media-files",
        GITHUB_CLIENT_ID: "Iv23liExample",
        ALLOWED_GITHUB_USERS: "owner",
      },
      localConfig,
    );
    const rendered = JSON.parse(renderedText) as {
      images?: Record<string, unknown>;
      r2_buckets?: Array<{ binding: string; bucket_name: string }>;
    };
    expect(rendered.images).toEqual({ binding: "IMAGES" });
    expect(rendered.r2_buckets).toEqual([
      { binding: "MEDIA", bucket_name: "mpcms-prod" },
      { binding: "MEDIA_ORIGINALS", bucket_name: "mpcms-originals-prod" },
    ]);

    expect(() =>
      buildWranglerConfig({
        WORKER_NAME: "micropub-cms-staging",
        D1_DATABASE_NAME: "micropub-cms-staging",
        D1_DATABASE_ID: "11111111-2222-4333-8444-555555555555",
        R2_BUCKET_NAME: "micropub-cms-media-staging",
        R2_ORIGINALS_BUCKET_NAME: "micropub-cms-media-staging",
        SERVER_BASE_URL: "https://cms-staging.example.com",
        MEDIA_BASE_URL: "https://cms-staging.example.com/media-files",
        GITHUB_CLIENT_ID: "Iv23liExample",
        ALLOWED_GITHUB_USERS: "owner",
      }),
    ).toThrow(/R2_ORIGINALS_BUCKET_NAME must be a separate private bucket/);
  });
});
