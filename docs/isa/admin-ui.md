# Site-first admin UI — ISA

Parent: [Micropub server](./micropub-server.md)

## Ideal State

After signing in, a User sees their Sites with copyable connection addresses (IndieAuth endpoint, public URL, CMS base URL), and can go straight to **Posts**, **Media**, **Tokens**, or **Edit site details**. A User with no Sites can add their first one from the same screen. The editor keeps configuration and the same copyable connection addresses together, with Site deletion behind confirmation.

Posts, Media, and Tokens share navigation within the current Site. Posts remain easy to scan and inspect. Media Assets can be previewed from a thumbnail grid. The Tokens page shows existing Access Tokens first and opens a short form to create one. In Settings, a Super Admin sees a read-only Users table and a compact list of Reserved Handles with actions on each row.

## Constraints

- Keep the existing server-rendered Hono JSX, CSS tokens, and light and dark themes. [Admin UI ADR](../adr/0002-hono-jsx-and-token-css-admin-ui.md)
- Preserve Site ownership, Super Admin permissions, CSRF checks, stale-form checks and per-Site manual tokens. Keep the handle-based URLs, existing mutation endpoints and JSON contracts compatible except for the [CMS sign-in rollout](./cms-wide-indieauth.md#decisions).
- Preserve published URLs, public Sign-in Address discovery and handle availability checks. Explain the effect of a handle change in the warning. Follow the credential rules for the active sign-in flow.
- Media uses public Display Variants and supported legacy URLs. Carry forward the available Media Asset metadata and Site controls from the image-handling work once it lands.
- Start implementation after the in-flight backend work lands. This initiative adds no schema migration or frontend build step.

## Decisions

- 2026-12-10 — Use the verified MagicPath prototype for layout and interaction. Use the landed application for data, validation, authorization, and write behavior.
- 2026-12-10 — Move copyable Sign-in Addresses and the Micropub endpoint into the Site editor. At the landing-page cutover, update `server/ISC-36` in place and update the setup instructions covered by `server/ISC-32`. Preserve the form's handle preview and Copy behavior.
- 2026-12-11 — Show each Site's Sign-in Address (for posting apps) and CMS base URL (for site builders) as labelled, copyable rows on the Sites list and in the editor, visible without opening a drawer. Supersedes the editor-only placement above.
- 2026-12-11 — Drop the Content endpoint and Micropub endpoint rows: the Astro loader derives both from `MPCMS_URL`, and posting clients discover them from the Sign-in Address.
- 2026-12-11 — Label the Sign-in Address field **IndieAuth endpoint** across the admin UI. The Tokens drawer shows it in place of the media endpoint (the loader discovers media itself); the token reveal keeps the media endpoint.
- 2026-12-11 — Site names on the Sites list are plain text; the overview page they linked to added nothing. Site sub-page breadcrumbs name the Site as plain text with only a Sites back link. The published address row is labelled **Public URL** and carries an external-link icon to signal it leaves the admin. Rows lead with the IndieAuth endpoint and group the Astro loader variables (Public URL, CMS base URL) together. All connection rows share one aligned layout: fixed label column, flexible value box, right-aligned Copy. Copy buttons use the universal icon with an accessible label instead of visible text.
- 2026-12-11 — The minted-token reveal lists the media endpoint (`GET /media?q=source`), CMS base URL, and public URL with Copy, so a token can be handed straight to a content loader or client. All connection rows on every page render through one shared `ConnectionDetails` component. Rows name their astro-micropub-loader settings: CMS base URL → `MPCMS_URL`, public URL → `MPCMS_SITE` (the sign-in address when no public URL is set), and the revealed token is `MPCMS_TOKEN`; the loader discovers the media endpoint itself via `q=config`. The editor, Tokens page, and token reveal each show the public URL row so `MPCMS_SITE` can be copied beside the token.
- 2026-12-27 — Every page inside a Site has the same header: a breadcrumb that links each level above the current page, then Posts, Media, Tokens and Details tabs in a fixed place. The Site name in the breadcrumb opens its Posts, and the old overview page redirects there. Supersedes the plain-text Site name in the 2026-12-11 breadcrumb decision.
- 2026-12-27 — Media backfills run in small batches from the browser, because one request could not finish a Site with about 100 photos.
- 2026-12-10 — Keep both session actions in the shared signed-in header so every User can sign out everywhere. Keep instance Settings gated to the Super Admin.
- 2026-12-10 — Default new Access Tokens to Read-only in the admin creation form. Keep the existing scope mappings for Read-write and Custom.
- 2026-12-29 — Drop ISC-14. The CMS no longer shares posts, so Posts has no delivery outcomes. See [POSSE](./posse.md).
- 2026-12-29 — Posts and media can be deleted in the admin. See [Deleting](./deleting.md).
- 2026-12-31 — At [CMS sign-in rollout](./cms-wide-indieauth.md#decisions), show the CMS address first and keep the Site address copyable. App connections can cover multiple Sites; manual tokens stay on one Site. A handle change invalidates unfinished sign-ins using the old handle and keeps issued tokens working. The permanent destination replaces the public URL as `MPCMS_SITE`; keep the public URL separately labelled. These rules supersede the earlier connection details and credential invalidation rules at rollout.
- 2027-01-02 — Show the running version on every CMS page so anyone checking a deployment can use the login page. Keep the GitHub link and Worker upload time in signed-in Admin.

## Ideal State Criteria

- **admin-ui/ISC-1** — A Site's **Edit site details** action opens its own handle-based editor for an authorized User. Save and Cancel return to Sites, and invalid or stale submissions keep recoverable input and show the existing error or conflict guidance. — eval: test: `pnpm test -t 'admin-ui/ISC-1\b'`
- **admin-ui/ISC-2** — A User can copy the Site's Sign-in Address, CMS base URL, and public URL from the editor. Site forms still preview the resulting Sign-in Address as the Handle changes. — eval: test: `pnpm test -t 'admin-ui/ISC-2\b'` for URLs and copy targets, with a browser check for copying and live preview.
- **admin-ui/ISC-3** — **Delete site** is available only in the editor and opens a confirmation naming the Site and the consequences. Cancel preserves the Site, and a successful confirmed delete returns to Sites. — eval: test: `pnpm test -t 'admin-ui/ISC-3\b'` for controls and route outcomes, with a browser check for the confirmation and Cancel.
- **admin-ui/ISC-4** — A normal sign-in and an authenticated visit to `/admin` both land on the Site list. Explicit, valid sign-in return destinations still work. — eval: test: `pnpm test -t 'admin-ui/ISC-4\b'`
- **admin-ui/ISC-5** — The landing page lists only the signed-in User's Sites with Posts, Media, Tokens, and Edit site details on each row, plus copyable IndieAuth endpoint, public URL, and CMS base URL rows. It shows no Access Token counts and offers **Add site** when the list is empty. — eval: test: `pnpm test -t 'admin-ui/ISC-5\b'`
- **admin-ui/ISC-6** — Posts, Media, Tokens, Edit site details, Post Details, and the token reveal share a breadcrumb that links every level above the current page, and select the matching tab. Post lists retain status, type, date, pagination, and detail links. Post Details returns to the list page it was opened from. — eval: test: `pnpm test -t 'admin-ui/ISC-6\b'`
- **admin-ui/ISC-7** — The Tokens page shows existing Site-scoped Access Tokens before the creation form, with All, Active, and Revoked filters and each row's scopes and dates, plus a connection-details drawer with copyable IndieAuth endpoint, public URL, and CMS base URL. — eval: test: `pnpm test -t 'admin-ui/ISC-7\b'`
- **admin-ui/ISC-8** — **New access token** opens the creation form with Read-only selected. Read-write and Custom remain available, invalid submissions retain the name and scopes, and successful creation reveals the new token once, together with copyable media endpoint, CMS base URL, and public URL to use it against. — eval: test: `pnpm test -t 'admin-ui/ISC-8\b'` for form and response behavior, with a browser check for opening and recovering the dialog.
- **admin-ui/ISC-9** — Revoke and Delete on the Tokens page each require confirmation. Revoking leaves a revoked record, and deleting removes the selected record. — eval: test: `pnpm test -t 'admin-ui/ISC-9\b'` for the distinct outcomes, with a browser check for both confirmations.
- **admin-ui/ISC-10** — The Media grid shows newest-first thumbnails with file metadata. A User can preview a public image with its available metadata and return to the same list page. — eval: test: `pnpm test -t 'admin-ui/ISC-10\b'` for authorization, pagination, variants and legacy assets, with a browser check for opening and closing the preview.
- **admin-ui/ISC-11** — A Super Admin sees the Users table and one compact row per Reserved Handle. Reserve, Rename, and Remove use dialogs, with actionable errors for invalid or stale submissions. — eval: test: `pnpm test -t 'admin-ui/ISC-11\b'` for role restrictions and mutation outcomes, with a browser check for the dialogs.
- **admin-ui/ISC-12** — Any signed-in User can sign out of the current session or every Admin Session from the shared signed-in header. Signing out everywhere leaves Access Tokens usable. — eval: test: `pnpm test -t 'admin-ui/ISC-12\b'`
- **admin-ui/ISC-13** — The key admin flows are usable with a keyboard at desktop and phone widths in light and dark modes. — eval: question set on a local test Site at `1280 × 800` and `390 × 844` in both themes. Are the Site row actions reachable without horizontal page scrolling? Can a keyboard user open, cancel, and submit the Site, token, and Reserved Handle forms or dialogs as applicable? Can they dismiss a Media preview and resume from its thumbnail? Is focus visible throughout?
- ~~**admin-ui/ISC-14** — Posts distinguishes waiting for the Site, publication failure and individual destination outcomes. Confirmed shares link to the remote post, failures to Post Details. Published, non-deleted Posts without deliveries show “Not syndicated.” — eval: render a waiting bookmark, a timeout, a skipped Post and mixed destination results.~~
- **admin-ui/ISC-15** — Every CMS page shows the running version, including the home and login pages. Commit builds include the short SHA. Signed-in Admin links to the GitHub release or commit and shows the Worker upload time in the browser's time zone. — eval: test public and signed-in footers for release, staging, manual and local builds, including the UTC fallback.
- **admin-ui/ISC-16** — Starting a Media backfill shows immediately that it is running, then how many photos were checked and updated. It ends with a summary, and an interrupted run can continue from where it stopped. — eval: test the batch responses, with a browser check for progress, completion, and continuing after a failed request.

## Status

2026-12-15 — The owner confirmed browser verification for the original admin flows on 2026-12-14.

- admin-ui/ISC-1 — pass (test eval)
- admin-ui/ISC-2 — pass (tests and owner browser check)
- admin-ui/ISC-3 — pass (tests and owner browser check)
- admin-ui/ISC-4 — pass (test eval)
- admin-ui/ISC-5 — pass (test eval)
- admin-ui/ISC-6 — pass (test eval)
- admin-ui/ISC-7 — pass (test eval)
- admin-ui/ISC-8 — pass (tests and owner browser check)
- admin-ui/ISC-9 — pass (tests and owner browser check)
- admin-ui/ISC-10 — pass (tests and owner browser check)
- admin-ui/ISC-11 — pass (tests and owner browser check)
- admin-ui/ISC-12 — pass (test eval)
- admin-ui/ISC-13 — pass (owner browser verification)
- admin-ui/ISC-14 — dropped on 2026-12-29
- admin-ui/ISC-15 — [Footer tests](../../apps/server/test/shared-utils-and-ui.test.tsx) cover public and signed-in build labels, local fallback and signed-in deployment details. [Deployment tests](../../scripts/cicd.test.mjs) verify the rendered production configuration.
