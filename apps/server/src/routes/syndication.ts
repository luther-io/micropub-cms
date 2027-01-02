import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireBearerToken } from "../auth/bearer";
import { hasRequiredScopes, resolveTargetSiteOrError } from "../auth/guards";
import { getAppRepos, type AppEnv } from "../context";
import { results, retryFailure } from "../ferryman/results";

export const syndicationRoute = new Hono<AppEnv>();

async function target(c: Context<AppEnv>) {
  c.header("Cache-Control", "no-store");
  const query = new URL(c.req.url).searchParams;
  const url = query.get("url");
  if (
    !url ||
    query.getAll("url").length !== 1 ||
    [...query.keys()].some((k) => !["url", "mp-destination"].includes(k))
  )
    return c.json(
      {
        error: "invalid_request",
        error_description: "Supply a post URL and optional mp-destination.",
      },
      400,
    );
  const site = await resolveTargetSiteOrError(c);
  if (!site.ok) return site.response;
  const post = await getAppRepos(c).posts.findByUrl(site.site.id, url);
  if (!post) return c.json({ error: "not_found" }, 404);
  if (
    (post.status === "draft" || post.visibility === "private") &&
    !hasRequiredScopes(c.get("authToken").scopes, ["draft", "create", "update"], "any")
  )
    return c.json({ error: "insufficient_scope" }, 403);
  return post;
}

syndicationRoute.get("/syndication", requireBearerToken(["read"]), async (c) => {
  const post = await target(c);
  if (post instanceof Response) return post;
  const canRetry = c.get("authToken").scopes.includes("update");
  const status = (await results(c.env.DB, [post.id], canRetry)).get(post.id);
  return c.json({ url: post.canonicalUrl, sharing: status ?? null });
});

const retrySchema = z.object({ retryId: z.string().regex(/^[a-f0-9]{32}$/) }).strict();
syndicationRoute.post("/syndication/retry", requireBearerToken(["update"]), async (c) => {
  const post = await target(c);
  if (post instanceof Response) return post;
  const request = retrySchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success)
    return c.json({ error: "invalid_request", error_description: "Supply only retryId." }, 400);
  if (!(await retryFailure(c.env, post, request.data.retryId)))
    return c.json(
      {
        error: "conflict",
        error_description: "Check the public page and reload the sharing status.",
      },
      409,
    );
  return c.body(null, 204);
});
