import type { Context } from "hono";
import type { AccessTokenRecord } from "./token-repo";
import { resolveTargetSite } from "../sites/resolve-site";
import type { SiteRecord, SiteRepository } from "../sites/site-repo";

/** Check whether `grantedScopes` satisfies `requiredScopes` (`all` or `any`). */
export function hasRequiredScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[],
  mode: "all" | "any",
): boolean {
  if (requiredScopes.length === 0) return true;
  const granted = new Set(grantedScopes);
  return mode === "any"
    ? requiredScopes.some((s) => granted.has(s))
    : requiredScopes.every((s) => granted.has(s));
}

/** Format a standard Micropub `403 insufficient_scope` JSON error response. */
export function insufficientScopeResponse(
  c: Context,
  requiredScopes: readonly string[],
  description?: string,
): Response {
  const scopeStr = requiredScopes.join(" ");
  return c.json(
    {
      error: "insufficient_scope",
      error_description: description ?? `Missing required scope: ${scopeStr}`,
      scope: scopeStr,
    },
    403,
  );
}

/** Return a `403 insufficient_scope` response when `authToken` lacks `requiredScopes`, else `null`. */
export function assertTokenScopes(
  c: Context,
  authToken: AccessTokenRecord,
  requiredScopes: readonly string[],
  mode: "all" | "any" = "all",
  description?: string,
): Response | null {
  if (hasRequiredScopes(authToken.scopes, requiredScopes, mode)) {
    return null;
  }
  return insufficientScopeResponse(c, requiredScopes, description);
}

/** Resolve target Site for Micropub/Media requests or return the formatted JSON error response. */
export async function resolveTargetSiteOrError(
  c: Context,
  siteRepo: SiteRepository,
  params: {
    userId: string;
    tokenSiteId?: string | null;
    mpDestination?: string | null;
  },
): Promise<{ ok: true; site: SiteRecord } | { ok: false; response: Response }> {
  const resolved = await resolveTargetSite(siteRepo, params);
  if (!resolved.ok) {
    return {
      ok: false,
      response: c.json(
        { error: resolved.error, error_description: resolved.errorDescription },
        resolved.status,
      ),
    };
  }
  return { ok: true, site: resolved.site };
}
