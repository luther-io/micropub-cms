import { Hono } from "hono";
import { requireBearerToken } from "../auth/bearer";
import { authorizedSites, destinationUid } from "../sites/resolve-site";
import { assertTokenScopes, hasRequiredScopes, resolveTargetSiteOrError } from "../auth/guards";
import {
  getAppConfig,
  getAppRepos,
  getImageProcessor,
  getMediaStore,
  getOriginalsStore,
  type AppEnv,
} from "../context";
import type { DeployHookEvent } from "../deploy/deploy-hook";
import { createLocationLookup } from "../media/location";
import { isSiteVideo } from "../media/video";
import {
  buildMediaUrl,
  isMediaKey,
  MediaError,
  prepareMediaUpload,
  storePreparedMediaAsset,
  type PreparedMediaUpload,
} from "../media/media-service";
import {
  applyMicropubUpdate,
  filterProperties,
  MAX_MICROPUB_MULTIPART_BYTES,
  MicropubError,
  parseVisibility,
  moveEmbeddedVideos,
  parseMicropubPostRequest,
  toMicroformatsEntry,
} from "../posts/mf2";
import { scheduleTitle } from "../posts/page-title";
import { allocateUniqueSlug, buildCanonicalUrl, deriveBaseSlug } from "../posts/slug";
import {
  missingProperty,
  POST_TYPE_DEFINITIONS,
  isOnSite,
  POST_VISIBILITIES,
  type PhotoItem,
  type PostVisibility,
  type PostRecord,
  type VideoItem,
} from "../posts/types";
import { deletePost, restorePost, scheduleBuild, schedulePublication } from "./post-actions";

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint failed/i.test(error.message);
}

/** Whether an update changed anything a site build would render, ignoring the updated timestamp. */
function hasPublicChange(before: PostRecord, after: PostRecord): boolean {
  return (
    before.status !== after.status ||
    before.visibility !== after.visibility ||
    before.title !== after.title ||
    before.summary !== after.summary ||
    before.content !== after.content ||
    before.contentFormat !== after.contentFormat ||
    before.bookmarkOf !== after.bookmarkOf ||
    before.inReplyTo !== after.inReplyTo ||
    before.publishedAt !== after.publishedAt ||
    JSON.stringify(before.tags) !== JSON.stringify(after.tags) ||
    JSON.stringify(before.photos) !== JSON.stringify(after.photos) ||
    JSON.stringify(before.videos) !== JSON.stringify(after.videos)
  );
}

function addVideos(videos: readonly VideoItem[], added: readonly VideoItem[]): VideoItem[] {
  const urls = new Set(videos.map(({ value }) => value));
  return [...videos, ...added.filter(({ value }) => !urls.has(value))];
}

function checkMediaOwner(siteId: string, url: string) {
  // Match the key even when a Site has changed its media origin.
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return;
  }
  const key = path.split("/").slice(-4).join("/");
  if (isMediaKey(key) && !key.startsWith(`${siteId}/`)) {
    throw new MicropubError(403, "forbidden", "Media belongs to another Site.");
  }
}

