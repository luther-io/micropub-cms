import { Hono, type Context } from "hono";
import { requireBearerToken } from "../auth/bearer";
import { assertTokenScopes, hasRequiredScopes, resolveTargetSiteOrError } from "../auth/guards";
import {
  getAppConfig,
  getAppRepos,
  getDeployHookNotifier,
  getImageProcessor,
  getMediaStore,
  getOriginalsStore,
  type AppEnv,
} from "../context";
import type { DeployHookEvent } from "../deploy/deploy-hook";
import { startWait as schedule } from "../syndication/publication";
import type { SiteRecord } from "../sites/site-repo";
import { createLocationLookup } from "../media/location";
import {
  buildMediaUrl,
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
  parseMicropubPostRequest,
  toMicroformatsEntry,
} from "../posts/mf2";
import { allocateUniqueSlug, buildCanonicalUrl, deriveBaseSlug } from "../posts/slug";
import {
  nextMonotonicTimestamp,
  POST_TYPE_DEFINITIONS,
  type PhotoItem,
  type PostRecord,
} from "../posts/types";

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint failed/i.test(error.message);
}

/** Whether an update changed anything a site build would render, ignoring the updated timestamp. */
function hasPublicChange(before: PostRecord, after: PostRecord): boolean {
  return (
    before.status !== after.status ||
    before.title !== after.title ||
    before.summary !== after.summary ||
    before.content !== after.content ||
    before.contentFormat !== after.contentFormat ||
    before.bookmarkOf !== after.bookmarkOf ||
    before.inReplyTo !== after.inReplyTo ||
    before.publishedAt !== after.publishedAt ||
    JSON.stringify(before.tags) !== JSON.stringify(after.tags) ||
    JSON.stringify(before.photos) !== JSON.stringify(after.photos)
  );
}

