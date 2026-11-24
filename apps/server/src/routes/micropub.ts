import { Hono } from "hono";
import { hasRequiredScopes, requireBearerToken, type AuthTokenVariables } from "../auth/bearer";
import type { Bindings } from "../env";
import { parseConfig } from "../env";
import { MicropubError, parseMicropubPostRequest } from "../posts/mf2";
import { D1PostRepository } from "../posts/post-repo";
import { allocateUniqueSlug, buildCanonicalUrl, deriveBaseSlug } from "../posts/slug";
import { resolveTargetSite } from "../sites/resolve-site";
import { D1SiteRepository } from "../sites/site-repo";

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

    if (q === "category") {
      const resolved = await resolveTargetSite(siteRepo, {
        userId: authToken.userId,
        tokenSiteId: authToken.siteId,
        mpDestination: c.req.query("mp-destination"),
      });
      if (!resolved.ok) {
        return c.json({ error: resolved.error, error_description: resolved.errorDescription }, resolved.status);
      }

      const categories = await postRepo.listDistinctTags(resolved.site.id);
      return c.json({ categories });
    }

    return c.json(
      { error: "invalid_request", error_description: `Unsupported or missing query parameter q=${q ?? ""}` },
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
      return c.json(
        { error: "invalid_request", error_description: `Action ${payload.action} not yet implemented` },
        400,
      );
    }

    if (!hasRequiredScopes(authToken.scopes, ["create"], "all")) {
      return c.json(
        { error: "insufficient_scope", error_description: "Missing required scope: create", scope: "create" },
        403,
      );
    }

    const resolved = await resolveTargetSite(siteRepo, {
      userId: authToken.userId,
      tokenSiteId: authToken.siteId,
      mpDestination: payload.data.mpDestination ?? c.req.query("mp-destination"),
    });
    if (!resolved.ok) {
      return c.json({ error: resolved.error, error_description: resolved.errorDescription }, resolved.status);
    }

    const baseSlug = deriveBaseSlug({
      mpSlug: payload.data.mpSlug,
      title: payload.data.title,
      content: payload.data.content,
      photos: payload.data.photos,
      bookmarkOf: payload.data.bookmarkOf,
      inReplyTo: payload.data.inReplyTo,
    });
    const slug = await allocateUniqueSlug(postRepo, resolved.site.id, payload.data.type, baseSlug);
    const canonicalUrl = buildCanonicalUrl(resolved.site.siteUrl, payload.data.type, slug);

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
  });

  return app;
}
