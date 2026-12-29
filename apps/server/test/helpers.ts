import { deflateSync } from "node:zlib";
import type { Hono } from "hono";
import type { GitHubOAuthClient, GitHubUserProfile } from "../src/auth/github";
import type { Bindings } from "../src/env";
import { SEED_RESERVED_HANDLES } from "../src/sites/handle";

const TABLES_IN_DELETE_ORDER = [
  "publication_events",
  "media_assets",
  "posts",
  "auth_codes",
  "access_tokens",
  "sessions",
  "sites",
  "user_identities",
  "users",
  "reserved_handles",
];

/** Clear all application tables that currently exist in D1 so tests start clean. */
export async function resetDb(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all<{ name: string }>();
  const existing = new Set(results.map((r) => r.name));
  for (const table of TABLES_IN_DELETE_ORDER) {
    if (existing.has(table)) {
      await db.prepare(`DELETE FROM ${table}`).run();
    }
  }
  // Reserved handles are instance config: restore the seed after clearing.
  if (existing.has("reserved_handles")) {
    for (const handle of SEED_RESERVED_HANDLES) {
      await db
        .prepare("INSERT OR IGNORE INTO reserved_handles (handle, created_at) VALUES (?, ?)")
        .bind(handle, "2026-12-09T00:00:00.000Z")
        .run();
    }
  }
}

export function createMockGitHubClient(
  usersByCode: Record<string, GitHubUserProfile>,
): GitHubOAuthClient {
  return {
    buildAuthorizeUrl({ clientId, redirectUri, state }): string {
      const url = new URL("https://github.example.test/login/oauth/authorize");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      return url.toString();
    },

    async exchangeCodeForUser({ code }): Promise<GitHubUserProfile> {
      const user = usersByCode[code];
      if (!user) {
        throw new Error(`Unexpected OAuth code: ${code}`);
      }
      return user;
    },
  };
}