async function schedulePublication(c: Context<AppEnv>, post: PostRecord) {
  try {
    await schedule(c.env, post);
  } catch (error) {
    console.error("Could not schedule publication", {
      siteId: post.siteId,
      postId: post.id,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

function scheduleDeployHook(
  c: Context<AppEnv>,
  site: SiteRecord,
  event: DeployHookEvent,
  postUrl: string,
): void {
  const deployWebhookUrl = site.deployWebhookUrl;
  if (!deployWebhookUrl) return;

  const notifier = getDeployHookNotifier(c);
  const task = Promise.resolve()
    .then(() =>
      notifier.notify({
        siteId: site.id,
        siteUrl: site.siteUrl,
        deployWebhookUrl,
        event,
        postUrl,
      }),
    )
    .catch((error: unknown) => {
      console.warn("Deploy hook notifier rejected", {
        siteId: site.id,
        event,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    });

  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task;
  }
}

export function createMicropubRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/micropub", requireBearerToken(["read", "create", "update"], "any"), async (c) => {
    const config = getAppConfig(c);
    const { sites: siteRepo, posts: postRepo } = getAppRepos(c);
    const authToken = c.get("authToken");
    const q = c.req.query("q");

    if (q === "config") {
      const allSites = await siteRepo.listByUser(authToken.userId);
      const visibleSites = allSites.filter((s) => s.id === authToken.siteId);

      return c.json({
        "media-endpoint": `${config.serverBaseUrl}/media`,
        destination: visibleSites.map((s) => ({ uid: s.siteUrl, name: s.name })),
        "post-types": POST_TYPE_DEFINITIONS.map(({ type, name }) => ({ type, name })),
        "syndicate-to": [],
      });
    }

    if (q === "syndicate-to") {
      return c.json({ "syndicate-to": [] });
    }

    const canReadDrafts = hasRequiredScopes(authToken.scopes, ["draft", "create", "update"], "any");

    if (q === "category") {
      const resolved = await resolveTargetSiteOrError(c, siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: c.req.query("mp-destination"),
      });
      if (!resolved.ok) return resolved.response;

      const categories = await postRepo.listDistinctTags(resolved.site.id, canReadDrafts);
      return c.json({ categories });
    }

    if (q === "source") {
      const resolved = await resolveTargetSiteOrError(c, siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: c.req.query("mp-destination"),
      });
      if (!resolved.ok) return resolved.response;

      const targetUrl = c.req.query("url")?.trim();
      if (targetUrl) {
        const post = await postRepo.findByUrl(resolved.site.id, targetUrl);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if (post.status === "draft" && !canReadDrafts) {
          const denied = assertTokenScopes(
            c,
            authToken,
            ["draft"],
            "all",
            "Draft access requires draft, create, or update scope",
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

      if (wantsDrafts && !canReadDrafts) {
        const denied = assertTokenScopes(
          c,
          authToken,
          ["draft"],
          "all",
          "Draft access requires draft, create, or update scope",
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
        statusOnly,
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
    const { sites: siteRepo, posts: postRepo, media: mediaRepo } = getAppRepos(c);

    let payload;
    try {
      payload = await parseMicropubPostRequest(c.req.raw);
    } catch (error) {
      if (error instanceof MicropubError) {
        return c.json({ error: error.code, error_description: error.message }, error.status);
      }
      throw error;
    }

    if (payload.kind === "action") {
      const targetUrl = typeof payload.raw.url === "string" ? payload.raw.url.trim() : "";
      if (!targetUrl) {
        return c.json(
          { error: "invalid_request", error_description: "Action requires a url" },
          400,
        );
      }

      const resolved = await resolveTargetSiteOrError(c, siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: payload.mpDestination ?? c.req.query("mp-destination"),
      });
      if (!resolved.ok) return resolved.response;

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
            const updated = await postRepo.update(post.id, resolved.site.id, patch, post.updatedAt);
            if (updated) {
              if (
                (post.status === "published" || updated.status === "published") &&
                hasPublicChange(post, updated)
              ) {
                const hookEvent: DeployHookEvent =
                  post.status === "draft"
                    ? "post.published"
                    : updated.status === "draft"
                      ? "post.unpublished"
                      : "post.updated";
                scheduleDeployHook(c, resolved.site, hookEvent, updated.canonicalUrl);
                if (hookEvent === "post.published") await schedulePublication(c, updated);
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
        const deleted = await postRepo.softDelete(
          post.id,
          resolved.site.id,
          new Date().toISOString(),
        );
        if (deleted && post.status === "published") {
          scheduleDeployHook(c, resolved.site, "post.deleted", post.canonicalUrl);
        }
        return c.json({ deleted: true }, 200);
      }

      if (payload.action === "undelete") {
        const denied = assertTokenScopes(c, authToken, ["delete"]);
        if (denied) return denied;

        const post = await postRepo.findByUrl(resolved.site.id, targetUrl, true);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if (post.deletedAt) {
          const restored = await postRepo.undelete(
            post.id,
            resolved.site.id,
            nextMonotonicTimestamp(post.updatedAt),
          );
          if (restored && post.status === "published") {
            scheduleDeployHook(c, resolved.site, "post.undeleted", post.canonicalUrl);
          }
        }
        return c.json({ url: post.canonicalUrl }, 200);
      }

      return c.json(
        { error: "invalid_request", error_description: `Unsupported action: ${payload.action}` },
        400,
      );
    }

    const denied = assertTokenScopes(c, authToken, ["create"]);
    if (denied) return denied;

    const resolved = await resolveTargetSiteOrError(c, siteRepo, {
      userId: authToken.userId,
      tokenSiteId: authToken.siteId,
      mpDestination: payload.data.mpDestination ?? c.req.query("mp-destination"),
    });
    if (!resolved.ok) return resolved.response;

    const photos: PhotoItem[] = [...payload.data.photos];
    if (payload.data.photoFiles.length > 0) {
      const mediaStore = getMediaStore(c);
      const originalsStore = getOriginalsStore(c);
      const imageProcessor = getImageProcessor(c);
      const defaultMediaBaseUrl = getAppConfig(c).mediaBaseUrl;
      try {
        // Validate all uploaded images before storing any so partial failures leave R2/D1 untouched.
        const prepared: Array<{ upload: PreparedMediaUpload; index: number; alt?: string }> = [];
        let totalBytes = 0;
        for (const { file, index, alt } of payload.data.photoFiles) {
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
      mpSlug: payload.data.mpSlug,
      title: payload.data.title,
      content: payload.data.content,
      photos,
      bookmarkOf: payload.data.bookmarkOf,
      inReplyTo: payload.data.inReplyTo,
    });

    const maxCreateAttempts = 5;
    for (let attempt = 0; attempt < maxCreateAttempts; attempt++) {
      const slug = await allocateUniqueSlug(
        postRepo,
        resolved.site.id,
        payload.data.type,
        baseSlug,
      );
      const canonicalUrl = buildCanonicalUrl(resolved.site.siteUrl, payload.data.type, slug);

      try {
        const created = await postRepo.create({
          siteId: resolved.site.id,
          type: payload.data.type,
          slug,
          canonicalUrl,
          status: payload.data.status,
          title: payload.data.title,
          summary: payload.data.summary,
          content: payload.data.content,
          contentFormat: payload.data.contentFormat,
          photos,
          bookmarkOf: payload.data.bookmarkOf,
          inReplyTo: payload.data.inReplyTo,
          tags: payload.data.tags,
          publishedAt: payload.data.publishedAt,
        });
        if (payload.data.status === "published") {
          scheduleDeployHook(c, resolved.site, "post.created", canonicalUrl);
          await schedulePublication(c, created);
        }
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
