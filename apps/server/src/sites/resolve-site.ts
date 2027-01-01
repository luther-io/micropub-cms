import type { AccessTokenRecord } from "../auth/token-repo";
import type { SiteRecord, SiteRepository } from "./site-repo";

type SiteAccess = Pick<AccessTokenRecord, "userId" | "siteId" | "grant">;

export function destinationUid(serverBaseUrl: string, siteId: string) {
  return `${serverBaseUrl}/destinations/${encodeURIComponent(siteId)}`;
}

export function grantedSites(owned: SiteRecord[], token: SiteAccess) {
  if (token.siteId) return owned.filter((site) => site.id === token.siteId);
  if (!token.grant) return [];
  if (token.grant.mode === "all") return owned;
  const selected = new Set(token.grant.sites.map(({ id }) => id));
  return owned.filter(({ id }) => selected.has(id));
}

export async function authorizedSites(sites: SiteRepository, token: SiteAccess) {
  if (token.siteId) {
    const site = await sites.findByIdForUser(token.siteId, token.userId);
    return site ? [site] : [];
  }
  return grantedSites(await sites.listByUser(token.userId), token);
}

export type ResolveSiteResult =
  | { ok: true; site: SiteRecord }
  | { ok: false; status: 400 | 403; error: string; errorDescription: string };

export async function resolveTargetSite(
  siteRepo: SiteRepository,
  token: SiteAccess,
  serverBaseUrl: string,
  destinations: readonly string[],
): Promise<ResolveSiteResult> {
  const requested = destinations[0];
  if (
    requested !== undefined &&
    (!requested.startsWith(`${serverBaseUrl}/destinations/`) ||
      destinations.some((value) => value !== requested))
  ) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      errorDescription: "Use one exact mp-destination UID from q=config.",
    };
  }

  const sites = await authorizedSites(siteRepo, token);
  if (requested === undefined && sites.length > 1 && !sites.some((site) => site.isDefault)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      errorDescription: "Specify mp-destination to choose an authorized Site.",
    };
  }
  const site =
    requested !== undefined
      ? sites.find(({ id }) => destinationUid(serverBaseUrl, id) === requested)
      : sites.length === 1
        ? sites[0]
        : sites.find((s) => s.isDefault);
  if (!site) {
    return {
      ok: false,
      status: 403,
      error: "forbidden",
      errorDescription: "This token cannot access the requested Site.",
    };
  }
  return { ok: true, site };
}
