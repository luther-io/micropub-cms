import { normalizeSiteUrl, type SiteRecord, type SiteRepository } from "./site-repo";

export type ResolveSiteResult =
  | { ok: true; site: SiteRecord }
  | { ok: false; status: 400 | 403; error: string; errorDescription: string };

export async function resolveTargetSite(
  siteRepo: SiteRepository,
  params: {
    userId: string;
    tokenSiteId?: string | null;
    mpDestination?: string | null;
  },
): Promise<ResolveSiteResult> {
  const destinationRaw = params.mpDestination?.trim();
  if (destinationRaw) {
    let normalizedDest: string;
    try {
      normalizedDest = normalizeSiteUrl(destinationRaw);
    } catch {
      return {
        ok: false,
        status: 400,
        error: "invalid_request",
        errorDescription: `Invalid mp-destination URL: ${destinationRaw}`,
      };
    }

    const site = await siteRepo.findByUserAndUrl(params.userId, normalizedDest);
    if (!site) {
      return {
        ok: false,
        status: 400,
        error: "invalid_request",
        errorDescription: `Unknown mp-destination site: ${destinationRaw}`,
      };
    }

    if (params.tokenSiteId && site.id !== params.tokenSiteId) {
      return {
        ok: false,
        status: 403,
        error: "forbidden",
        errorDescription: "Access token is pinned to a different site",
      };
    }

    return { ok: true, site };
  }

  if (params.tokenSiteId) {
    const pinnedSite = await siteRepo.findByIdForUser(params.tokenSiteId, params.userId);
    if (!pinnedSite) {
      return {
        ok: false,
        status: 400,
        error: "invalid_request",
        errorDescription: "Site pinned to this access token no longer exists",
      };
    }
    return { ok: true, site: pinnedSite };
  }

  const defaultSite = await siteRepo.findDefaultForUser(params.userId);
  if (!defaultSite) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      errorDescription: "No site is configured for this account yet",
    };
  }

  return { ok: true, site: defaultSite };
}
