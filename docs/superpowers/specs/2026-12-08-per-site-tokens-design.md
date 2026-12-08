# Per-site access tokens with read-only / read-write presets

## Intent

Access tokens are managed from the site they belong to, and every token belongs to exactly one site. Creating a token is a simple choice: **Read-only** or **Read-write**. The six individual scopes stay available for advanced use. The owner has already revoked every all-sites token, and one site-pinned token remains.

## Goals

- Each site has a Tokens page next to Posts and Media where its tokens are created, revoked and deleted.
- A token can never cover more than one site: not from the admin, not from IndieAuth sign-in, not from the JSON API.
- Creating a token takes one choice (Read-only / Read-write) instead of six checkboxes.

## Non-goals

- Changing the scope vocabulary (`create update delete media read draft`) or how Micropub enforces scopes.
- A schema change. `access_tokens.site_id` stays nullable at the database level; enforcement is in the application (see Constraints). The only migration is a one-time data cleanup (see Tokens without a site).
- Bulk token tools or token expiry.

## Anti-goals

- Any path that quietly creates an unpinned token, or treats an unpinned token as valid.
- Hiding the advanced scopes so deep that the existing "Media importer"-style use case becomes impossible.

## Constraints

- `site_id` is `REFERENCES sites(id) ON DELETE SET NULL` (`migrations/0003_access_tokens.sql`). Old revoked rows have `NULL`, and SQLite needs a table rebuild to add `NOT NULL`, so the app enforces it instead.
- `ON DELETE SET NULL` stays in the schema, but deleting a site now deletes its tokens explicitly (see Tokens without a site). As a backstop, Bearer auth rejects any token whose `site_id` is `NULL`.
- Many tests mint tokens through `POST /admin/tokens` (JSON). That endpoint stays as the scripted API, but `site_id` becomes required.
- Copy follows the sentence-case and plain-language rules already used in the admin. No personal identifiers in source (`ISC-20`).

## Approaches considered

- **A. Every token belongs to a site, everywhere (chosen).** Per-site Tokens pages, the top-level Tokens nav removed, IndieAuth consent requires a site, and the server rejects unpinned mints and unpinned Bearer tokens.
- **B. Per-site admin, consent can still grant all sites.** Smaller, but reintroduces the multi-site tokens the owner just removed.
- **C. Keep one Tokens page and require a site.** Least work, but tokens aren't managed from their site, which is the request.

The owner picked A.

## Design

### Routes

- `GET /admin/sites/:id/tokens`: the site's Tokens page (create form, then active and revoked tokens, with the existing All / Active / Revoked filter via `?status=`). Returns 404 for another user's site.
- `POST /admin/sites/:id/tokens`: create a token for that site. Uses the same validation and the one-time reveal page (`MintedTokenPage`) as today. "Back" returns to the site's Tokens page.
- `POST /admin/tokens/:id/revoke` and `/delete` keep their paths and redirect to the token's site Tokens page. If the token has no site, they redirect to `/admin/sites` (backstop only; such rows shouldn't exist after the cleanup).
- `GET /admin/tokens` (HTML) redirects to the default site's Tokens page, or to `/admin/sites` when there are no sites. With `Accept: application/json` it keeps returning the user's tokens.
- `POST /admin/tokens` (JSON API) requires `site_id`. A missing or unknown `site_id` returns 400 `invalid_request`.

### Navigation and overview

- Remove the top-level Tokens tab. Nav becomes Overview / Sites.
- Each site row on `/admin/sites` gets a Tokens button next to Posts and Media. The site sub-pages share the existing Posts / Media filter bar, extended with Tokens.
- The Overview "Active access tokens" card shows the count per site and links to each site's Tokens page. "Mint access token" in the Overview header goes to the default site's Tokens page.

### Access picker (admin create form and IndieAuth consent)

```
Access
( ) Read-only    Read posts and settings. For site builds.
(•) Read-write   Create, edit, delete and upload. For writing apps.
[ Choose scopes ▸ ]           ← <details>, collapsed by default
   [x] create  [x] update  [x] delete  [x] media  [x] read  [x] draft
```

- Read-only = `read`. Read-write = all six scopes. Picking one sets the checkboxes.
- Editing a checkbox so the set matches neither preset shows a third, otherwise hidden option, **Custom**, selected. The `<details>` opens when the form re-renders with a custom set.
- The checkboxes are the submitted values (`scopes`), so the form works without JavaScript: with JS off, the radios are hidden and the checkboxes show expanded.
- The existing "Authoring app", "Site build" and "Media importer" preset buttons are removed.
- Admin form default: Read-write. Consent default: whatever the app requested, shown as Read-only / Read-write / Custom.

### IndieAuth consent

- The site dropdown becomes required. It defaults to the default site and has no "All sites" option.
- With no sites configured, the consent screen blocks approval and links to `/admin/sites` (it currently only warns).
- The token-exchange path keeps storing the chosen `site_id`.

### Tokens without a site (owner's decision: delete them)

- Deleting a site **deletes** its access tokens instead of revoking them and clearing `site_id` (`site-repo.ts`, around line 298). Their audit history goes with them.
- A new migration, `0008_delete_unpinned_tokens.sql`, runs `DELETE FROM access_tokens WHERE site_id IS NULL;` once. This removes the owner's already-revoked all-sites tokens on each environment at its next deploy.
- No page lists tokens without a site.

### Enforcement

- The token repo's mint rejects a missing `siteId` (throws), so no caller can create an unpinned token.
- Bearer token verification rejects active tokens with `site_id IS NULL` as `401 invalid_token`.
- `resolveTargetSite` loses its unpinned branch. A token always resolves to its own site, and an `mp-destination` that doesn't match returns the existing "pinned to a different site" error.

### Copy

- Site page heading: "Access tokens for {site name}". Page title: "Access tokens — {site name} — Micropub CMS".
- The site delete dialog says "…and deletes its access tokens."
- Update `README.md`, `DEVELOPMENT.md`, `CONTEXT.md` (an Access Token belongs to one Site), and the Postman collection description to point at the site's Tokens page.

## Left to the builder

- Exact markup and CSS for the picker, consistent with the existing form and `pointer: coarse` touch-target rules.
- Whether the small enhancement script lives in the existing UI runtime script.
- Test reshaping: tests that mint without `site_id` add one, and new tests cover required site, per-site isolation (site A's page never lists site B's tokens), the redirect from `/admin/tokens`, rejection of unpinned Bearer tokens, and picker re-rendering with a custom set.
