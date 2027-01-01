import { Buffer } from "node:buffer";
import { Hono } from "hono";
import { requireBearerToken } from "../auth/bearer";
import { resolveTargetSiteOrError } from "../auth/guards";
import { BodyTooLargeError } from "../body-limit";
import {
  getAppConfig,
  getAppRepos,
  getImageProcessor,
  getMediaStore,
  getOriginalsStore,
  type AppEnv,
} from "../context";
import {
  buildMediaUrl,
  buildPublicMediaVariants,
  isMediaKey,
  MAX_MEDIA_BYTES,
  MediaError,
  storeMediaAsset,
} from "../media/media-service";
import type { MediaAssetRecord } from "../media/media-repo";
import { IMMUTABLE_CACHE_CONTROL, type ByteRange } from "../media/media-store";
import { createLocationLookup } from "../media/location";
import { MalformedMultipartError, readMultipart } from "../media/multipart-stream";
import {
  createVideoAsset,
  detectVideoContentType,
  MAX_VIDEO_BYTES,
  stageVideo,
  type StagedVideo,
  type VideoContentType,
} from "../media/video";

export const MEDIA_FILES_PATH = "/media-files";

export function createMediaRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/media", requireBearerToken(["media", "read", "create"], "any"), async (c) => {
    const config = getAppConfig(c);
    const { media: mediaRepo } = getAppRepos(c);

    const q = c.req.query("q");
    if (q !== "source") {
      return c.json(
        {
          error: "invalid_request",
          error_description: `Unsupported or missing query parameter q=${q ?? ""}`,
        },
        400,
      );
    }

    const resolved = await resolveTargetSiteOrError(c);
    if (!resolved.ok) return resolved.response;

    const rawLimit = Number.parseInt(c.req.query("limit") ?? "20", 10);
    const rawOffset = Number.parseInt(c.req.query("offset") ?? "0", 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 20;
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

    const { items, total } = await mediaRepo.list(resolved.site.id, { limit, offset });

    return c.json({
      items: items.map((asset) => ({
        url: buildMediaUrl(resolved.site, config.mediaBaseUrl, asset.r2Key),
        published: asset.createdAt,
        name: asset.filename,
        "content-type": asset.contentType,
        size: asset.sizeBytes,
        width: asset.width,
        height: asset.height,
        variants: buildPublicMediaVariants(resolved.site, config.mediaBaseUrl, asset.variants),
        exif: asset.exif,
        location: asset.location,
        rights: asset.rights,
        ...(asset.video && {
          status: asset.video.status,
          duration: asset.video.durationSeconds,
        }),
      })),
      paging: { limit, offset, total, hasMore: offset + items.length < total },
    });
  });

  app.post("/media", requireBearerToken(["media", "create"], "any"), async (c) => {
    const config = getAppConfig(c);
    const { tokens, media: mediaRepo } = getAppRepos(c);
    const authToken = c.get("authToken");

    const acceptsVideo = Boolean(c.env.VIDEO_CONVERTER);
    // Multipart framing adds a little overhead on top of the file itself.
    const maxBodyBytes = (acceptsVideo ? MAX_VIDEO_BYTES : MAX_MEDIA_BYTES) + 64 * 1024;
    const tooLarge = () =>
      c.json(
        {
          error: "invalid_request",
          error_description: `File exceeds the ${acceptsVideo ? 90 : 20} MB upload limit`,
        },
        413,
      );
    const declaredLength = Number.parseInt(c.req.header("Content-Length") ?? "", 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) return tooLarge();

    const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return c.json(
        {
          error: "invalid_request",
          error_description: "Expected multipart/form-data with a file part",
        },
        400,
      );
    }

    const originalsStore = getOriginalsStore(c);
    let file: File | StagedVideo | undefined;
    let formDestination: string | null = null;
    let saved = false;
    try {
      for await (const part of readMultipart(c.req.raw, maxBodyBytes)) {
        if (part.name === "file" && part.filename !== undefined && !file) {
          file = await receiveFile(part.filename, part.body, (type, chunks) =>
            stageVideo(originalsStore, authToken.siteId, part.filename!, type, chunks),
          );
        } else if (part.name === "mp-destination" || part.name === "mp-destination[]") {
          if (part.filename !== undefined) throw new MalformedMultipartError();
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          for await (const chunk of part.body) {
            bytes += chunk.length;
            if (bytes > 4096) throw new MalformedMultipartError();
            chunks.push(chunk);
          }
          const value = Buffer.concat(chunks).toString();
          if (formDestination !== null && value !== formDestination) {
            return c.json(
              { error: "invalid_request", error_description: "Conflicting mp-destination fields" },
              400,
            );
          }
          formDestination = value;
        } else {
          for await (const _ of part.body);
        }
      }
      if (!file) {
        return c.json(
          { error: "invalid_request", error_description: "Missing file part named file" },
          400,
        );
      }

      // A large upload can outlive the grant that started it.
      const current = await tokens.findByIdForUser(authToken.id, authToken.userId);
      if (!current || current.revokedAt) return c.json({ error: "unauthorized" }, 401);
      const resolved = await resolveTargetSiteOrError(c, formDestination);
      if (!resolved.ok) return resolved.response;

      let asset: MediaAssetRecord;
      if (file instanceof File) {
        asset = await storeMediaAsset({
          mediaRepo,
          mediaStore: getMediaStore(c),
          originalsStore,
          imageProcessor: getImageProcessor(c),
          site: resolved.site,
          lookupLocation: createLocationLookup(c, resolved.site),
          file,
        });
      } else {
        // Only pinned uploads already have their permanent storage key.
        saved = authToken.siteId !== null;
        asset = await createVideoAsset({
          env: c.env,
          mediaRepo,
          originalsStore,
          siteId: resolved.site.id,
          staged: file,
        });
      }
      const url = buildMediaUrl(resolved.site, config.mediaBaseUrl, asset.r2Key);
      return c.json({ url }, 201, { Location: url });
    } catch (error) {
      if (error instanceof BodyTooLargeError) return tooLarge();
      if (error instanceof MalformedMultipartError) {
        return c.json(
          { error: "invalid_request", error_description: "Malformed multipart request body" },
          400,
        );
      }
      if (error instanceof MediaError) {
        return c.json({ error: error.code, error_description: error.message }, error.status);
      }
      throw error;
    } finally {
      if (file && !(file instanceof File) && !saved) {
        await originalsStore.delete(file.key).catch(() => {});
      }
    }

    /** Images are small enough to hold in memory. Videos go straight to storage. */
    async function receiveFile(
      filename: string,
      body: AsyncGenerator<Uint8Array, void>,
      stage: (type: VideoContentType, chunks: AsyncIterable<Uint8Array>) => Promise<StagedVideo>,
    ): Promise<File | StagedVideo> {
      const head: Uint8Array[] = [];
      let size = 0;
      while (size < 12) {
        const { done, value } = await body.next();
        if (done) break;
        head.push(value);
        size += value.length;
      }
      const type = acceptsVideo ? detectVideoContentType(Buffer.concat(head)) : null;
      if (type) {
        return stage(
          type,
          (async function* () {
            yield* head;
            yield* body;
          })(),
        );
      }
      for await (const chunk of body) {
        size += chunk.length;
        if (size > MAX_MEDIA_BYTES) {
          throw new MediaError(413, "invalid_request", "File exceeds the 20 MB upload limit");
        }
        head.push(chunk);
      }
      return new File(head, filename);
    }
  });

  // Public read-only delivery for local dev and deployments without a CDN domain on the bucket.
  app.get(`${MEDIA_FILES_PATH}/*`, async (c) => {
    let key: string;
    try {
      key = decodeURIComponent(c.req.path.slice(MEDIA_FILES_PATH.length + 1));
    } catch {
      return c.notFound();
    }
    // Only Media Asset keys are served, and anything else is rejected before touching storage.
    if (!isMediaKey(key)) return c.notFound();

    const store = getMediaStore(c);
    // Safari only plays videos from servers that answer range requests.
    const header = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("Range")?.trim() ?? "");
    let range: ByteRange | undefined;
    let total = 0;
    if (header && (header[1] || header[2])) {
      const size = await store.size(key);
      if (size === null) return c.notFound();
      total = size;
      const [, first, last] = header;
      const start = first ? Number(first) : Math.max(0, size - Number(last));
      const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
      if (start > end) {
        return c.body(null, 416, { "Content-Range": `bytes */${size}` });
      }
      range = { offset: start, length: end - start + 1 };
    }
    const object = await store.get(key, range);
    if (!object) return c.notFound();

    return new Response(object.body, {
      status: range ? 206 : 200,
      headers: {
        "Content-Type": object.contentType,
        "Content-Length": String(range?.length ?? object.size),
        "Accept-Ranges": "bytes",
        ...(range && {
          "Content-Range": `bytes ${range.offset}-${range.offset + range.length - 1}/${total}`,
        }),
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
        ETag: object.etag,
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return app;
}
