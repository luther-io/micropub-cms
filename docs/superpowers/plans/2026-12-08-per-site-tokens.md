# Per-site access tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every access token belongs to exactly one site, is managed from that site's Tokens page, and is created with a Read-only / Read-write choice (individual scopes behind "Choose scopes").

**Architecture:** Enforce site pinning at the bottom first (token repo, Bearer auth, site resolution, data cleanup), then the entry points (JSON API, IndieAuth consent), then the UI (shared access picker, per-site Tokens page, nav and overview), then docs. Each task leaves `pnpm check` green.

**Tech Stack:** Hono + hono/jsx on Cloudflare Workers, D1, Vitest (workers pool), oxlint, oxfmt, pnpm. All paths below are relative to `apps/server/` unless they start with `/` or a repo-root file name.

**Spec:** `docs/superpowers/specs/2026-12-08-per-site-tokens-design.md`

## Global Constraints

- Scope vocabulary is unchanged: `create update delete media read draft` (`TOKEN_SCOPE_VALUES` in `src/auth/token-repo.ts`).
- Read-only = `["read"]`. Read-write = all six scopes in `TOKEN_SCOPE_VALUES` order.
- No schema change. The only migration is `migrations/0008_delete_unpinned_tokens.sql` containing exactly `DELETE FROM access_tokens WHERE site_id IS NULL;`.
- Copy is sentence case. Site Tokens heading: `Access tokens for {site name}`. Page title: `Access tokens — {site name} — Micropub CMS`. Site delete dialog ends with `…and deletes its access tokens.`
- No personal identifiers (`luther.io`, `atestpage.workers.dev`) in source, tests, or docs touched here (ISC-20).
- VCS: GitButler branch `per-site-tokens`, stacked on `favicon-and-titles` (the overview/minted-page titles live there). Commit only when the owner says to; the commit steps below are the intended split.

## Review Focus

1. **A site's Tokens page leaking another site's tokens.** Site A's page must list only site A's tokens, including in the revoked list and the filter counts. → Task 5, `isolates tokens per site`.
2. **Revoke/delete from a site page landing on the wrong page.** After revoking a site-B token, the owner expects site B's Tokens page with the notice, not the default site's. → Task 5, `redirects revoke and delete back to the token's site`.
3. **An old unpinned token still in someone's client.** If cleanup hasn't run (or a row slips through), the client must get the same 401 as a revoked token, never a write to the default site. → Task 2, `rejects an active token with no site`.
4. **Picker after a validation error.** Submitting a bad name with a custom scope set must re-render with Custom selected, the `<details>` open, and the same boxes checked. → Task 4 and Task 5, `re-renders a custom scope set`.
5. **Consent with a pinned app re-authorizing for a different site.** Approving consent with a `site_id` that belongs to another user must fail, not fall back to the default site. → Task 3, `rejects a site the user does not own`.

---

### Task 1: Minting requires a site

**Files:**

- Modify: `src/auth/token-repo.ts` (`MintTokenInput`, `D1TokenRepository.mintToken`)
- Modify: `src/routes/admin.ts:618-704` (`POST /admin/tokens`)
- Modify tests that mint without `site_id`: `test/isc-02-03-tokens.test.ts`, `test/isc-04-07-micropub-create.test.ts`, `test/isc-08-09-18-micropub-source.test.ts`, `test/isc-10-11-micropub-mutate.test.ts`, `test/isc-12-13-25-media.test.ts`, `test/isc-17-deploy-hook.test.ts`, `test/isc-24-sites.test.ts`, `test/isc-26-admin-viewer.test.ts`, `test/shared-utils-and-ui.test.tsx`, `test/favicon-and-titles.test.ts`

**Interfaces:**

