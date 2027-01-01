# One CMS sign-in for multiple Sites — ISA

## Ideal State

I can connect a writing app to my CMS with one address, however many Sites I manage. I sign in once, choose which Sites the app can access and publish to any of them.

If I only use an app for one Site, I can enter that Site’s address and see just that Site selected. If I have no Sites yet, I can create my first one in the browser and pick up where I left off.

I can name each connection when I approve it and change the name later. I can see what each connected app can do and revoke one connection without interrupting the others. My Site builds have separate credentials.

**Why:** Today I have to look up a separate sign-in address for each Site. My app also identifies me by that Site’s handle, so changing the handle changes who the app thinks I am.

## Constraints

- Server only. Keep the current GitHub allowlist and single-owner registration policy. Defer additional users, user administration, [native Site creation](https://github.com/luther-io/micropub-cms/issues/237) and [Studio changes](https://github.com/luther-io/micropub-studio/issues/4).
- Follow the [security guidelines](../../SECURITY.md). Check ownership, approved Sites and permissions on every request. Preserve draft, private post, deleted post and original media protections. Public discovery must not enumerate private account data.
- Retain IndieAuth discovery, callback issuer verification, PKCE S256, redirect validation, session-bound consent, CSRF protection, single-use codes and token revocation. Test both entry points. Reject invalid redirects, wrong issuers and unknown handles. Never log credentials.
- The optional `me` in an [authorization request](https://indieauth.spec.indieweb.org/#authorization-request) is a hint about where sign-in began. The `me` returned after sign-in identifies the user. Neither grants access. Bind the approved Sites and permissions to the authorization.
- Use additive D1 migrations. Preserve users, Sites, handles, published URLs, posts and media. Keep the [release checks](./cicd-deployments.md) working on empty and configured installations.

## Decisions

- 2026-12-31 — Restore root discovery alongside `/sites/{handle}/`. Both lead to the same CMS issuer and a stable, CMS-generated user profile URL (`me`). A handle remains useful for sign-in, Admin and Sites without a public domain.
- 2026-12-31 — Starting at the CMS preselects all current and future Sites. Starting at a Site preselects that Site alone. The owner can change the selection before approving. A restricted selection stays restricted even if it includes every Site at the time.
- 2026-12-31 — Preselect the requested supported permissions. Let the owner reduce access. With no requested scope, default to read-only. Approval remains explicit.
- 2026-12-31 — Keep first-Site setup in the browser and resume consent after creation. The owner can supply just a Site name.
- 2026-12-31 — Return a permanent Site URL as `uid`, alongside `name` and the public `url`. A client sends that UID as `mp-destination`. The request takes precedence over the Admin default.
- 2027-01-01 — Build each UID from the configured CMS base URL and `/destinations/{site-id}`. Match it exactly. A public URL can be reused by another Site, so clients must refresh older configurations before publishing. Keep the public URL separate from the loader’s `MPCMS_SITE` in Admin.
- 2026-12-31 — Show each authorization separately in Connected Apps. Keep manually created API tokens on the individual Site. Changing a handle invalidates pending requests using the old handle and preserves issued tokens.
- 2027-01-01 — Let the owner give each sign-in an optional private name on the approval screen. Allow renaming and clearing it in Connected Apps. Keep the original client URL visible in the list and revocation prompt.
- 2026-12-31 — Deleting a Site removes its access. Revoke a restricted token when its final authorized Site disappears. When the owner deletes their last Site, revoke all their Micropub tokens, including all-Sites authorizations. Keep the CMS account.
- 2026-12-31 — Start fresh at rollout. Invalidate existing Micropub access tokens and prevent pending codes from restoring the old grants. Reconnect apps and replace build credentials. The [Astro loader](https://github.com/luther-io/astro-micropub-loader/blob/main/src/index.ts#L79-L85) matches `MPCMS_SITE` to `uid`; supply the new destination URL and a fresh `MPCMS_TOKEN`.
- 2026-12-31 — At rollout these decisions supersede the [Admin UI](./admin-ui.md#decisions) rules for app access, handle changes and `MPCMS_SITE`. Manual tokens remain Site-specific. Keep the public URL visible separately from the loader’s destination.
- 2026-12-31 — Separate the [client investigation](https://github.com/luther-io/micropub-cms/issues/238) from [final verification](https://github.com/luther-io/micropub-cms/issues/247). Split the checks for sign-in, consent and publishing so a successful login cannot hide a failure to select the right Site.
- 2026-12-31 — Retire the separate investigation. Start [CMS sign-in](https://github.com/luther-io/micropub-cms/issues/239) now and collect the client observations during [staging verification](https://github.com/luther-io/micropub-cms/issues/247). The owner can reconnect both apps after a [one-time credential reset](https://github.com/luther-io/micropub-cms/issues/245). Keep the ambiguity checks even with fresh connections.

## Open questions

### cms-auth/Q-1

Can OutPost and Studio tell us whether someone signed in using their CMS address or an individual Site address?

We need to know so we can offer access to the right Sites without accidentally granting access to more than the user intended.

During [staging verification](https://github.com/luther-io/micropub-cms/issues/247), compare fresh sign-ins from both addresses with two disposable Sites. Record which discovery links each app follows, whether it sends `me` and how it verifies a different returned profile. Studio checks both the issuer and authorization endpoint when it rediscovers that profile.

If the requests are indistinguishable, record that limitation. Missing `me` alone cannot establish that the owner started at the CMS. Verify that the selection stays restricted and record each app’s destination fields for posts and media.

## Ideal State Criteria

### Connecting an app

- **cms-auth/ISC-1** — I can copy the CMS address as the first sign-in option in Admin. — eval: test: check the first copy target against the CMS root.
- **cms-auth/ISC-22** — I can still copy an individual Site’s sign-in address. — eval: test: check each Site’s copy target against its `/sites/{handle}/` URL.
- **cms-auth/ISC-2** — Both sign-in addresses and the returned profile identify the same IndieAuth issuer. — eval: test: follow all three discovery paths and compare the issuer with the callback `iss` for each sign-in.
- **cms-auth/ISC-23** — A writing app discovers the same Micropub endpoint from all three addresses. — eval: test: compare each advertised endpoint with the CMS Micropub URL.
- **cms-auth/ISC-3** — My app recognizes me by the same profile URL whichever address I use. — eval: test: compare the exact `me` from verified token exchanges through both addresses before and after changing the handle, public domain and default Site in turn.
- **cms-auth/ISC-24** — Each user has a distinct profile URL. — eval: test: compare `me` for two fixture accounts on the same CMS.

Run [the first sign-in flow](https://github.com/luther-io/micropub-cms/issues/239) with one approved Site. Test the public profile without a session for private data. Update deployment checks that reject root discovery and run `pnpm smoke:check` with and without a configured Site.

### Choosing access

For [Site selection and consent](https://github.com/luther-io/micropub-cms/issues/240), test both starting addresses with two Sites, with and without the optional `me` hint. Record any case that [Q-1](#cms-authq-1) leaves unresolved.

- **cms-auth/ISC-4** — Starting with a Site address selects only that Site. — eval: test: start at the non-default Site and inspect the initial consent screen.
- **cms-auth/ISC-25** — Starting with the CMS address selects all current and future Sites. — eval: test: check that the all-Sites option is selected, distinct from checking every current Site individually.
- **cms-auth/ISC-30** — An ambiguous sign-in never expands the initial Site selection. — eval: test: omit `me` and any other evidence of the starting address. Confirm the CMS does not preselect additional Sites or future access.
- **cms-auth/ISC-5** — The consent screen preselects supported requested permissions, defaulting to read-only when omitted. — eval: test: exercise requested, omitted and unsupported scopes and a reduced selection.
- **cms-auth/ISC-6** — An app receives exactly the access I approved. — eval: test: reduce both the Sites and permissions, then compare the resulting grant with the final selection.
- **cms-auth/ISC-26** — Only valid consent from the signed-in owner can authorize an app. — eval: test: deny access, clear the selection, tamper with the form or switch sessions; none yields a grant.
- **cms-auth/ISC-27** — Only the original app can redeem a valid code once. — eval: test: reject a substituted redirect, incorrect verifier, expired code and replay after a successful exchange.
- **cms-auth/ISC-7** — An owner without Sites can create the first default Site during sign-in and continue to the original app’s consent screen. — eval: test: start empty, retry validation, submit a name and complete authorization; cancellation issues no token.
- **cms-auth/ISC-8** — `q=config` lists exactly the approved Sites, including later additions only for all-Sites access. — eval: test: compare all-Sites and explicit selections before and after adding a Site.

### Choosing where to publish

- **cms-auth/ISC-9** — Each destination has a permanent URL `uid` independent of its current `name`, handle and public `url`. — eval: test: change those values, then delete and recreate the Site; the replacement gets a new UID.
- **cms-auth/ISC-10** — An authorized explicit destination controls post reads, categories and writes, including recovery. — eval: test: target the non-default Site for lists, source, create, edit, delete and restore; verify the other Site stays unchanged.
- **cms-auth/ISC-11** — Media reads and uploads use the requested authorized Site. — eval: test: list and upload to the non-default Site, including streamed video and multipart destination fields after the file; verify storage ownership.
- **cms-auth/ISC-12** — With no destination, the sole authorized Site wins; otherwise use the authorized Admin default or require a destination. — eval: test: run the three cases for posts and media and change the Admin default.
- **cms-auth/ISC-13** — An explicit invalid, deleted or unauthorized destination never falls back to another Site. — eval: test: try mismatched post URLs, media keys and destination IDs within and across accounts; verify no disclosure or mutation.

### Managing connections and reconnecting builds

- **cms-auth/ISC-14** — A manually issued API token operates only on its Site. — eval: test: confirm Site-only management, discovery and requests with a replacement read-only token and a second Site.
- **cms-auth/ISC-15** — Connected Apps shows one entry per authorization with an optional owner-chosen name, client, authorization date, last activity, permissions and Site access. — eval: test: name two sign-ins for the same client during consent. Rename and clear one, verify the other is unchanged and confirm the app never receives the name.
- **cms-auth/ISC-16** — Revoking one connection immediately disables just its token. — eval: test: revoke through Admin and through the token endpoint; verify the other connection and build token still work.
- **cms-auth/ISC-17** — A handle change blocks unfinished sign-ins using the old handle while established connections still work. — eval: test: rename between consent and exchange, reuse the handle and check issued app and manual tokens.
- **cms-auth/ISC-18** — Deletion preserves access to remaining approved Sites and revokes every token left with no Sites. — eval: test: delete Sites in sequence under restricted, all-Sites and manual tokens; adding another Site cannot revive a revoked token.
- **cms-auth/ISC-19** — Credentials from before the reset cannot authorize requests after rollout. — eval: test: reset a populated D1 fixture with app tokens, manual tokens and pending codes. Verify rejection and preserved content. Retry the reset and confirm fresh authorizations and replacement build tokens still work.
- **cms-auth/ISC-20** — An owner can reconnect a Site build using the connection details shown in Admin. — eval: test: use a replacement read-only token and the displayed `MPCMS_URL` and `MPCMS_SITE` to reproduce the loader’s destination match and published source query.

### Verifying real apps

Run [end-to-end verification](https://github.com/luther-io/micropub-cms/issues/247) on [isolated staging](./cicd-deployments.md#staging). Use a separate empty fixture for first-Site setup so the shared [Astro tests](./publishing-e2e.md) keep their Sites. Use synthetic content. Record each answer separately for OutPost and Studio, including the version and any limitations. Keep failed checks visible and exclude credentials, codes, state and raw logs.

- **cms-auth/ISC-21** — I can sign in from the CMS address in either app. — eval: question set: did the app accept the verified profile and return me to a signed-in session?
- **cms-auth/ISC-28** — The app lists exactly the Sites I approved. — eval: question set: does the list match the consent screen for both restricted and all-Sites connections?
- **cms-auth/ISC-29** — My post and its attachment go to the Site I chose. — eval: question set: did both arrive only at the selected non-default Site?

## Status

- cms-auth/ISC-1 — pass locally: [Admin copy targets](../../apps/server/test/isc-35-36-handle-ui.test.ts) put the CMS address first.
- cms-auth/ISC-2 — pass locally: [sign-in tests](../../apps/server/test/cms-sign-in.test.ts) compare discovery, callback issuer and profile rediscovery.
- cms-auth/ISC-3 — pass locally: the same profile survived changes to the handle, public domain and default Site in separate token exchanges.
- cms-auth/ISC-4 — pass locally: [consent tests](../../apps/server/test/cms-sign-in.test.ts) select only the non-default Site named by the hint.
- cms-auth/ISC-5 — pass locally: supported requests are checked, omitted scope defaults to read and unsupported-only requests fail.
- cms-auth/ISC-6 — pass locally: reducing Sites and permissions limits the token, config and subsequent requests.
- cms-auth/ISC-7 — untested
- cms-auth/ISC-8 — pass locally: only all-Sites access included a newly added Site. Neither grant included another user’s Site.
- cms-auth/ISC-9 — pass locally: [destination tests](../../apps/server/test/cms-sign-in.test.ts) retain the UID through name, handle and domain changes and reject it after replacement.
- cms-auth/ISC-10 — pass locally: created, listed, read, edited, deleted and restored a non-default Site’s post. Categories and source stayed separate.
- cms-auth/ISC-11 — pass locally: verified photo storage and [streamed video](../../apps/server/test/videos.test.ts) with a late destination, private original, conversion and public variants on the selected Site.
- cms-auth/ISC-12 — pass locally: omitted targets followed an authorized default change, failed with an unauthorized default and used the sole remaining Site.
- cms-auth/ISC-13 — pass locally: rejected conflicting, invalid, foreign and deleted targets, mismatched post URLs and cross-Site media keys. Rejected streamed uploads left no assets or jobs.
- cms-auth/ISC-14 — pass locally: [manual tokens](../../apps/server/test/isc-04-07-micropub-create.test.ts) discover only their Site. Read-only access retains [draft restrictions](../../apps/server/test/isc-08-09-18-micropub-source.test.ts) and private post protections.
- cms-auth/ISC-15 — pass locally: [Connected Apps tests](../../apps/server/test/cms-sign-in.test.ts) covered naming at approval from either address, independent renaming and clearing, client URL visibility and private names. Two sign-ins for the same client showed separate dates, permissions and Site access. Manual tokens stayed on the Site’s Tokens page.
- cms-auth/ISC-16 — pass locally: Admin and app revocation each disabled only the selected sign-in on its next request. The other sign-in and the build token kept working. Requests from another owner and invalid CSRF tokens failed.
- cms-auth/ISC-17 — pass locally: [rename tests](../../apps/server/test/isc-37-rename-revoke.test.ts) kept app and manual tokens on the original Site. Pending consent and unused codes failed after handle reuse.
- cms-auth/ISC-18 — pass locally: [deletion tests](../../apps/server/test/cms-sign-in.test.ts) preserved the remaining approved Sites and another owner’s access. With local Admin and mock GitHub sign-in, deleting the last Site disabled all Micropub tokens. Admin sign-in still worked and reusing the handle restored no access.
- cms-auth/ISC-19 — untested
- cms-auth/ISC-20 — untested
- cms-auth/ISC-21 — untested
- cms-auth/ISC-22 — pass locally: both Site addresses had separate copy targets.
- cms-auth/ISC-23 — pass locally: CMS, Site and profile advertised one Micropub endpoint. Local smoke checks passed with and without a Site.
- cms-auth/ISC-24 — pass locally: two accounts received distinct opaque profile URLs with identical public markup.
- cms-auth/ISC-25 — pass locally: an explicit CMS root hint checks all current and future Sites separately from the individual checkboxes.
- cms-auth/ISC-26 — pass locally: denial, empty selections, invalid CSRF, changed sessions and tampered forms issued no code.
- cms-auth/ISC-27 — pass locally: a valid code worked once. Expired codes and substituted client IDs, redirects and PKCE verifiers failed.
- cms-auth/ISC-28 — untested
- cms-auth/ISC-29 — untested
- cms-auth/ISC-30 — pass locally: missing `me` and a profile hint leave all Sites unchecked at the shared endpoint. Without `me`, the two discovery paths are indistinguishable. Real client checks remain open.