export function parseCookieJar(
  res: Response,
  jar: Map<string, string> = new Map(),
): Map<string, string> {
  const headers =
    (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const rawList =
    headers.length > 0
      ? headers
      : [res.headers.get("set-cookie")].filter((v): v is string => Boolean(v));
  for (const line of rawList) {
    const firstPart = line.split(";")[0];
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const value = firstPart.slice(eqIdx + 1).trim();
    if (!value || line.toLowerCase().includes("max-age=0")) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return jar;
}

export function formatCookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/** The banner a response saves for the next admin page, with its details. */
export function savedNotice(res: Response): URLSearchParams {
  return new URLSearchParams(decodeURIComponent(parseCookieJar(res).get("mpub_notice") ?? ""));
}

/** Complete the mocked GitHub OAuth flow and return a Cookie header string for `/admin`. */
export async function loginViaMockGitHub(
  app: Hono<{ Bindings: Bindings }>,
  envBindings: Bindings,
  code = "owner-code",
  returnTo = "/admin",
): Promise<{
  status: number;
  cookieHeader: string;
  csrfToken: string;
  location: string | null;
  response: Response;
}> {
  const startRes = await app.fetch(
    new Request("http://localhost:8787/auth/github", {
      headers: { Cookie: `mpub_return_to=${encodeURIComponent(returnTo)}` },
    }),
    envBindings,
  );
  const jar = parseCookieJar(startRes);
  const authorizeLocation = startRes.headers.get("location");
  const state = authorizeLocation
    ? (new URL(authorizeLocation).searchParams.get("state") ?? "")
    : "";

  const callbackRes = await app.fetch(
    new Request(
      `http://localhost:8787/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
      {
        headers: {
          Cookie: formatCookieHeader(jar),
        },
      },
    ),
    envBindings,
  );
  parseCookieJar(callbackRes, jar);

  const cookieHeader = formatCookieHeader(jar);
  let csrfToken = "";
  if (callbackRes.status === 302 && cookieHeader.includes("mpub_session=")) {
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: cookieHeader },
      }),
      envBindings,
    );
    if (adminRes.status === 200) {
      const html = await adminRes.text();
      csrfToken = html.match(/name="csrf_token"\s+value="([^"]+)"/)?.[1] ?? "";
    }
  }

  return {
    status: callbackRes.status,
    cookieHeader,
    csrfToken,
    location: callbackRes.headers.get("location"),
    response: callbackRes,
  };
}

export type SampleImageType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/gif"
  | "image/avif";

const BASE_SAMPLE_IMAGES: Record<SampleImageType, Uint8Array> = {
  "image/jpeg": new Uint8Array([
    255, 216, 255, 219, 0, 67, 0, 16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40,
    26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51, 56, 55, 64, 72, 92, 78, 64, 68,
    87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92,
    101, 103, 99, 255, 219, 0, 67, 1, 17, 18, 18, 24, 21, 24, 47, 26, 26, 47, 99, 66, 56, 66, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 255, 192, 0, 17, 8, 0, 1, 0, 1, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1, 255, 196, 0, 21, 0, 1, 1,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 255, 196, 0, 20, 16, 1, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 255, 196, 0, 20, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5,
    255, 196, 0, 20, 17, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 218, 0, 12, 3, 1,
    0, 2, 17, 3, 17, 0, 63, 0, 170, 1, 49, 239, 255, 217,
  ]),
  "image/png": new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 22, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0,
    0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 168, 216, 242, 1, 0, 3, 196,
    2, 29, 55, 30, 248, 155, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]),
  "image/webp": new Uint8Array([
    82, 73, 70, 70, 30, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 17, 0, 0, 0, 47, 0, 0, 0, 0, 7, 80,
    218, 226, 21, 190, 255, 129, 136, 232, 127, 0, 0,
  ]),
  "image/gif": new Uint8Array([
    71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 76, 105, 113, 120, 180, 240, 33, 249, 4, 5, 0, 0,
    0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 76, 1, 0, 59,
  ]),
  "image/avif": new Uint8Array([
    0, 0, 0, 28, 102, 116, 121, 112, 97, 118, 105, 102, 0, 0, 0, 0, 109, 105, 102, 49, 97, 118, 105,
    102, 109, 105, 97, 102, 0, 0, 0, 214, 109, 101, 116, 97, 0, 0, 0, 0, 0, 0, 0, 33, 104, 100, 108,
    114, 0, 0, 0, 0, 0, 0, 0, 0, 112, 105, 99, 116, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    34, 105, 108, 111, 99, 0, 0, 0, 0, 68, 64, 0, 1, 0, 1, 0, 0, 0, 0, 0, 250, 0, 1, 0, 0, 0, 0, 0,
    0, 0, 34, 0, 0, 0, 35, 105, 105, 110, 102, 0, 0, 0, 0, 0, 1, 0, 0, 0, 21, 105, 110, 102, 101, 2,
    0, 0, 0, 0, 1, 0, 0, 97, 118, 48, 49, 0, 0, 0, 0, 14, 112, 105, 116, 109, 0, 0, 0, 0, 0, 1, 0,
    0, 0, 86, 105, 112, 114, 112, 0, 0, 0, 56, 105, 112, 99, 111, 0, 0, 0, 12, 97, 118, 49, 67, 129,
    32, 2, 0, 0, 0, 0, 20, 105, 115, 112, 101, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 16, 112,
    105, 120, 105, 0, 0, 0, 0, 3, 8, 8, 8, 0, 0, 0, 22, 105, 112, 109, 97, 0, 0, 0, 0, 0, 0, 0, 1,
    0, 1, 3, 129, 2, 3, 0, 0, 0, 42, 109, 100, 97, 116, 18, 0, 10, 7, 56, 0, 6, 144, 16, 208, 105,
    50, 21, 26, 194, 98, 228, 224, 0, 20, 0, 0, 144, 53, 142, 60, 125, 43, 16, 66, 176, 47, 60, 44,
  ]),
};
// Fix byte 15 of BASE_SAMPLE_IMAGES["image/png"] IHDR ASCII 'R' (82).
BASE_SAMPLE_IMAGES["image/png"][15] = 82;

function pngCrc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  dv.setUint32(8 + data.length, pngCrc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** Build a valid RGB PNG of arbitrary dimensions with optional `eXIf` TIFF payload and seed. */
export function buildSolidPngBytes(options: {
  width: number;
  height: number;
  rgb?: readonly [number, number, number];
  exifTiff?: Uint8Array;
  seed?: string;
}): Uint8Array {
  const { width, height, rgb = [80, 140, 210], exifTiff, seed } = options;
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const rowStride = 1 + width * 3;
  const raw = new Uint8Array(height * rowStride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
    }
  }

  const compressed = new Uint8Array(deflateSync(raw, { level: 1 }));
  const chunks: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    buildPngChunk("IHDR", ihdr),
  ];
  if (exifTiff) {
    chunks.push(buildPngChunk("eXIf", exifTiff));
  }
  if (seed) {
    const seedBytes = new TextEncoder().encode(`seed\0${seed}`);
    chunks.push(buildPngChunk("tEXt", seedBytes));
  }
  chunks.push(buildPngChunk("IDAT", compressed));
  chunks.push(buildPngChunk("IEND", new Uint8Array(0)));

  let total = 0;
  for (const part of chunks) total += part.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of chunks) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/** Valid 1×1 decodable image bytes; `seed` varies an ancillary metadata comment (and the SHA-256). */
export function sampleImageBytes(type: SampleImageType, seed = "default"): Uint8Array {
  const seedBytes = new TextEncoder().encode(seed);
  if (type === "image/jpeg") {
    const base = BASE_SAMPLE_IMAGES["image/jpeg"];
    const segLen = 2 + seedBytes.length;
    const out = new Uint8Array(base.length + 2 + segLen);
    out.set(base.subarray(0, 2), 0);
    out[2] = 0xff;
    out[3] = 0xfe;
    out[4] = (segLen >> 8) & 0xff;
    out[5] = segLen & 0xff;
    out.set(seedBytes, 6);
    out.set(base.subarray(2), 6 + seedBytes.length);
    return out;
  }
  if (type === "image/png") {
    const base = BASE_SAMPLE_IMAGES["image/png"];
    const textChunk = buildPngChunk("tEXt", new TextEncoder().encode(`seed\0${seed}`));
    const iendOffset = base.length - 12;
    const out = new Uint8Array(base.length + textChunk.length);
    out.set(base.subarray(0, iendOffset), 0);
    out.set(textChunk, iendOffset);
    out.set(base.subarray(iendOffset), iendOffset + textChunk.length);
    return out;
  }
  if (type === "image/webp") {
    const base = BASE_SAMPLE_IMAGES["image/webp"];
    const pad = seedBytes.length % 2;
    const extra = 8 + seedBytes.length + pad;
    const out = new Uint8Array(base.length + extra);
    out.set(base, 0);
    const dv = new DataView(out.buffer);
    dv.setUint32(4, dv.getUint32(4, true) + extra, true);
    out.set([83, 69, 69, 68], base.length);
    dv.setUint32(base.length + 4, seedBytes.length, true);
    out.set(seedBytes, base.length + 8);
    return out;
  }
  if (type === "image/gif") {
    const base = BASE_SAMPLE_IMAGES["image/gif"];
    const sub = seedBytes.subarray(0, 255);
    const ext = new Uint8Array([0x21, 0xfe, sub.length, ...sub, 0x00]);
    const out = new Uint8Array(base.length + ext.length);
    out.set(base.subarray(0, base.length - 1), 0);
    out.set(ext, base.length - 1);
    out[out.length - 1] = 0x3b;
    return out;
  }
  const base = BASE_SAMPLE_IMAGES["image/avif"];
  const boxLen = 8 + seedBytes.length;
  const out = new Uint8Array(base.length + boxLen);
  out.set(base, 0);
  new DataView(out.buffer).setUint32(base.length, boxLen, false);
  out.set([102, 114, 101, 101], base.length + 4);
  out.set(seedBytes, base.length + 8);
  return out;
}

export function sampleImageFile(type: SampleImageType, name: string, seed = "default"): File {
  return new File([sampleImageBytes(type, seed)], name, { type });
}
