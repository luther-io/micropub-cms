# Open-Source Micropub Headless CMS — ISA

## Ideal State

This initiative delivers a lightweight, open-source headless CMS built around the W3C Micropub protocol, self-hostable on Cloudflare by anyone without a single hardcoded personal domain or site assumption.

When it is done, three everyday workflows work seamlessly end-to-end:

1. **Quick authoring & easy editing across one or more sites from OutPost (or any Micropub client):** After setting up my account and sites in `/admin` (each with its own site URL and optional deploy webhook), I sign in via built-in IndieAuth (with separate revocable access tokens per device/script/site), quickly publish or draft Articles and Notes, post Photos on my own domain, share thoughts on articles/tweets/posts via Replies (`in-reply-to`) and Bookmarks (`bookmark-of`), and easily edit, soft-delete, or restore any post later from Mac or iOS.
2. **Importing existing Astro Markdown/MDX archives without breaking SEO:** I run a CLI importer against my existing `.md` and `.mdx` articles and their local images. The importer dogfoods the server's real HTTP media and Micropub endpoints, preserves every historical slug and publish date verbatim, converts Astro/MDX image imports and legacy tags cleanly, and drops every imported article straight into OutPost so I can immediately browse and edit my archive there.
3. **Bring-your-own static site frontend:** Because the server speaks clean, complete standard Micropub (`q=source`), _any_ static site generator — Astro (via a separate Astro plugin repo), Hugo, Eleventy, or a custom build script — can pull published content using one open protocol without learning a proprietary API. Whenever publicly visible content changes, the server pings a configurable deploy webhook (such as a Cloudflare Pages Deploy Hook) to trigger a site rebuild automatically, and the server is verified locally via an automated test suite and Postman.

## Constraints

