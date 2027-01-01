import { z } from "zod";

const siteRevision = z.object({
  id: z.string().min(1),
  authRevision: z.number().int().nonnegative(),
});
const siteGrant = z.object({
  mode: z.enum(["all", "selected"]),
  sites: z.array(siteRevision).min(1),
  // A Site sign-in must still be current if the owner chose different Sites.
  origin: siteRevision.optional(),
});

export type SiteGrant = z.infer<typeof siteGrant>;

export function parseSiteGrant(raw: string): SiteGrant | null {
  const result = siteGrant.safeParse(JSON.parse(raw));
  return result.success ? result.data : null;
}

export function pinnedSite(grant: SiteGrant) {
  return grant.mode === "selected" && grant.sites.length === 1 ? grant.sites[0] : undefined;
}

export function grantRevisions(grant: SiteGrant) {
  return JSON.stringify(grant.origin ? [...grant.sites, grant.origin] : grant.sites);
}

// Check inside each INSERT so consent and exchange cannot race a rename or deletion.
export const CURRENT_SITES = `NOT EXISTS (
  SELECT 1 FROM json_each(?) AS approved
  LEFT JOIN sites AS s ON s.id = json_extract(approved.value, '$.id') AND s.user_id = ?
  WHERE s.id IS NULL OR s.auth_revision IS NOT json_extract(approved.value, '$.authRevision')
)`;