export function createMicropubRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/micropub", requireBearerToken([]), async (c) => {
    const config = getAppConfig(c);
    const { sites: siteRepo, posts: postRepo } = getAppRepos(c);
    const authToken = c.get("authToken");
    const q = c.req.query("q");

    if (q !== "config" || !authToken.clientId) {
      const denied = assertTokenScopes(c, authToken, ["read", "create", "update"], "any");
      if (denied) return denied;
    }
    if (q === "config") {
      const visibleSites = await authorizedSites(siteRepo, authToken);
      if (!visibleSites.length) return c.json({ error: "unauthorized" }, 401);

      return c.json({
        "media-endpoint": `${config.serverBaseUrl}/media`,
        destination: visibleSites.map((s) => ({
          uid: destinationUid(config.serverBaseUrl, s.id),
          name: s.name,
          url: s.siteUrl,
        })),
        "post-types": POST_TYPE_DEFINITIONS.filter(
          ({ type }) => type !== "video" || c.env.VIDEO_CONVERTER,
        ).map(({ type, name }) => ({ type, name })),
        visibility: POST_VISIBILITIES,
        "syndicate-to": [],
      });
    }

    if (q === "syndicate-to") {
      return c.json({ "syndicate-to": [] });
    }

    const canReadDrafts = hasRequiredScopes(authToken.scopes, ["draft", "create", "update"], "any");

    if (q === "category") {
      const resolved = await resolveTargetSiteOrError(c);
      if (!resolved.ok) return resolved.response;

      const categories = await postRepo.listDistinctTags(resolved.site.id, canReadDrafts);
      return c.json({ categories });
    }

    if (q === "source") {
      const resolved = await resolveTargetSiteOrError(c);
      if (!resolved.ok) return resolved.response;

      const targetUrl = c.req.query("url")?.trim();
      if (targetUrl) {
        const post = await postRepo.findByUrl(resolved.site.id, targetUrl);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if ((post.status === "draft" || post.visibility === "private") && !canReadDrafts) {
          const denied = assertTokenScopes(
            c,
            authToken,
            ["draft"],
            "all",
            "Draft and private posts require draft, create, or update scope",
          );
          if (denied) return denied;
        }
        const entry = toMicroformatsEntry(post);
        const requestedProps = [
          ...(c.req.queries("properties[]") ?? []),
          ...(c.req.queries("properties") ?? []),
        ].filter(Boolean);
        if (requestedProps.length > 0) {
          return c.json(filterProperties(entry, requestedProps));
        }
        return c.json(entry);
      }

      const rawLimit = Number.parseInt(c.req.query("limit") ?? "20", 10);
      const rawOffset = Number.parseInt(c.req.query("offset") ?? "0", 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 20;
      const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

      const postStatusParam = c.req.query("post-status");
      const wantsDrafts =
        c.req.query("include_drafts") === "true" ||
        c.req.query("includeDrafts") === "true" ||
        postStatusParam === "all" ||
        postStatusParam === "draft";

      const visibilityParam = c.req.query("visibility");
      let visibility: PostVisibility[] | undefined;
      if (visibilityParam !== undefined && visibilityParam !== "all") {
        try {
          visibility = [parseVisibility(visibilityParam)];
        } catch (error) {
          if (!(error instanceof MicropubError)) throw error;
          return c.json({ error: error.code, error_description: error.message }, error.status);
        }
      }
      const wantsPrivate = visibilityParam === "all" || visibilityParam === "private";

      if ((wantsDrafts || wantsPrivate) && !canReadDrafts) {
        const denied = assertTokenScopes(
          c,
          authToken,
          ["draft"],
          "all",
          "Draft and private posts require draft, create, or update scope",
        );
        if (denied) return denied;
      }

      const statusOnly =
        postStatusParam === "draft"
          ? "draft"
          : postStatusParam === "published"
            ? "published"
            : undefined;

      const { items, total } = await postRepo.list(resolved.site.id, {
        limit,
        offset,
        includeDrafts: wantsDrafts,
        // Site builds use read-only tokens. Another post's build must not publish a missing video.
        onlyPlayable: !canReadDrafts,
        statusOnly,
        visibility,
        hideNonPublic: visibilityParam === undefined,
      });

      return c.json({
        items: items.map(toMicroformatsEntry),
        paging: {
          limit,
          offset,
          total,
          hasMore: offset + items.length < total,
        },
      });
    }

    return c.json(
      {
        error: "invalid_request",
        error_description: `Unsupported or missing query parameter q=${q ?? ""}`,
      },
      400,
    );
  });

  app.post("/micropub", requireBearerToken(["create", "update", "delete"], "any"), async (c) => {
    const authToken = c.get("authToken");
    const { posts: postRepo, media: mediaRepo } = getAppRepos(c);

    const isUploaded = (siteId: string) => (url: string) => {
      checkMediaOwner(siteId, url);
      return isSiteVideo(c.env.DB, siteId, url);
    };
    let payload;
    try {
      payload = await parseMicropubPostRequest(c.req.raw, Boolean(c.env.VIDEO_CONVERTER));
    } catch (error) {
      if (error instanceof MicropubError) {
        return c.json({ error: error.code, error_description: error.message }, error.status);
      }
      throw error;
    }

    const resolved = await resolveTargetSiteOrError(
      c,
      payload.kind === "action" ? payload.mpDestination : payload.data.mpDestination,
    );
    if (!resolved.ok) return resolved.response;

    if (payload.kind === "action") {
      const targetUrl = typeof payload.raw.url === "string" ? payload.raw.url.trim() : "";
      if (!targetUrl) {
        return c.json(
          { error: "invalid_request", error_description: "Action requires a url" },
          400,
        );
      }

      if (payload.action === "update") {
        const denied = assertTokenScopes(c, authToken, ["update"]);
        if (denied) return denied;

        const maxUpdateAttempts = 5;
        for (let attempt = 0; attempt < maxUpdateAttempts; attempt++) {
          const post = await postRepo.findByUrl(resolved.site.id, targetUrl, false);
          if (!post) {
            return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
          }

          try {
            const patch = applyMicropubUpdate(post, payload.raw);
            for (const item of [...(patch.photos ?? []), ...(patch.videos ?? [])]) {
              checkMediaOwner(resolved.site.id, item.value);
            }
            if (patch.content) {
              const embedded = await moveEmbeddedVideos(
                patch.content,
                isUploaded(resolved.site.id),
              );
              if (embedded.videos.length > 0) {
                patch.content = embedded.content;
                patch.videos = addVideos(patch.videos ?? post.videos, embedded.videos);
              }
            }
            const next = { ...post, ...patch };
            const missing = next.status === "published" ? missingProperty(next) : null;
            if (missing) {
              throw new MicropubError(
                400,
                "invalid_request",
                `A published ${post.type} post needs the ${missing} property. Add it, save the post as a draft, or delete the post.`,
              );
            }
            const updated = await postRepo.update(post.id, resolved.site.id, patch, post.updatedAt);
            if (updated) {
              if ((isOnSite(post) || isOnSite(updated)) && hasPublicChange(post, updated)) {
                const hookEvent: DeployHookEvent = !isOnSite(post)
                  ? "post.published"
                  : !isOnSite(updated)
                    ? "post.unpublished"
                    : "post.updated";
                await scheduleBuild(c, resolved.site, hookEvent, updated);
                // Replacing a video that couldn't be converted also releases a held post.
                await schedulePublication(c, updated);
              }
              return c.json({ url: updated.canonicalUrl }, 200);
            }
          } catch (error) {
            if (error instanceof MicropubError) {
              return c.json({ error: error.code, error_description: error.message }, error.status);
            }
            throw error;
          }
        }

        return c.json(
          { error: "conflict", error_description: "Concurrent post update conflict; please retry" },
          409,
        );
      }

      if (payload.action === "delete") {
        const denied = assertTokenScopes(c, authToken, ["delete"]);
        if (denied) return denied;

        const post = await postRepo.findByUrl(resolved.site.id, targetUrl, false);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        await deletePost(c, resolved.site, post);
        return c.json({ deleted: true }, 200);
      }

      if (payload.action === "undelete") {
        const denied = assertTokenScopes(c, authToken, ["delete"]);
        if (denied) return denied;

        const post = await postRepo.findByUrl(resolved.site.id, targetUrl, true);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if (post.deletedAt) await restorePost(c, resolved.site, post);
        return c.json({ url: post.canonicalUrl }, 200);
      }

      return c.json(
        { error: "invalid_request", error_description: `Unsupported action: ${payload.action}` },
        400,
      );
    }

    const denied = assertTokenScopes(c, authToken, ["create"]);
    if (denied) return denied;

    let data = payload.data;
    let embedded;
    try {
      for (const item of [...data.photos, ...data.videos]) {
        checkMediaOwner(resolved.site.id, item.value);
      }
      embedded = await moveEmbeddedVideos(data.content, isUploaded(resolved.site.id));
    } catch (error) {
      if (error instanceof MicropubError) {
        return c.json({ error: error.code, error_description: error.message }, error.status);
      }
      throw error;
    }
    if (embedded.videos.length > 0) {
      const type = data.type === "bookmark" || data.type === "reply" ? data.type : "video";
      data = {
        ...data,
        type,
        content: embedded.content,
        videos: addVideos(data.videos, embedded.videos),
      };
    }
    const photos: PhotoItem[] = [...data.photos];
    if (data.photoFiles.length > 0) {
      const mediaStore = getMediaStore(c);
      const originalsStore = getOriginalsStore(c);
      const imageProcessor = getImageProcessor(c);
      const defaultMediaBaseUrl = getAppConfig(c).mediaBaseUrl;
      try {
        // Validate all uploaded images before storing any so partial failures leave R2/D1 untouched.
        const prepared: Array<{ upload: PreparedMediaUpload; index: number; alt?: string }> = [];
        let totalBytes = 0;
        for (const { file, index, alt } of data.photoFiles) {
          const upload = await prepareMediaUpload(file);
          totalBytes += upload.bytes.length;
          if (totalBytes > MAX_MICROPUB_MULTIPART_BYTES) {
            throw new MediaError(
              413,
              "invalid_request",
              "Combined photo uploads exceed the 20 MB request limit",
            );
          }
          prepared.push(alt ? { upload, index, alt } : { upload, index });
        }

        // Indexes ascend, so each insert lands the photo at its original position.
        const lookupLocation = createLocationLookup(c, resolved.site);
        for (const { upload, index, alt } of prepared) {
          const asset = await storePreparedMediaAsset({
            mediaRepo,
            mediaStore,
            originalsStore,
            imageProcessor,
            site: resolved.site,
            lookupLocation,
            upload,
          });
          const value = buildMediaUrl(resolved.site, defaultMediaBaseUrl, asset.r2Key);
          photos.splice(index, 0, alt ? { value, alt } : { value });
        }
      } catch (error) {
        if (error instanceof MediaError) {
          return c.json({ error: error.code, error_description: error.message }, error.status);
        }
        throw error;
      }
    }

    const baseSlug = deriveBaseSlug({
      mpSlug: data.mpSlug,
      title: data.title,
      content: data.content,
      photos: [...photos, ...data.videos],
      bookmarkOf: data.bookmarkOf,
      inReplyTo: data.inReplyTo,
    });

    const maxCreateAttempts = 5;
    for (let attempt = 0; attempt < maxCreateAttempts; attempt++) {
      const slug = await allocateUniqueSlug(postRepo, resolved.site.id, data.type, baseSlug);
      const canonicalUrl = buildCanonicalUrl(resolved.site.siteUrl, data.type, slug);

      try {
        const created = await postRepo.create({
          siteId: resolved.site.id,
          type: data.type,
          slug,
          canonicalUrl,
          status: data.status,
          visibility: data.visibility,
          title: data.title,
          summary: data.summary,
          content: data.content,
          contentFormat: data.contentFormat,
          photos,
          videos: data.videos,
          bookmarkOf: data.bookmarkOf,
          inReplyTo: data.inReplyTo,
          tags: data.tags,
          publishedAt: data.publishedAt,
        });
        if (isOnSite(data)) {
          await scheduleBuild(c, resolved.site, "post.created", created);
          await schedulePublication(c, created);
        }
        await scheduleTitle(c.env, created);
        return c.json({ url: canonicalUrl }, 201, { Location: canonicalUrl });
      } catch (error) {
        if (isUniqueConstraintError(error) && attempt < maxCreateAttempts - 1) {
          continue;
        }
        throw error;
      }
    }

    return c.json(
      { error: "conflict", error_description: "Concurrent slug allocation conflict; please retry" },
      409,
    );
  });

  return app;
}