- **Stack & workspace:** TypeScript `pnpm` monorepo targeting Cloudflare Workers (Hono), D1 (SQLite), and R2 (object storage), containing the server and the Markdown/MDX importer CLI (verified via an automated local test suite and Postman).
- **Open-source & zero hardcoding:** Built in public for others to self-host. Zero hardcoded personal domains, usernames, or secrets in application source code — deployment bindings (`SERVER_BASE_URL`, default `MEDIA_BASE_URL`, `SESSION_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) come from Wrangler config/secrets, while user accounts and per-site settings (`site_url`, optional `media_base_url`, optional `deploy_webhook_url`) live in D1 and are managed in `/admin`.
- **Users & multi-site model:** Backed by passwordless `users` and `user_identities` tables in D1 (authenticating via GitHub OAuth SSO with no passwords stored; initial login is gated by a required `ALLOWED_GITHUB_USERS` allowlist, with public self-registration disabled in v1 and clean schema support for Google SSO later) and a `sites` table allowing one user to own multiple sites. Posts, Media Assets, and site-pinned tokens are strictly isolated per `site_id`, and Micropub supports `destination` / `mp-destination` (falling back to a token's pinned site or the user's default site).
- **Single read/write protocol:** Standard W3C Micropub (`GET /micropub?q=source` including `properties[]` filtering, `q=config` including `destination`, `q=category`, `q=syndicate-to`, `POST /micropub` with header or form-body `access_token`, `POST /media`, `GET /media?q=source`) is the sole content API for both Micropub authoring clients and static site consumers — no second proprietary `/api/posts` read API.
- **Lossless Markdown source of truth:** Store canonical raw Markdown alongside structured Micropub properties in D1 (supporting `content: { html }` and `photo: [{ value, alt }]` JSON shapes per W3C Micropub) so both newly authored and imported posts round-trip cleanly when opened and edited in OutPost.
- **Post types:** Active v1 types on the server are **Article**, **Note**, **Photo**, **Bookmark** (`bookmark-of`), and **Reply** (`in-reply-to`), storing what the client sends with no outbound URL metadata scraping. Unsupported Micropub types (`like`, `repost`, `rsvp`) return `400 Bad Request` without writing to D1. Site consumers remain free to filter or ignore any post types they choose not to render.
- **Opinionated URLs & SEO preservation:** The server uses fixed, opinionated canonical path prefixes per post type (`/articles/{slug}/`, `/notes/{slug}/`, `/photos/{slug}/`, `/bookmarks/{slug}/`, `/replies/{slug}/`) combined with each site's `site_url` (site consumers remain free to map routes however they want on their frontend). Imported frontmatter slugs are preserved verbatim; auto-generated slugs omit date prefixes; once published, a post's slug and canonical URL remain immutable on standard edits.
- **Safe deletion & per-site media retention:** Deleting a post performs a soft-delete (`deleted_at`, restorable via `action: "undelete"`) and retains uploaded R2 media objects. Media uploads accept standard web images (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/avif`) up to 20 MB, scoped per site under `<site-slug>/YYYY/MM/<short-hash>-<name>.<ext>` on the site's media origin and deduplicated per site by SHA-256.
- **Authentication & minimal admin UI:** Built-in IndieAuth 1.1 (PKCE) plus a minimal `/admin` web UI strictly for passwordless GitHub OAuth login/logout (backed by revocable hashed `sessions` in D1, CSRF-protected mutations, `purpose`-separated signed tokens, and `Cache-Control: no-store` headers), managing sites and their deploy webhooks, IndieAuth consent (defaulting omitted `scope` to `create`), and minting/revoking named, scoped Bearer tokens (stored hashed in D1). Server-rendered `/admin` and IndieAuth views use `hono/jsx` with zero-build CSS design tokens, accessible HTML form/error handling, and confirmation dialogs for destructive actions (see `docs/adr/0002-hono-jsx-and-token-css-admin-ui.md`). OutPost is the sole post-authoring/editing UI in v1.
- **Deploy webhook discipline:** Fire `POST` to a site's configured `deploy_webhook_url` only when publicly visible content on that site changes (publish, edit published, draft↔published transitions, delete/undelete published) — never on draft-only edits or per-post during bulk imports.
- **Explicit v1 non-goals:** Astro Content Layer loader / plugin (planned as a separate repository), tag/keyword search query filters or private/unlisted bookmarks on `q=source`, self-hosted Docker/container runtime (deferred while keeping DB and media adapters portable), multi-tenant signups/billing, web post-editor UI, POSSE syndication (`mp-syndicate-to`), Webmentions, image resizing or EXIF stripping, migrating existing Micro.blog posts, and modifying the live `astro.luther.io` repository directly.

## Decisions

