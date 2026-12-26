import { Hono } from "hono";
import { requireBearerToken } from "../auth/bearer";
import { resolveTargetSiteOrError } from "../auth/guards";
import { BodyTooLargeError, readFormDataWithLimit } from "../body-limit";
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
import { IMMUTABLE_CACHE_CONTROL } from "../media/media-store";
import { createLocationLookup } from "../media/location";

export const MEDIA_FILES_PATH = "/media-files";

export function createMediaRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/media", requireBearerToken(["media", "read", "create"], "any"), async (c) => {
    const config = getAppConfig(c);
    const { sites: siteRepo, media: mediaRepo } = getAppRepos(c);
    const authToken = c.get("authToken");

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

    const resolved = await resolveTargetSiteOrError(c, siteRepo, {
      userId: authToken.userId,
      tokenSiteId: authToken.siteId,
      mpDestination: c.req.query("mp-destination"),
    });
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
      })),
      paging: { limit, offset, total, hasMore: offset + items.length < total },
    });
  });

  app.post("/media", requireBearerToken(["media", "create"], "any"), async (c) => {
    const config = getAppConfig(c);
    const { sites: siteRepo, media: mediaRepo } = getAppRepos(c);
    const authToken = c.get("authToken");

    // Multipart framing adds a little overhead on top of the file itself.
    const maxBodyBytes = MAX_MEDIA_BYTES + 64 * 1024;
    const tooLarge = () =>
      c.json(
        { error: "invalid_request", error_description: "File exceeds the 20 MB upload limit" },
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

    let formData: FormData;
    try {
      // Count bytes as they are read: Content-Length is optional and cannot be trusted alone.
      formData = await readFormDataWithLimit(c.req.raw, maxBodyBytes);
    } catch (error) {
      if (error instanceof BodyTooLargeError) return tooLarge();
      return c.json(
        { error: "invalid_request", error_description: "Malformed multipart request body" },
        400,
      );
    }

    const file = formData.get("file");
    if (!file || typeof file === "string") {
      return c.json(
        { error: "invalid_request", error_description: "Missing file part named file" },
        400,
      );
    }

    const formDestination = formData.get("mp-destination");
    const resolved = await resolveTargetSiteOrError(c, siteRepo, {
      userId: authToken.userId,
      tokenSiteId: authToken.siteId,
      mpDestination:
        typeof formDestination === "string" && formDestination.trim()
          ? formDestination
          : c.req.query("mp-destination"),
    });
    if (!resolved.ok) return resolved.response;

    try {
      const asset = await storeMediaAsset({
        mediaRepo,
        mediaStore: getMediaStore(c),
        originalsStore: getOriginalsStore(c),
        imageProcessor: getImageProcessor(c),
        site: resolved.site,
        lookupLocation: createLocationLookup(c, resolved.site),
        file,
      });
      const url = buildMediaUrl(resolved.site, config.mediaBaseUrl, asset.r2Key);
      return c.json({ url }, 201, { Location: url });
    } catch (error) {
      if (error instanceof MediaError) {
        return c.json({ error: error.code, error_description: error.message }, error.status);
      }
      throw error;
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

    const object = await getMediaStore(c).get(key);
    if (!object) return c.notFound();

    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": object.contentType,
        "Content-Length": String(object.size),
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
        ETag: object.etag,
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return app;
}
