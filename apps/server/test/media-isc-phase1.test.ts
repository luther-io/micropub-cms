import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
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
import { R2MediaStore } from "../src/media/media-store";
import {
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

describe("Phase 1 Image Handling", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seedSite(customDeps: Parameters<typeof createApp>[0] = {}) {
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
        handle: "photos",
        site_url: "https://photos.example.com",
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

  it("media/ISC-1 & media/ISC-2: generates 480/960/1600 WebP variants up front without upscaling, strips EXIF/GPS, deduplicates by SHA-256, and keeps originals private", async () => {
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

    // Check D1 row for private original key and all three WebP variants.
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

    // All three public WebP variants resolve over GET /media-files/*, have upright aspect ratio, and zero EXIF/XMP.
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
    expect(item.variants["1600"]).toMatchObject({ width: 1600, height: 2133 });

    for (const tier of ["480", "960", "1600"] as const) {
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
      expect(backfillRes.status).toBe(302);
      expect(backfillRes.headers.get("location")).toBe(
        `/admin/sites/${site.slug}/media/?notice=media_backfilled`,
      );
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
    });
    expect(inspectCalls).toBe(inspectCountBeforeRerun);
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