- 2026-11-23 — Chose Cloudflare Workers + D1 + R2 as the opinionated v1 runtime (keeping DB and media storage behind clean adapters for a future Docker/Node target) — provides built-in edge CDN delivery for media, $0 R2 egress, alignment with Cloudflare Pages deploy hooks, and local dev parity via `wrangler dev` without self-managing servers or CDN setup (see `docs/adr/0001-cloudflare-workers-d1-r2.md`).
- 2026-11-23 — Chose standard Micropub (`GET /micropub?q=source`) as the single read API instead of adding a custom `/api/posts` endpoint — keeps the CMS genuinely SSG-agnostic (Astro, Hugo, Eleventy, etc. all consume the same open protocol) and ensures our Astro loader dogfoods the public Micropub surface.
- 2026-11-23 — Chose built-in single-user IndieAuth 1.1 + DB-backed hashed token table over external IndieAuth providers — supports arbitrary named, scoped, revocable long-lived Bearer tokens for devices, dev, and scripts with zero third-party auth dependencies.
- 2026-11-23 — Scoped v1 authoring UI to OutPost only (minimal web UI strictly for IndieAuth consent and token management) and scoped migration to local Astro `.md`/`.mdx` articles only (ignoring sparse Micro.blog posts, keeping Micro.blog for bookshelves).
- 2026-11-23 — Made URL path templates config-driven per post type (non-dated auto-slugs, immutable once published) and committed to open-source portability with zero hardcoded personal domains.
- 2026-11-23 — Enabled **Note** as an active v1 server post type and added `https://micropub.rocks/` conformance validation (`ISC-22`) — core `micropub.rocks` server tests send untitled `h-entry` notes, and enabling Note on the server adds near-zero complexity while keeping site consumers free to display or skip Notes.
- 2026-11-24 — Enabled **Reply** (`in-reply-to`) as an active v1 server post type and kept advanced `q=source` tag/keyword filters and private bookmarks out of v1 scope — directly supports sharing thoughts on articles, tweets, and posts via OutPost's Reply composer while keeping v1 bookmark querying focused on basic paginated `q=source`.
- 2026-11-24 — Dropped the Astro Content Layer loader from this repository (struck through `ISC-19`) — keeping this repo focused on the Micropub server and Markdown/MDX importer CLI so the Astro loader can live in a separate standalone Astro plugin repository; local verification uses the automated test suite and Postman.
- 2026-11-24 — Added full D1-backed user management (one-time `/setup`, login/password change, single user in v1 with no public signups), multi-site support per user (`sites` table managed in `/admin`, Micropub `destination` / `mp-destination`, per-site media isolation, per-site `deploy_webhook_url`), and opinionated fixed URL paths (`/articles/{slug}/`, `/notes/{slug}/`, `/photos/{slug}/`, `/bookmarks/{slug}/`, `/replies/{slug}/`) instead of configurable path templates (added `ISC-23`, `ISC-24`, `ISC-25`) — gives site settings like deploy webhooks a real home in `/admin` without redeploying Workers, avoids path-template config bloat, and supports prod + test sites on one server.
- 2026-11-24 — Replaced password login with passwordless GitHub OAuth SSO backed by `users` + `user_identities` tables in D1 (updated `ISC-23`) — avoids storing or managing passwords from day one while keeping adding Google SSO or other OAuth providers later purely additive.
- 2026-11-29 — Standardized the server-rendered `/admin` and IndieAuth UI on Hono's built-in `hono/jsx` with a zero-build semantic CSS design-token stylesheet (light/dark mode, native `<dialog>`/`<details>`, inline HTML validation errors, and allowlisted `?notice=` banners) and wired request-scoped config/D1 adapters once in `createApp` (see `docs/adr/0002-hono-jsx-and-token-css-admin-ui.md`) — keeps deployment one-command with zero new dependencies while giving future admin screens (such as Media Asset browsing or Deploy Hook logs) a typed, composable UI foundation.
- 2026-11-29 — Required `ALLOWED_GITHUB_USERS` to be non-empty in all environments (updating `ISC-23`) — fails closed on fresh deployments instead of letting an unconfigured instance be claimed by the first visitor.
- 2026-11-29 — Moved `/admin` sessions into D1 (`sessions` table storing SHA-256 token hashes with single and all-session revocation), added explicit `purpose` discriminators to signed session/OAuth/CSRF/consent tokens, set `Cache-Control: no-store` and `Pragma: no-cache` on `/admin` and `/auth` routes, sanitized `GET /health` error output, and changed omitted IndieAuth `scope` fallback to least-privilege `"create"` (`#26`–`#33`) — prevents cookie replay after logout, token confusion, cache leakage, config enumeration, and over-privileged default IndieAuth grants.

## Ideal State Criteria

### Authoring, Media & Authentication (OutPost / Micropub Clients)

