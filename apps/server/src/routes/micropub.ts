import { Hono } from "hono";
import { hasRequiredScopes, requireBearerToken, type AuthTokenVariables } from "../auth/bearer";
import type { Bindings } from "../env";
import { parseConfig } from "../env";
import {
  applyMicropubUpdate,
  filterProperties,
  MicropubError,
  parseMicropubPostRequest,
  toMicroformatsEntry,
} from "../posts/mf2";
import { D1PostRepository } from "../posts/post-repo";
import { allocateUniqueSlug, buildCanonicalUrl, deriveBaseSlug } from "../posts/slug";
import { resolveTargetSite } from "../sites/resolve-site";
import { D1SiteRepository } from "../sites/site-repo";

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint failed/i.test(error.message);
}

export function createMicropubRoutes(): Hono<{
  Bindings: Bindings;
  Variables: AuthTokenVariables;
}> {
  const app = new Hono<{ Bindings: Bindings; Variables: AuthTokenVariables }>();

  app.get("/micropub", requireBearerToken(["read", "create", "update"], "any"), async (c) => {
    const config = parseConfig(c.env);
    const authToken = c.get("authToken");
    const q = c.req.query("q");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const postRepo = new D1PostRepository(c.env.DB);

    if (q === "config") {
      const allSites = await siteRepo.listByUser(authToken.userId);
      const visibleSites = authToken.siteId
        ? allSites.filter((s) => s.id === authToken.siteId)
        : allSites;

      return c.json({
        "media-endpoint": `${config.serverBaseUrl}/media`,
        destination: visibleSites.map((s) => ({ uid: s.siteUrl, name: s.name })),
        "post-types": [
          { type: "article", name: "Article" },
          { type: "note", name: "Note" },
          { type: "photo", name: "Photo" },
          { type: "bookmark", name: "Bookmark" },
          { type: "reply", name: "Reply" },
        ],
        "syndicate-to": [],
      });
    }

    if (q === "syndicate-to") {
      return c.json({ "syndicate-to": [] });
    }

    const canReadDrafts = hasRequiredScopes(authToken.scopes, ["draft", "create", "update"], "any");

    if (q === "category") {
      const resolved = await resolveTargetSite(siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: c.req.query("mp-destination"),
      });
      if (!resolved.ok) {
        return c.json(
          { error: resolved.error, error_description: resolved.errorDescription },
          resolved.status,
        );
      }

      const categories = await postRepo.listDistinctTags(resolved.site.id, canReadDrafts);
      return c.json({ categories });
    }

    if (q === "source") {
      const resolved = await resolveTargetSite(siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: c.req.query("mp-destination"),
      });
      if (!resolved.ok) {
        return c.json(
          { error: resolved.error, error_description: resolved.errorDescription },
          resolved.status,
        );
      }

      const targetUrl = c.req.query("url")?.trim();
      if (targetUrl) {
        const post = await postRepo.findByUrl(resolved.site.id, targetUrl);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if (post.status === "draft" && !canReadDrafts) {
          return c.json(
            {
              error: "insufficient_scope",
              error_description: "Draft access requires draft, create, or update scope",
              scope: "draft",
            },
            403,
          );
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
        return c.json(
          {
            error: "insufficient_scope",
            error_description: "Draft access requires draft, create, or update scope",
            scope: "draft",
          },
          403,
        );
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
    const siteRepo = new D1SiteRepository(c.env.DB);
    const postRepo = new D1PostRepository(c.env.DB);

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

      const resolved = await resolveTargetSite(siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: payload.mpDestination ?? c.req.query("mp-destination"),
      });
      if (!resolved.ok) {
        return c.json(
          { error: resolved.error, error_description: resolved.errorDescription },
          resolved.status,
        );
      }

      if (payload.action === "update") {
        if (!hasRequiredScopes(authToken.scopes, ["update"], "all")) {
          return c.json(
            {
              error: "insufficient_scope",
              error_description: "Missing required scope: update",
              scope: "update",
            },
            403,
          );
        }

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
        if (!hasRequiredScopes(authToken.scopes, ["delete"], "all")) {
          return c.json(
            {
              error: "insufficient_scope",
              error_description: "Missing required scope: delete",
              scope: "delete",
            },
            403,
          );
        }
        const post = await postRepo.findByUrl(resolved.site.id, targetUrl, false);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        await postRepo.softDelete(post.id, resolved.site.id, new Date().toISOString());
        return c.json({ deleted: true }, 200);
      }

      if (payload.action === "undelete") {
        if (!hasRequiredScopes(authToken.scopes, ["delete"], "all")) {
          return c.json(
            {
              error: "insufficient_scope",
              error_description: "Missing required scope: delete",
              scope: "delete",
            },
            403,
          );
        }
        const post = await postRepo.findByUrl(resolved.site.id, targetUrl, true);
        if (!post) {
          return c.json({ error: "invalid_request", error_description: "Post not found" }, 404);
        }
        if (post.deletedAt) {
          const nextTimeMs = Math.max(Date.now(), Date.parse(post.updatedAt) + 1);
          await postRepo.undelete(post.id, resolved.site.id, new Date(nextTimeMs).toISOString());
        }
        return c.json({ url: post.canonicalUrl }, 200);
      }

      return c.json(
        { error: "invalid_request", error_description: `Unsupported action: ${payload.action}` },
        400,
      );
    }

    if (!hasRequiredScopes(authToken.scopes, ["create"], "all")) {
      return c.json(
        {
          error: "insufficient_scope",
          error_description: "Missing required scope: create",
          scope: "create",
        },
        403,
      );
    }

    const resolved = await resolveTargetSite(siteRepo, {
      userId: authToken.userId,
      tokenSiteId: authToken.siteId,
      mpDestination: payload.data.mpDestination ?? c.req.query("mp-destination"),
    });
    if (!resolved.ok) {
      return c.json(
        { error: resolved.error, error_description: resolved.errorDescription },
        resolved.status,
      );
    }

    const baseSlug = deriveBaseSlug({
      mpSlug: payload.data.mpSlug,
      title: payload.data.title,
      content: payload.data.content,
      photos: payload.data.photos,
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
        await postRepo.create({
          siteId: resolved.site.id,
          type: payload.data.type,
          slug,
          canonicalUrl,
          status: payload.data.status,
          title: payload.data.title,
          summary: payload.data.summary,
          content: payload.data.content,
          contentFormat: payload.data.contentFormat,
          photos: payload.data.photos,
          bookmarkOf: payload.data.bookmarkOf,
          inReplyTo: payload.data.inReplyTo,
          tags: payload.data.tags,
          publishedAt: payload.data.publishedAt,
        });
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
