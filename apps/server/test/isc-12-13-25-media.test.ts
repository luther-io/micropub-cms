import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { D1MediaRepository } from "../src/media/media-repo";
import { R2MediaStore } from "../src/media/media-store";
import {
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
  sampleImageBytes,
  sampleImageFile,
  type SampleImageType,
} from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-12, server/ISC-13, server/ISC-25: per-site R2 media uploads and media library", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function seed() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    async function adminPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
      const res = await app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        }),
        testEnv,
      );
      expect(res.status).toBeLessThan(300);
      return (await res.json()) as T;
    }

    type SiteJson = { site: { id: string; siteUrl: string } };
    // Site A (default) serves media from its own CDN origin; Site B uses the server default.
    const siteA = (
      await adminPost<SiteJson>("/admin/sites", {
        name: "Site A",
        site_url: "https://site-a.example.com",
        media_base_url: "https://cdn-a.example.com",
      })
    ).site;
    const siteB = (
      await adminPost<SiteJson>("/admin/sites", {
        name: "Site B",
        site_url: "https://site-b.example.com",
      })
    ).site;

    const mintToken = async (name: string, scopes: string, siteId: string) =>
      (await adminPost<{ token: string }>("/admin/tokens", { name, scopes, site_id: siteId }))
        .token;

    const token = await mintToken("OutPost A", "create update delete media read draft", siteA.id);
    const tokenB = await mintToken("OutPost B", "create update delete media read draft", siteB.id);
    const pinnedAToken = await mintToken("Pinned A", "media", siteA.id);
    const readOnlyToken = await mintToken("Site build", "read", siteA.id);

    async function upload(
      file: File,
      opts: { bearer?: string; destination?: string } = {},
    ): Promise<Response> {
      const fd = new FormData();
      fd.append("file", file);
      if (opts.destination) fd.append("mp-destination", opts.destination);
      return app.fetch(
        new Request("http://localhost:8787/media", {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.bearer ?? token}` },
          body: fd,
        }),
        testEnv,
      );
    }

    async function listMedia(query = "", bearer = token): Promise<Response> {
      return app.fetch(
        new Request(`http://localhost:8787/media?q=source${query}`, {
          headers: { Authorization: `Bearer ${bearer}` },
        }),
        testEnv,
      );
    }

    return { app, siteA, siteB, token, tokenB, pinnedAToken, readOnlyToken, upload, listMedia };
  }

  async function countAssets(): Promise<number> {
    const row = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM media_assets").first<{
      count: number;
    }>();
    return Number(row?.count);
  }

  it("server/ISC-12: stores web images in R2 under an immutable content-hashed per-site key and deduplicates by SHA-256", async () => {
    const { siteA, upload } = await seed();

    const res = await upload(sampleImageFile("image/png", "Sunset Photo.PNG"));
    expect(res.status).toBe(201);
    const location = res.headers.get("location") ?? "";
    expect(location).toMatch(
      new RegExp(
        `^https://cdn-a\\.example\\.com/${siteA.id}/\\d{4}/\\d{2}/[0-9a-f]{12}-sunset-photo-[0-9a-f]{8}-w960\\.webp$`,
      ),
    );
    expect(await res.json()).toEqual({ url: location });

    const key = location.slice("https://cdn-a.example.com/".length);
    const stored = await testEnv.MEDIA.get(key);
    expect(stored).not.toBeNull();
    expect(stored!.httpMetadata?.contentType).toBe("image/webp");
    expect(stored!.httpMetadata?.cacheControl).toBe("public, max-age=31536000, immutable");
    expect(new Uint8Array(await stored!.arrayBuffer()).byteLength).toBeGreaterThan(0);

    // Identical bytes under another filename reuse the existing asset.
    const dupRes = await upload(sampleImageFile("image/png", "renamed-copy.png"));
    expect(dupRes.status).toBe(201);
    expect(dupRes.headers.get("location")).toBe(location);
    expect(await countAssets()).toBe(1);

    const expectedExt: Record<SampleImageType, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/avif": "avif",
    };
    for (const [type, ext] of Object.entries(expectedExt) as Array<[SampleImageType, string]>) {
      const typeRes = await upload(sampleImageFile(type, `sample.${ext}`, `variant-${ext}`));
      expect(typeRes.status).toBe(201);
      expect(typeRes.headers.get("location")).toMatch(/-sample-[0-9a-f]{8}-w960\.webp$/);
    }
    expect(await countAssets()).toBe(6);
  });

  it("server/ISC-12: rejects unsupported types, mislabelled bytes, oversized files, and requests without a file", async () => {
    const { app, token, upload } = await seed();

    const textRes = await upload(new File(["just some text"], "notes.txt", { type: "text/plain" }));
    expect(textRes.status).toBe(400);

    const svgRes = await upload(
      new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "icon.svg", {
        type: "image/svg+xml",
      }),
    );
    expect(svgRes.status).toBe(400);

    const disguisedRes = await upload(
      new File(["<html><script>alert(1)</script></html>"], "evil.png", { type: "image/png" }),
    );
    expect(disguisedRes.status).toBe(400);

    // Malformed GIF header without 87a/89a version and non-AVIF ISO BMFF containing "avif" past ftyp box size
    const badGif = new File(
      [new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x78, 0x78, 0, 0, 0, 0, 0, 0])],
      "bad.gif",
      { type: "image/gif" },
    );
    expect((await upload(badGif)).status).toBe(400);

    const fakeAvif = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x14, // ftyp box size = 20 bytes
      0x66,
      0x74,
      0x79,
      0x70, // "ftyp"
      0x69,
      0x73,
      0x6f,
      0x6d, // "isom"
      0x00,
      0x00,
      0x02,
      0x00, // minor version
      0x6d,
      0x70,
      0x34,
      0x32, // "mp42"
      0x61,
      0x76,
      0x69,
      0x66, // "avif" OUTSIDE ftyp box at offset 20
    ]);
    expect((await upload(new File([fakeAvif], "fake.avif", { type: "image/avif" }))).status).toBe(
      400,
    );

    // Only the first four bytes of the eight-byte PNG signature are right.
    const badPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect((await upload(new File([badPng], "bad.png", { type: "image/png" }))).status).toBe(400);

    // An ftyp box that claims 32 bytes in a 12-byte file.
    const truncatedAvif = new Uint8Array([
      0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
    ]);
    expect(
      (await upload(new File([truncatedAvif], "cut.avif", { type: "image/avif" }))).status,
    ).toBe(400);

    const oversized = new Uint8Array(20 * 1024 * 1024 + 1);
    oversized.set(sampleImageBytes("image/png"));
    const bigRes = await upload(new File([oversized], "huge.png", { type: "image/png" }));
    expect(bigRes.status).toBe(413);

    const emptyForm = new FormData();
    emptyForm.append("note", "no file here");
    const missingRes = await app.fetch(
      new Request("http://localhost:8787/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: emptyForm,
      }),
      testEnv,
    );
    expect(missingRes.status).toBe(400);

    expect(await countAssets()).toBe(0);
  });

  it("server/ISC-12: serves stored media from the server default media origin with immutable cache headers", async () => {
    const { app, siteB, tokenB, upload } = await seed();

    const res = await upload(sampleImageFile("image/jpeg", "harbor.jpeg"), {
      bearer: tokenB,
      destination: `http://localhost:8787/destinations/${siteB.id}`,
    });
    expect(res.status).toBe(201);
    const location = res.headers.get("location") ?? "";
    expect(location).toMatch(
      new RegExp(
        `^http://localhost:8787/media-files/${siteB.id}/\\d{4}/\\d{2}/[0-9a-f]{12}-harbor-[0-9a-f]{8}-w960\\.webp$`,
      ),
    );

    const fileRes = await app.fetch(new Request(location), testEnv);
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get("content-type")).toBe("image/webp");
    expect(fileRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(fileRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await fileRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const missingRes = await app.fetch(
      new Request(`http://localhost:8787/media-files/${siteB.id}/2026/01/000000000000-nope.jpg`),
      testEnv,
    );
    expect(missingRes.status).toBe(404);

    // Objects in the bucket that are not Media Asset keys are never served.
    await testEnv.MEDIA.put("backups/2026-11.sql", "private");
    const otherRes = await app.fetch(
      new Request("http://localhost:8787/media-files/backups/2026-11.sql"),
      testEnv,
    );
    expect(otherRes.status).toBe(404);
  });

  it("server/ISC-13: lists recent uploads for the target site in reverse-chronological order", async () => {
    const { app, token, upload, listMedia, readOnlyToken } = await seed();

    const urls: string[] = [];
    for (const name of ["first", "second", "third"]) {
      const res = await upload(sampleImageFile("image/png", `${name}.png`, name));
      urls.push(res.headers.get("location") ?? "");
    }

    const listRes = await listMedia();
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      items: Array<{
        url: string;
        published: string;
        name: string;
        "content-type": string;
        size: number;
      }>;
      paging: { limit: number; offset: number; total: number; hasMore: boolean };
    };
    expect(list.items.map((i) => i.url)).toEqual([urls[2], urls[1], urls[0]]);
    expect(list.items[0]).toMatchObject({
      name: "third.png",
      "content-type": "image/webp",
    });
    expect(list.items[0]!.size).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(list.items[0]!.published))).toBe(false);
    expect(list.paging).toEqual({ limit: 20, offset: 0, total: 3, hasMore: false });

    const pageRes = await listMedia("&limit=1&offset=1");
    const page = (await pageRes.json()) as typeof list;
    expect(page.items.map((i) => i.url)).toEqual([urls[1]]);
    expect(page.paging).toEqual({ limit: 1, offset: 1, total: 3, hasMore: true });

    // A read-only site-build token can browse but not upload.
    expect((await listMedia("", readOnlyToken)).status).toBe(200);
    expect(
      (await upload(sampleImageFile("image/png", "nope.png", "nope"), { bearer: readOnlyToken }))
        .status,
    ).toBe(403);

    const noQueryRes = await app.fetch(
      new Request("http://localhost:8787/media", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      testEnv,
    );
    expect(noQueryRes.status).toBe(400);
  });

  it("server/ISC-25: routes media by mp-destination or token pinning and isolates Media Assets between sites", async () => {
    const { siteA, siteB, tokenB, pinnedAToken, upload, listMedia } = await seed();
    const uidB = `http://localhost:8787/destinations/${siteB.id}`;

    // The same bytes uploaded to two sites are stored once per site, never shared.
    const resA = await upload(sampleImageFile("image/webp", "shared.webp"));
    const resB = await upload(sampleImageFile("image/webp", "shared.webp"), {
      bearer: tokenB,
      destination: uidB,
    });
    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
    const urlA = resA.headers.get("location") ?? "";
    const urlB = resB.headers.get("location") ?? "";
    expect(urlA).toContain(`https://cdn-a.example.com/${siteA.id}/`);
    expect(urlB).toContain(`http://localhost:8787/media-files/${siteB.id}/`);
    expect(await countAssets()).toBe(2);

    type List = { items: Array<{ url: string }> };
    const listA = (await (await listMedia()).json()) as List;
    expect(listA.items.map((i) => i.url)).toEqual([urlA]);

    const listB = (await (
      await listMedia(`&mp-destination=${encodeURIComponent(uidB)}`, tokenB)
    ).json()) as List;
    expect(listB.items.map((i) => i.url)).toEqual([urlB]);

    // A token pinned to Site A uploads to and lists only Site A.
    const pinnedRes = await upload(sampleImageFile("image/gif", "pinned.gif", "pinned"), {
      bearer: pinnedAToken,
    });
    expect(pinnedRes.status).toBe(201);
    expect(pinnedRes.headers.get("location")).toContain(`/${siteA.id}/`);

    const crossSiteUpload = await upload(sampleImageFile("image/gif", "cross.gif", "cross"), {
      bearer: pinnedAToken,
      destination: uidB,
    });
    expect(crossSiteUpload.status).toBe(403);

    const crossSiteList = await listMedia(
      `&mp-destination=${encodeURIComponent(uidB)}`,
      pinnedAToken,
    );
    expect(crossSiteList.status).toBe(403);

    const pinnedList = (await (await listMedia("", pinnedAToken)).json()) as List;
    expect(pinnedList.items).toHaveLength(2);
    expect(pinnedList.items.every((i) => i.url.includes(`/${siteA.id}/`))).toBe(true);
  });

  it("server/ISC-12: cleans up duplicate R2 object when a concurrent identical upload loses the D1 unique constraint", async () => {
    const { siteA, token } = await seed();
    const deletedKeys: string[] = [];
    const winnerKey = `${siteA.id}/2026/11/winner000000-race.png`;

    const racingApp = createApp({
      createMediaStore: (bucket) => {
        const inner = new R2MediaStore(bucket);
        return {
          put: (key, bytes, contentType) => inner.put(key, bytes, contentType),
          get: (key) => inner.get(key),
          putStream: (key, chunks, type) => inner.putStream(key, chunks, type),
          size: (key) => inner.size(key),
          delete: async (key) => {
            deletedKeys.push(key);
            await inner.delete(key);
          },
        };
      },
      createRepos: (db) => {
        const realMedia = new D1MediaRepository(db);
        return {
          media: {
            findById: (id) => realMedia.findById(id),
            markDeleting: (sId, id) => realMedia.markDeleting(sId, id),
            delete: (sId, id) => realMedia.delete(sId, id),
            findBySha256: (sId, sha) => realMedia.findBySha256(sId, sha),
            list: (sId, opts) => realMedia.list(sId, opts),
            listAllBySite: (sId) => realMedia.listAllBySite(sId),
            updateEnrichment: (id, patch) => realMedia.updateEnrichment(id, patch),
            setRights: (siteId, id, rights) => realMedia.setRights(siteId, id, rights),
            create: async (input) => {
              await realMedia.create({
                ...input,
                r2Key: winnerKey,
                originalR2Key: null,
                variants: {},
              });
              throw new Error(
                "UNIQUE constraint failed: media_assets.site_id, media_assets.sha256",
              );
            },
          },
        };
      },
    });

    const fd = new FormData();
    fd.append("file", sampleImageFile("image/png", "concurrent.png", "race-seed"));
    const res = await racingApp.fetch(
      new Request("http://localhost:8787/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      }),
      testEnv,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { url: string };
    expect(body.url).toBe(`https://cdn-a.example.com/${winnerKey}`);
    expect(deletedKeys.length).toBeGreaterThanOrEqual(1);
    expect(deletedKeys).not.toContain(winnerKey);
    for (const key of deletedKeys) {
      expect(await testEnv.MEDIA.head(key)).toBeNull();
    }
  });

  it("server/ISC-12: enforces upload size limits on the bytes read when Content-Length is absent", async () => {
    const { app, token } = await seed();

    /** A multipart body with a small valid image and an oversized unused text field, sent as a stream. */
    function streamedRequest(path: string, fileField: string, paddingBytes: number): Request {
      const boundary = "----streamed-upload-test";
      const encoder = new TextEncoder();
      const head = encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="ok.png"\r\n` +
          `Content-Type: image/png\r\n\r\n`,
      );
      const middle = encoder.encode(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="unused"\r\n\r\n`,
      );
      const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
      const chunk = new Uint8Array(1024 * 1024).fill(0x61);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(head);
          controller.enqueue(sampleImageBytes("image/png", "streamed"));
          controller.enqueue(middle);
        },
        pull(controller) {
          if (sent < paddingBytes) {
            controller.enqueue(chunk);
            sent += chunk.byteLength;
            return;
          }
          controller.enqueue(tail);
          controller.close();
        },
      });
      const request = new Request(`http://localhost:8787${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
        body,
        duplex: "half",
      } as RequestInit);
      expect(request.headers.has("Content-Length")).toBe(false);
      return request;
    }

    const mediaRes = await app.fetch(streamedRequest("/media", "file", 21 * 1024 * 1024), testEnv);
    expect(mediaRes.status).toBe(413);

    const micropubRes = await app.fetch(
      streamedRequest("/micropub", "photo", 21 * 1024 * 1024),
      testEnv,
    );
    expect(micropubRes.status).toBe(413);

    // A streamed body within the limit is still accepted.
    const okRes = await app.fetch(streamedRequest("/media", "file", 1024 * 1024), testEnv);
    expect(okRes.status).toBe(201);
    expect(await countAssets()).toBe(1);
  });

  it("server/ISC-12: keeps a shared R2 object when an identical concurrent upload already saved its row", async () => {
    const { token } = await seed();
    const deletedKeys: string[] = [];

    const racingApp = createApp({
      createMediaStore: (bucket) => {
        const inner = new R2MediaStore(bucket);
        return {
          put: (key, bytes, contentType) => inner.put(key, bytes, contentType),
          get: (key) => inner.get(key),
          putStream: (key, chunks, type) => inner.putStream(key, chunks, type),
          size: (key) => inner.size(key),
          delete: async (key) => {
            deletedKeys.push(key);
            await inner.delete(key);
          },
        };
      },
      createRepos: (db) => {
        const realMedia = new D1MediaRepository(db);
        return {
          media: {
            findById: (id) => realMedia.findById(id),
            markDeleting: (sId, id) => realMedia.markDeleting(sId, id),
            delete: (sId, id) => realMedia.delete(sId, id),
            findBySha256: (sId, sha) => realMedia.findBySha256(sId, sha),
            list: (sId, opts) => realMedia.list(sId, opts),
            listAllBySite: (sId) => realMedia.listAllBySite(sId),
            updateEnrichment: (id, patch) => realMedia.updateEnrichment(id, patch),
            setRights: (siteId, id, rights) => realMedia.setRights(siteId, id, rights),
            // The other request saved the row under the same key, then ours fails transiently.
            create: async (input) => {
              await realMedia.create(input);
              throw new Error("D1_ERROR: network connection lost");
            },
          },
        };
      },
    });

    const fd = new FormData();
    fd.append("file", sampleImageFile("image/png", "shared.png", "shared-seed"));
    const res = await racingApp.fetch(
      new Request("http://localhost:8787/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      }),
      testEnv,
    );

    expect(res.status).toBe(201);
    const { url } = (await res.json()) as { url: string };
    expect(deletedKeys).toEqual([]);
    const key = url.replace("https://cdn-a.example.com/", "");
    expect(await testEnv.MEDIA.head(key)).not.toBeNull();
  });

  it("server/ISC-12: keeps multipart photos and their alt text in the order they were sent", async () => {
    const { app, token } = await seed();

    const form = new FormData();
    form.append("h", "entry");
    form.append("content", "Cat then dog");
    form.append("photo", sampleImageFile("image/jpeg", "cat.jpg", "cat"));
    form.append("photo", "https://images.example.org/dog.jpg");
    form.append("mp-photo-alt", "Cat");
    form.append("mp-photo-alt", "Dog");
    const createRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      }),
      testEnv,
    );
    expect(createRes.status).toBe(201);

    const row = await testEnv.DB.prepare("SELECT photos_json FROM posts WHERE canonical_url = ?")
      .bind(createRes.headers.get("location"))
      .first<{ photos_json: string }>();
    const photos = JSON.parse(row!.photos_json) as Array<{ value: string; alt?: string }>;
    expect(photos).toHaveLength(2);
    expect(photos[0]!.value).toMatch(
      /^https:\/\/cdn-a\.example\.com\/.+-cat-[0-9a-f]{8}-w960\.webp$/,
    );
    expect(photos[0]!.alt).toBe("Cat");
    expect(photos[1]).toEqual({ value: "https://images.example.org/dog.jpg", alt: "Dog" });
  });
});