- Produces: `MintTokenInput.siteId: string` (required, non-null). `mintToken` throws `Error("Token site is required")` when `siteId` is empty. `AccessTokenRecord.siteId` stays `string | null` (DB rows can still be null until Task 2's cleanup).
- Produces: `POST /admin/tokens` (JSON and form) returns 400 `invalid_request` with `error_description: "site_id is required"` when missing, `"Unknown site_id"` when not the user's.

- [ ] **Step 1: Write failing tests** in `test/isc-02-03-tokens.test.ts`:

```ts
it("ISC-2: POST /admin/tokens requires site_id", async () => {
  // signed in, one site exists
  const res = await postJson("/admin/tokens", { name: "No site", scopes: "read" });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: "invalid_request",
    error_description: "site_id is required",
  });
});

it("ISC-2: mintToken rejects a missing siteId", async () => {
  const repo = new D1TokenRepository(testEnv.DB);
  await expect(repo.mintToken({ userId, siteId: "", name: "x", scopes: ["read"] })).rejects.toThrow(
    "Token site is required",
  );
});
```

Use the file's existing request/sign-in helpers for `postJson` and `userId`.

- [ ] **Step 2: Run** `pnpm --filter server exec vitest run test/isc-02-03-tokens.test.ts -t "requires site_id|rejects a missing siteId"` — Expected: both FAIL (201 returned; no throw).

- [ ] **Step 3: Implement.** Make `siteId: string` required in `MintTokenInput`; throw in `mintToken` before the insert when `!input.siteId?.trim()`. In `POST /admin/tokens`, return `renderTokenFormError("site_id is required")` when `rawSiteId` is empty, and drop the `"All sites"` label path (`resolvedSiteName` is always the site's name). Fix the type error at the IndieAuth token exchange (`src/auth/indieauth.ts:318`) by returning `400 invalid_grant` "Authorization code has no site" when `record.siteId` is null — Task 3 makes that unreachable for new codes.

- [ ] **Step 4: Reshape the existing tests.** Every mint without `site_id` gets one. Where a test used an "all sites" token across sites A and B (`allSitesToken` in isc-04-07, isc-08-09-18, isc-12-13-25, isc-24, isc-26), mint one token per site (`tokenA`, `tokenB`) with the same scopes and use the token matching the `mp-destination` or the site under test. Tests asserting that an all-sites token can write to site B with `mp-destination` become tests that `tokenA` + `mp-destination: siteB` returns 403 `"Access token is pinned to a different site"`. Don't weaken any other assertion.

- [ ] **Step 5: Run** `pnpm --filter server test` — Expected: all PASS.

- [ ] **Step 6: Commit** `feat(tokens): require a site when minting access tokens`

---

### Task 2: Reject unpinned tokens and clean them up

**Files:**

- Modify: `src/auth/bearer.ts` (`requireBearerToken`)
- Modify: `src/sites/resolve-site.ts`, `src/auth/guards.ts:51-70`
- Modify: `src/routes/micropub.ts:100-104` (q=config), `src/auth/indieauth.ts:338-350` (`GET /token`)
- Modify: `src/sites/site-repo.ts:289-318` (`delete`)
- Create: `migrations/0008_delete_unpinned_tokens.sql`
- Test: `test/isc-02-03-tokens.test.ts`, `test/isc-24-sites.test.ts`

**Interfaces:**

- Consumes: Task 1's required `siteId`.
- Produces: `resolveTargetSite(siteRepo, { userId: string; tokenSiteId: string; mpDestination?: string | null })` — `tokenSiteId` required; same for `resolveTargetSiteOrError`. The default-site fallback branch is removed.
- Produces: a token whose `siteId` is null gets the existing revoked-token response: 401 `{ error: "unauthorized", error_description: "Invalid or revoked access token" }`. (Spec says "invalid_token"; reusing the existing 401 body keeps one shape for every dead token — builder call, flagged to the owner.)

- [ ] **Step 1: Write failing tests.**

```ts
it("ISC-3: rejects an active token with no site", async () => {
  const plaintext = "mp_unpinned_test_token";
  await testEnv.DB.prepare(
    `INSERT INTO access_tokens (id, user_id, site_id, name, token_hash, scopes, created_at)
     VALUES ('t-null', ?, NULL, 'old', ?, 'create read', ?)`,
  )
    .bind(userId, await sha256Hex(plaintext), new Date().toISOString())
    .run();
  const res = await app.fetch(
    new Request("http://localhost:8787/micropub?q=config", {
      headers: { Authorization: `Bearer ${plaintext}` },
    }),
    testEnv,
  );
  expect(res.status).toBe(401);
});

it("ISC-3: migration 0008 deletes tokens with no site", async () => {
  // insert one NULL-site row and one pinned row, then:
  await testEnv.DB.exec(migration0008); // import migration0008 from "../migrations/0008_delete_unpinned_tokens.sql?raw"
  const { results } = await testEnv.DB.prepare("SELECT id FROM access_tokens").all();
  expect(results.map((r) => r.id)).toEqual([pinnedId]);
});
```

In `test/isc-24-sites.test.ts`:

```ts
it("ISC-24: deleting a site deletes its access tokens", async () => {
  // mint a token for site A, delete site A
  const row = await testEnv.DB.prepare("SELECT id FROM access_tokens WHERE id = ?")
    .bind(tokenId)
    .first();
  expect(row).toBeNull();
});
```

Update any existing isc-24 assertion that expected the token to survive with `site_id = NULL` / `revoked_at` set.

- [ ] **Step 2: Run** those three tests — Expected: FAIL (200 from q=config; migration file missing; row still present).

- [ ] **Step 3: Implement.**
  - `bearer.ts`: treat `!record.siteId` like `!record`. Narrow the stored type so callers get a non-null `siteId`: add `export type PinnedAccessTokenRecord = AccessTokenRecord & { siteId: string }` in `token-repo.ts` and type `AuthTokenVariables.authToken` (in `src/context.ts`) as it.
  - `resolve-site.ts`: make `tokenSiteId` required; with `mp-destination`, keep the 403 mismatch check unconditionally; without it, return the pinned site or the existing "Site pinned to this access token no longer exists" 400. Delete the default-site branch.
  - `micropub.ts` q=config: `visibleSites = allSites.filter((s) => s.id === authToken.siteId)` (no ternary).
  - `GET /token`: look up only `authToken.siteId`.
  - `site-repo.ts` `delete`: replace the `UPDATE access_tokens …` statement with `DELETE FROM access_tokens WHERE site_id = ?`; drop the now-unused `now` if nothing else needs it (the default-reassign below still does).
  - Create the migration with the exact SQL from Global Constraints.

- [ ] **Step 4: Run** `pnpm --filter server test` — Expected: all PASS.

- [ ] **Step 5: Commit** `feat(tokens): reject and delete access tokens without a site`

---

### Task 3: IndieAuth consent requires a site

**Files:**

- Modify: `src/auth/indieauth.ts:120-260`
- Modify: `src/ui/admin-pages.tsx` (`IndieAuthConsentPage`, `IndieAuthConsentPageProps`)
- Test: `test/isc-01-indieauth.test.ts`

**Interfaces:**

- Produces: `IndieAuthConsentPageProps.defaultSiteId: string | null`. The site `<select name="site_id" required>` has no empty option; the default site is `selected`.
- Produces: `POST /auth` approve with empty `site_id` → 400 `invalid_request` "Choose a site to authorize"; unknown/other user's site → 400 "Invalid site selection" (existing copy). Deny still works without a site.

- [ ] **Step 1: Write failing tests** in `test/isc-01-indieauth.test.ts`:

```ts
it("ISC-1: consent requires a site and has no All sites option", async () => {
  const html = await (await getConsent()).text();
  expect(html).not.toContain("All sites");
  expect(html).toMatch(/<select[^>]*name="site_id"[^>]*required/);
  expect(html).toContain(`value="${defaultSite.id}" selected`);
});

it("ISC-1: approving without a site is rejected", async () => {
  const res = await postConsent({ decision: "approve", site_id: "" });
  expect(res.status).toBe(400);
});

it("ISC-1: rejects a site the user does not own", async () => {
  const res = await postConsent({ decision: "approve", site_id: otherUsersSite.id });
  expect(res.status).toBe(400);
});

it("ISC-1: with no sites, consent blocks approval", async () => {
  const html = await (await getConsentWithNoSites()).text();
  expect(html).toContain('href="/admin/sites"');
  expect(html).not.toMatch(/value="approve"/);
});

it("ISC-1: the issued token is pinned to the chosen site", async () => {
  // full flow with site_id = siteB.id, exchange the code
  expect(tokenRow.site_id).toBe(siteB.id);
});
```

Reuse the file's existing consent/exchange helpers; update existing flows that post without `site_id` to send one.

- [ ] **Step 2: Run** `pnpm --filter server exec vitest run test/isc-01-indieauth.test.ts` — Expected: new tests FAIL.

- [ ] **Step 3: Implement.** `GET /auth` passes `defaultSiteId` (the site with `isDefault`, else first). `POST /auth`: after the deny branch, require `siteIdRaw`; `chosenSite` is non-null from here; `me = chosenSite.siteUrl`; `createCode({ siteId: chosenSite.id, … })`. Consent page: label "Site", `required`, no empty option; when `sites.length === 0`, replace the form's approve button with the notice "Add a site before authorizing apps." linking `/admin/sites` (Deny stays). The scope fieldset is replaced in Task 4 — leave `ScopeCheckboxes` here for now.

- [ ] **Step 4: Run** `pnpm --filter server test` — Expected: all PASS.

- [ ] **Step 5: Commit** `feat(indieauth): require a site on consent`

---

### Task 4: Access picker component

**Files:**

- Modify: `src/ui/components.tsx` (replace `SCOPE_PRESETS`, `showPresets`, and the `data-scope-preset` runtime handler; add `AccessPicker`)
- Modify: `src/ui/styles.ts` (picker styles; remove `.preset-row`/`.preset-btn`)
- Modify: `src/ui/admin-pages.tsx` (consent uses `AccessPicker`)
- Test: `test/shared-utils-and-ui.test.tsx`

**Interfaces:**

- Produces in `src/ui/components.tsx`:

```ts
export type AccessLevel = "read-only" | "read-write" | "custom";
export const READ_ONLY_SCOPES: readonly string[];   // ["read"]
export const READ_WRITE_SCOPES: readonly string[];  // TOKEN_SCOPE_VALUES
export function accessLevelFor(scopes: readonly string[]): AccessLevel; // set-equality, order-insensitive
export interface AccessPickerProps {
  idPrefix: string;            // "token" | "consent"
  name: "scopes" | "scope";    // submitted checkbox name
  selectedScopes: readonly string[];
  errorMessage?: string;
  errorId?: string;
}
export function AccessPicker(props: AccessPickerProps): JSX.Element;
```

- Markup contract (tests and runtime script rely on it): `<fieldset class="access-picker" data-access-picker>` with legend "Access"; radios `name="{idPrefix}-access"` (not submitted as scopes) with values `read-only` / `read-write` / `custom`, labels and hints exactly: "Read-only" — "Read posts and settings. For site builds."; "Read-write" — "Create, edit, delete and upload. For writing apps."; "Custom" — "The scopes you chose below.". The Custom radio's wrapper has `hidden` unless the level is `custom`. Then `<details class="scope-details">` with summary "Choose scopes", `open` when level is `custom`, containing the six checkboxes (existing `ScopeCheckboxes` row markup, `name` from props). The `.field-error` output stays inside the fieldset. Radio group is wrapped in `<div class="access-levels" data-js-only>`; CSS hides `[data-js-only]` and forces `.scope-details` content visible under `html:not(.js)` — add `document.documentElement.classList.add("js")` to the runtime script if no such hook exists.
- Runtime script behavior: `change` on an access radio sets the checkboxes to that preset (custom: leave as is); `change` on a checkbox recomputes the level, unhides and checks Custom when it matches neither preset, re-hides Custom when it matches one again. The existing "Select at least one scope." submit guard keeps working (`form[data-require-scopes]` with `fieldset.access-picker` instead of `fieldset.scope-group`).

- [ ] **Step 1: Write failing tests** in `test/shared-utils-and-ui.test.tsx`:

```ts
it("accessLevelFor maps scope sets to levels", () => {
  expect(accessLevelFor(["read"])).toBe("read-only");
  expect(accessLevelFor(["draft", "read", "media", "delete", "update", "create"])).toBe("read-write");
  expect(accessLevelFor(["create", "media", "read"])).toBe("custom");
  expect(accessLevelFor([])).toBe("custom");
});

it("AccessPicker defaults to read-write with details collapsed and Custom hidden", () => {
  const html = renderToString(<AccessPicker idPrefix="token" name="scopes" selectedScopes={READ_WRITE_SCOPES} />);
  expect(html).toMatch(/value="read-write"[^>]*checked/);
  expect(html).not.toMatch(/<details[^>]*open/);
  expect(html).toMatch(/class="access-level[^"]*"[^>]*hidden[^>]*>[\s\S]*value="custom"/);
  expect(html.match(/name="scopes"[^>]*checked/g)).toHaveLength(6);
  expect(html).not.toContain("data-scope-preset");
});

it("AccessPicker re-renders a custom scope set", () => {
  const html = renderToString(<AccessPicker idPrefix="token" name="scopes" selectedScopes={["create", "media", "read"]} />);
  expect(html).toMatch(/value="custom"[^>]*checked/);
  expect(html).toMatch(/<details[^>]*open/);
  expect(html.match(/name="scopes"[^>]*checked/g)).toHaveLength(3);
});
```

Use whatever render helper the file already uses in place of `renderToString`. Adapt the regexes to the attribute order hono/jsx emits.

- [ ] **Step 2: Run** `pnpm --filter server exec vitest run test/shared-utils-and-ui.test.tsx` — Expected: FAIL (exports missing).

- [ ] **Step 3: Implement** `AccessPicker`, `accessLevelFor`, the two scope constants, the runtime handlers and styles. Keep 44px rows under `@media (pointer: coarse)` for the radio labels. Switch the consent page to `<AccessPicker idPrefix="consent" name="scope" selectedScopes={requestedScopes} errorId="consent-scopes-error" />`. Delete `SCOPE_PRESETS`, `showPresets`, and the `data-scope-preset` handler. Keep `ScopeCheckboxes` only if the picker reuses it internally; otherwise delete it and its export.

- [ ] **Step 4: Run** `pnpm --filter server test` — Expected: all PASS (update any test asserting the old preset buttons or "Permissions requested" legend).

- [ ] **Step 5: Manual check.** Render the consent and token pages with the esbuild preview technique and Playwright at 375×812 and 1280×800; with JS on, click Read-only → only `read` checked; untick `read` and tick `create` → Custom appears selected; with JS disabled the checkboxes show and the radios don't. Delete `.playwright-mcp/` afterward.

- [ ] **Step 6: Commit** `feat(admin): read-only / read-write access picker`

---

### Task 5: Per-site Tokens page, nav and overview

**Files:**

- Modify: `src/routes/admin.ts` (new routes; `GET`/`POST /admin/tokens`; revoke/delete redirects; overview)
- Modify: `src/ui/admin-pages.tsx` (`AdminTokensPage` → site-scoped; `MintedTokenPage` back link; overview card; sites list Tokens button; delete dialog copy)
- Modify: `src/ui/viewer-pages.tsx` (`SiteViewerHeader` / `siteViewerPath` gain `"tokens"`; export them for reuse)
- Modify: `src/ui/components.tsx` (`AdminNavSection` drops `"tokens"`; nav drops the Tokens item)
- Modify: `src/routes/openapi.ts` (document `site_id` as required on `POST /admin/tokens`; add the new routes if admin routes are listed)
- Test: `test/isc-02-03-tokens.test.ts`, `test/isc-26-admin-viewer.test.ts`, `test/favicon-and-titles.test.ts`

**Interfaces:**

- Consumes: `AccessPicker` and `READ_WRITE_SCOPES` (Task 4); required `site_id` on mint (Task 1).
- Produces routes:
  - `GET /admin/sites/:id/tokens[?status=all|active|revoked]` → 200 HTML; JSON (`Accept: application/json`) `{ site, tokens }`; 404 via `viewerNotFound` for unknown/other user's site.
  - `POST /admin/sites/:id/tokens` (form, CSRF) → 201 `MintedTokenPage`; 400 re-renders the site page with `mintError` and `mintValues { name, scopes }`; 404 for unknown site. Site id comes from the path; any body `site_id` is ignored.
  - `GET /admin/tokens` HTML → 302 to `/admin/sites/{defaultSiteId}/tokens` (keep `?status=` and `?notice=`), or `/admin/sites` with no sites. JSON unchanged.
  - Revoke/delete success → 303 `/admin/sites/{token.siteId}/tokens?notice=token_revoked|token_deleted`; token with no site → `/admin/sites?notice=…`. Needs `TokenRepository.findByIdForUser(id: string, userId: string): Promise<AccessTokenRecord | null>` (add to the interface and D1 impl), looked up before revoking/deleting.
- Produces props: `AdminTokensPageProps { site: SiteRecord; tokens: readonly AccessTokenRecord[] /* already filtered to site */; csrfToken; statusFilter?; notice?; mintError?; mintValues?: { name: string; scopes: string[] } }`. `MintedTokenPageProps` gains `backHref: string`.
- `AdminOverviewPageProps` unchanged; the card computes per-site active counts from `tokens` + `sites`.

- [ ] **Step 1: Write failing tests** in `test/isc-02-03-tokens.test.ts` (two sites A, B; tokens minted for each via JSON API):

```ts
it("ISC-2: isolates tokens per site", async () => {
  const html = await getHtml(`/admin/sites/${siteA.id}/tokens?status=all`);
  expect(html).toContain("Access tokens for Site A");
  expect(html).toContain(tokenA.record.name);
  expect(html).not.toContain(tokenB.record.name);
  expect(html).toContain("<title>Access tokens — Site A — Micropub CMS</title>");
});

it("ISC-2: site tokens page 404s for another user's site", async () => {
  /* bob's site id as owner */
});

it("ISC-2: creates a token from the site page pinned to that site", async () => {
  const res = await postForm(`/admin/sites/${siteB.id}/tokens`, {
    name: "Build",
    scopes: ["read"],
    site_id: siteA.id,
  });
  expect(res.status).toBe(201);
  expect(await res.text()).toContain(`href="/admin/sites/${siteB.id}/tokens"`);
  // DB row for "Build" has site_id = siteB.id
});

it("ISC-2: re-renders a custom scope set after an error", async () => {
  const res = await postForm(`/admin/sites/${siteA.id}/tokens`, {
    name: "",
    scopes: ["create", "media", "read"],
  });
  expect(res.status).toBe(400);
  const html = await res.text();
  expect(html).toMatch(/value="custom"[^>]*checked/);
  expect(html).toMatch(/<details[^>]*open/);
});

it("ISC-2: redirects revoke and delete back to the token's site", async () => {
  const r = await postForm(`/admin/tokens/${tokenB.record.id}/revoke`, {});
  expect(r.status).toBe(303);
  expect(r.headers.get("location")).toBe(`/admin/sites/${siteB.id}/tokens?notice=token_revoked`);
  const d = await postForm(`/admin/tokens/${tokenB.record.id}/delete`, {});
  expect(d.headers.get("location")).toBe(`/admin/sites/${siteB.id}/tokens?notice=token_deleted`);
});

it("ISC-2: /admin/tokens redirects to the default site's tokens page", async () => {
  const res = await get("/admin/tokens?status=active");
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe(`/admin/sites/${siteA.id}/tokens?status=active`);
  // and with no sites → "/admin/sites"
});
```

In `test/isc-26-admin-viewer.test.ts`: nav has no `href="/admin/tokens"`; `/admin/sites` has a Tokens link per site; site Posts/Media pages show a Tokens filter pill; site delete dialog contains "deletes its access tokens."; overview links to each site's Tokens page and "Mint access token" points at the default site's.

- [ ] **Step 2: Run** `pnpm --filter server exec vitest run test/isc-02-03-tokens.test.ts test/isc-26-admin-viewer.test.ts` — Expected: new tests FAIL.

- [ ] **Step 3: Implement** routes, `findByIdForUser`, and the UI per Interfaces. Form posts to `/admin/sites/{id}/tokens` with no site select; picker `idPrefix="token" name="scopes"`, default `READ_WRITE_SCOPES`. Filter links use the site path. Header reuses `SiteViewerHeader` with `active="tokens"` and heading `Access tokens for {site.name}`. Move the old `/admin/tokens` existing tests (filters, revoke/delete markup, CSRF) to the site path rather than deleting them.

- [ ] **Step 4: Run** `pnpm check` (repo root) — Expected: exit 0.

- [ ] **Step 5: Manual check** with Playwright at 375×812 and 1280×800: sites list Tokens button, site Tokens page, minted page back link, overview card. Delete `.playwright-mcp/` afterward.

- [ ] **Step 6: Commit** `feat(admin): manage access tokens per site`

---

### Task 6: Docs

**Files:**

- Modify: `/README.md`, `/DEVELOPMENT.md`, `/CONTEXT.md` (line 62, line 81), `/collections/postman/micropub-cms.postman_collection.json` (description text only), `/docs/isa/micropub-server.md` (ISC-2 wording "optionally pinned" → "pinned"; ISC-25 and the Users & multi-site paragraph drop "or the user's default site" for tokens; add a dated changelog line)

- [ ] **Step 1:** Replace every instruction to mint at `/admin/tokens` with "the site's Tokens page (`/admin/sites/{id}/tokens`)"; CONTEXT.md: "An **Access Token** belongs to exactly one **Site**"; Micropub targeting is `mp-destination` matching the token's site, else the token's site. Scripted minting examples include `site_id`.
- [ ] **Step 2: Verify** `rg -n "All sites|admin/tokens" /README.md /DEVELOPMENT.md /CONTEXT.md collections docs/isa` shows only intended references (the JSON API), and `pnpm check` exits 0.
- [ ] **Step 3: Commit** `docs: per-site access tokens`