- **ISC-1** — I can sign into the server from an IndieAuth 1.1 client (using PKCE) via domain discovery (`/.well-known/oauth-authorization-server` and `<link>` tags), approve access on a login/consent screen, and receive a working scoped Bearer token — eval: test: `pnpm test -t "ISC-1"`
- **ISC-2** — I can mint multiple named, scoped access tokens (optionally pinned to a specific site, e.g. Mac, iPhone, importer, site build) and revoke any individual token from `/admin` without affecting other active tokens, with only token hashes stored in D1 — eval: test: `pnpm test -t "ISC-2"`
- **ISC-3** — Requests without a valid token, with a revoked token, or missing the required scope are rejected (`401`/`403`) across Micropub, media, and admin endpoints — eval: test: `pnpm test -t "ISC-3"`
- **ISC-4** — A Micropub client querying server capabilities (`GET /micropub?q=config`) receives the media endpoint, the user's configured sites in `destination`, the five v1 post types (`article`, `note`, `photo`, `bookmark`, `reply`), and an empty syndication list, and `GET /micropub?q=syndicate-to` returns an empty syndication list — eval: test: `pnpm test -t "ISC-4"`
- **ISC-5** — A Micropub client querying categories (`GET /micropub?q=category`) receives the distinct tags currently used on non-deleted posts for the target site — eval: test: `pnpm test -t "ISC-5"`
- **ISC-6** — I can publish a new Article, Note, Photo, Bookmark (`bookmark-of`), or Reply (`in-reply-to`) — or save it as a draft — via `POST /micropub` (JSON including `content: { html }` and `photo: [{ value, alt }]`, form-urlencoded including form-body `access_token`, or multipart), persisting canonical content for the target site and returning `201 Created` (or `202 Accepted`) with a canonical `Location` URL built from the site's `site_url` and opinionated type path (`/articles/`, `/notes/`, `/photos/`, `/bookmarks/`, `/replies/`, honoring `mp-slug` or generating a collision-free non-dated slug) — eval: test: `pnpm test -t "ISC-6"`
- **ISC-7** — Submitting an unsupported post type (`like`, `repost`, `rsvp`) is rejected with `400 Bad Request` and a clear error without writing to D1 — eval: test: `pnpm test -t "ISC-7"`
- **ISC-8** — I can list non-deleted posts in reverse-chronological order via `GET /micropub?q=source` with pagination, returning published posts and (when authorized) drafts — eval: test: `pnpm test -t "ISC-8"`
- **ISC-9** — I can fetch a single post for editing via `GET /micropub?q=source&url=<canonical-url>` and receive its lossless raw Markdown and microformats2 metadata (filtering strictly to requested keys when `properties[]` is supplied) — eval: test: `pnpm test -t "ISC-9"`
- **ISC-10** — I can update an existing post (`action: "update"` with `replace`, `add`, and `delete` operations — including draft↔published transitions) while its published slug and canonical URL remain unchanged — eval: test: `pnpm test -t "ISC-10"`
- **ISC-11** — Deleting a post (`action: "delete"`) soft-deletes it (hiding it from `q=source` and site builds while retaining uploaded R2 media), and `action: "undelete"` restores it — eval: test: `pnpm test -t "ISC-11"`
- **ISC-12** — Uploading a web image (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/avif` up to 20 MB) to `POST /media` stores it in R2 under a per-site immutable content-hashed key on the site's media origin, rejects unsupported types/oversized files, and deduplicates identical content per site by SHA-256 — eval: test: `pnpm test -t "ISC-12"`
- **ISC-13** — A Micropub client can browse recently uploaded media for the target site via `GET /media?q=source` in reverse-chronological order — eval: test: `pnpm test -t "ISC-13"`

### Importing Existing Markdown/MDX Content

- **ISC-14** — Running the importer CLI with `--dry-run` against an Astro `.md`/`.mdx` directory previews every post's preserved frontmatter slug, transformed `<Image>`/Liquid Markdown, local image uploads, and non-fatal warnings for missing legacy image files without modifying the server — eval: test: `pnpm test -t "ISC-14"`
- **ISC-15** — Running the importer CLI imports existing `.md`/`.mdx` articles and their local images over the server's real HTTP media and Micropub endpoints (suppressing per-post deploy hooks), preserving slugs, publish dates, summaries, and tags so every imported article is immediately returned by `GET /micropub?q=source` — eval: test: `pnpm test -t "ISC-15"`
- **ISC-16** — Re-running the importer CLI against already-imported content is idempotent: existing slugs are skipped by default, updated in place when `--overwrite` is passed, and unchanged images are deduplicated without creating duplicate R2 objects — eval: test: `pnpm test -t "ISC-16"`

### Consuming Content & Automated Rebuilds

- **ISC-17** — A site's configured `deploy_webhook_url` receives a `POST` only when publicly visible content on that site changes (publishing, editing a published post, draft↔published transitions, deleting/undeleting a published post) and does not fire on draft-only edits, writes marked to skip deploys, or sites without a webhook configured — eval: test: `pnpm test -t "ISC-17"`
- **ISC-18** — Any static site generator speaking standard Micropub (`GET /micropub?q=source`) can paginate through all published posts (excluding drafts and soft-deleted posts by default, or including drafts only when requested with an authorized token) with complete properties needed to render Articles, Notes, Photos, Bookmarks, and Replies — eval: test: `pnpm test -t "ISC-18"`
- ~~**ISC-19** — The Astro Content Layer loader builds a fixture Astro site directly from `GET /micropub?q=source`, rendering stored Markdown to sanitized HTML (preserving YouTube embed `<iframe>`s while stripping unsafe scripts/tags) for Articles, Notes, Photos, Bookmarks, and Replies — eval: test: `pnpm test -t "ISC-19"`~~ _(dropped 2026-11-24: Astro loader will be built as a separate plugin repository)_

### Open-Source Portability & End-to-End Verification

- **ISC-20** — Zero personal domains or site-specific secrets appear in application source code; deployment config comes from Wrangler env/secrets and site/user settings live in D1 with documented examples — eval: assert: `grep -rn "luther\.io" packages/ apps/ src/ returns zero matches (excluding docs/examples and test fixtures)`
- **ISC-21** — Connecting the real OutPost app (macOS/iOS) to a running instance via IndieAuth loads imported articles, creates a new Article, Photo (with media upload), and Bookmark, edits an imported article without changing its URL, and triggers the site's deploy webhook — eval: question set: 6-item yes/no manual walkthrough run by the owner in OutPost
- **ISC-22** — All applicable W3C Micropub server conformance tests on `https://micropub.rocks/` pass against a running instance (Discovery/Auth & Error handling, Form/JSON/Multipart Create, Media Endpoint, Update/Delete/Undelete, and `q=config`/`q=source`/`properties[]`/`q=syndicate-to` Queries — excluding explicitly out-of-scope suites such as live POSSE syndication and audio/video uploads) — eval: question set: `micropub.rocks` server conformance run against a deployed test/staging instance with all applicable checks passing

### Users & Multi-Site Administration

- **ISC-23** — A fresh deployment bootstraps the initial user via passwordless GitHub OAuth (stored in `users` + `user_identities` with zero passwords, requiring a non-empty `ALLOWED_GITHUB_USERS` allowlist in all environments), supports login/logout in `/admin`, and rejects unauthorized GitHub accounts — eval: test: `pnpm test -t "ISC-23"`
- **ISC-24** — An authenticated user can create, update, and switch between multiple Sites in `/admin`, managing each site's `name`, `site_url`, optional `media_base_url`, optional `deploy_webhook_url`, and `is_default` flag in D1 — eval: test: `pnpm test -t "ISC-24"`
- **ISC-25** — Micropub and Media requests route to the site named by `mp-destination` (falling back to the token's pinned site or the user's default site) and strictly isolate posts, tags, and media assets between sites — eval: test: `pnpm test -t "ISC-25"`

## Status

- ISC-1 — untested
- ISC-2 — untested
- ISC-3 — untested
- ISC-4 — untested
- ISC-5 — untested
- ISC-6 — untested
- ISC-7 — untested
- ISC-8 — untested
- ISC-9 — untested
- ISC-10 — untested
- ISC-11 — untested
- ISC-12 — untested
- ISC-13 — untested
- ISC-14 — untested
- ISC-15 — untested
- ISC-16 — untested
- ISC-17 — untested
- ISC-18 — untested
- ~~ISC-19~~ — dropped (2026-11-24)
- ISC-20 — untested
- ISC-21 — untested
- ISC-22 — untested
- ISC-23 — untested
- ISC-24 — untested
- ISC-25 — untested
