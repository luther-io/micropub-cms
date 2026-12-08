# Micropub CMS

A lightweight, open-source headless CMS built around the [W3C Micropub](https://www.w3.org/TR/micropub/) and [IndieAuth](https://indieauth.spec.indieweb.org/) standards, running on Cloudflare Workers, D1, and R2.

Publish and edit posts from native IndieWeb apps like [OutPost](https://jimmitchell.dev/outpost/), host your Markdown and photos on your own domain, and build your website with any static site generator — Astro, Hugo, Eleventy, or anything else that speaks Micropub.

> **Status:** Building in public — core Micropub, IndieAuth 1.1, multi-site management, revocable D1 `/admin` sessions, scoped Bearer tokens, security hardening, and the Liquid Glass `hono/jsx` `/admin` & IndieAuth UI (Issues `#1`–`#8`, `#15`–`#33`), per-site R2 media uploads (`#9`), the read-only `/admin` content viewer (`#37`), and per-site Deploy Hooks (`#12`) are implemented and tested locally; staging/conformance walkthroughs (`#13`–`#14`) are next. See [DEVELOPMENT.md](./DEVELOPMENT.md) to run it locally.

---

## Why am I building this?

I'm building this because I don't like the way you have to manage content with Astro. I don't like the idea of having to edit markdown files locally, and then committing them.

I really like how flexible Astro is, but I find my current model of publishing cumbersome. I tried to use micro.blog , It's really awesome. I really like the bookshelves feature and the community and social aspect of things. But it's going in a different direction than I wanted to because I wanted a personal publishing system.

They all seem to be using a variation of a CMS that they have turned into a headless CMS or their own custom CMS. So I figured why not build my own but take inspiration from what Manton Reece and Jim Mitchell have done already.

The things that I want to do are as follows:

1. If an idea comes to mind, I want to be able to post it on my blog quickly.
2. I want to be able to easily edit it later on.
3. I want to post photos on my own domain as opposed to Instagram or anything else.
4. I want to be able to share my thoughts on articles and tweets and posts that I read
5. If I bookmark something, I want to be able to access it later on with my custom set of tags or whatever system I come up with.

Micro.blog does most of what I want, but it doesn't do everything. Outpost is an awesome client for MacOS and iOS, but it's also not perfect.
In this age of AI, I thought why not try to build something from scratch? Then I realized that Micro.blog implements the micropub standard, so I should be able to have my own custom micropub cms.

---

## How it works

```text
OutPost (Mac / iOS) or any Micropub client
        │
        │  IndieAuth login + Micropub (create, edit, draft, delete, upload)
        ▼
Micropub CMS (Cloudflare Worker)
   ├── Cloudflare D1   Canonical Markdown posts, tags, media metadata, hashed sessions & tokens
   ├── Cloudflare R2   Immutable content-hashed images served on your CDN domain
   └── Deploy Hook     HTTP POST on public changes (never on draft-only saves)
        │
        ▼
Your Static Site (Astro, Hugo, Eleventy, …)
   └── Pulls posts via standard GET /micropub?q=source at build time
```

---

## Planned v1 Features

### 1. Micropub, IndieAuth & Media Server

- [x] **Passwordless GitHub OAuth & IndieAuth 1.1 (PKCE):** Sign into `/admin` with GitHub OAuth (zero passwords stored, fail-closed `ALLOWED_GITHUB_USERS` allowlist, hashed revocable D1 sessions with single and all-session logout, CSRF & `no-store` cache protection, schema ready for Google SSO later), claim your instance on first login (no public signups in v1), and let apps like OutPost sign in directly against your domain (the consent screen asks which site the app's token is for; defaulting omitted scope to least-privilege `create`).
- [x] **Multiple sites per user:** Manage one or more publishing destinations (`sites` in D1) from `/admin`, each with its own `site_url`, optional media CDN override, and optional deploy webhook — Micropub requests go to the token's site, and an `mp-destination` must match it (a different site returns `403`).
- [x] **Revocable, scoped Access Tokens:** Mint separate named tokens for your Mac, iPhone, scripts, and site builds from each site's Tokens page (`/admin/sites/{id}/tokens`), and revoke or delete any one independently.
- [x] **Server-rendered `/admin` & IndieAuth UI (`#15`–`#21`):** Zero-build `hono/jsx` Liquid Glass console featuring light mode by default with a footer Dark/Light toggle, `/admin` overview with copyable endpoints and HTML discovery tags, collapsible Site edit drawers, per-site Tokens pages with a Read-only / Read-write picker, `All`/`Active`/`Revoked` filters, native `<dialog>` confirmations, and editable plain-English scopes on `/auth`.
- [x] **Five post types with opinionated URLs:**
  - **Articles** (`/articles/{slug}/`) — titled long-form Markdown posts
  - **Notes** (`/notes/{slug}/`) — short untitled text posts
  - **Photos** (`/photos/{slug}/`) — single or multi-image posts with captions and alt text (uploaded via `POST /media` or multipart `POST /micropub`)
  - **Bookmarks** (`/bookmarks/{slug}/`) — external links (`bookmark-of`) with optional titles and commentary
  - **Replies** (`/replies/{slug}/`) — commentary responding to external articles, tweets, or posts (`in-reply-to`)
- [x] **Full editing lifecycle:** drafts (`post-status: draft`), edits (`replace`, `add`, `delete` while keeping published URLs immutable for SEO), soft-deletes, and `undelete` recovery (uploaded R2 media is never lost on delete).
- [x] **Per-site media endpoint (`POST /media` & `GET /media?q=source`):** uploads standard web images (JPEG, PNG, WebP, GIF, AVIF up to 20 MB, verified by file signature) to R2 under isolated per-site immutable content-hashed URLs with SHA-256 deduplication, served from your CDN origin or the built-in `/media-files/` route (`#9`).
- [x] **Automatic Deploy Hooks:** triggers per-site `deploy_webhook_url` on public content mutations while suppressing draft-only saves (`#12`).
- [x] **Read-only content viewer in `/admin`:** browse each site's Posts (including drafts and deleted posts) and Media Assets in the browser from the Sites page (`/admin/sites/<site-id>/posts` and `/admin/sites/<site-id>/media`) to confirm what was created or uploaded (`#37`).
- [ ] **W3C conformance:** pass applicable server conformance checks on [micropub.rocks](https://micropub.rocks/) (`#13`–`#14`).

### 2. Works Alongside Your Existing Markdown

- Existing `.md` and `.mdx` files stay in your site's repository; nothing is imported or migrated into the server.
- Your site builds its own files together with the posts it reads from `GET /micropub?q=source`, so new posts never require editing a Markdown file.

> **Frontend integrations:** Any static site generator can consume `GET /micropub?q=source` directly. A standalone Astro Content Layer plugin is planned in a separate repository.

---

## Configuration

Deployment-level bindings and secrets live in Wrangler config and secrets (see [`.env.example`](./.env.example)), while user accounts, sites, per-site deploy webhooks, and access tokens live in D1 and are managed in `/admin`:

| Variable               | Purpose                                                                             | Example                        |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------ |
| `SERVER_BASE_URL`      | Public URL of this Micropub server                                                  | `https://micropub.example.com` |
| `MEDIA_BASE_URL`       | Default public CDN origin serving your R2 bucket (overridable per site in `/admin`) | `https://media.example.com`    |
| `GITHUB_CLIENT_ID`     | GitHub OAuth App client ID for `/admin` login                                       | `Ov23li...`                    |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App client secret                                                      | Set via `wrangler secret`      |
| `ALLOWED_GITHUB_USERS` | Required comma-separated GitHub usernames allowed to sign in                        | `octocat`                      |
| `SESSION_SECRET`       | Secret key signing `/admin` sessions, OAuth state, and CSRF tokens (min 16 chars)   | Set via `wrangler secret`      |

---

## Deployment

Deployments to Cloudflare Workers, D1, and R2 run through GitHub Actions ([`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)):

For a walkthrough with screenshots, see [Manual deployment and first-time staging setup](./docs/deploy.md).

- **Staging:** Every merge into `main` runs `pnpm check`, applies pending remote D1 migrations, deploys Staging, runs the unauthenticated Bruno smoke checks (`pnpm smoke:check`), and updates an open `release-please` Release PR.
- **Production:** Merging the `release-please` Release PR cuts a semver tag (`vX.Y.Z`) and GitHub Release, applies pending Production D1 migrations, deploys Production atomically, and runs `pnpm smoke:check`.
- **Bootstrapping a new environment:** Use the checked-in Agent Skill [`.agents/skills/bootstrap-environment/SKILL.md`](./.agents/skills/bootstrap-environment/SKILL.md) (works with coding agents using Cloudflare skills/MCP or `wrangler` + `gh` CLI) to configure `local`, `staging`, or `production` without committing personal IDs or secrets. Public forks stay green automatically until `DEPLOY_ENABLED=true` is set.
- **Rollback:** Manual for now, using Cloudflare's docs for Worker [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) (`wrangler rollback`) and [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/). A scripted rollback feature will follow once the deploy pipeline is verified live.

---

## Project Docs

- [Local Development & Manual Testing Guide](./DEVELOPMENT.md) — step-by-step instructions to run and test the server locally (`curl`, Bruno, Postman)
- [Environment Bootstrap Agent Skill](./.agents/skills/bootstrap-environment/SKILL.md) — agentic and CLI instructions for setting up `local`, `staging`, and `production`
- [API Test Collections](./collections/) — executable [Bruno](./collections/bruno) and [Postman](./collections/postman/micropub-cms.postman_collection.json) suites (plus live `GET /openapi.json`)
- [Micropub Server ISA](./docs/isa/micropub-server.md) — core server ideal state criteria (`ISC-1`–`ISC-26`)
- [CI/CD & Deployment ISA](./docs/isa/cicd-deployments.md) — automated Staging/Production pipeline and environment bootstrap criteria (`ISC-27`–`ISC-34`)
- [Domain Glossary (`CONTEXT.md`)](./CONTEXT.md) — shared terminology across the project
- [ADR 0001 — Cloudflare Workers, D1, and R2](./docs/adr/0001-cloudflare-workers-d1-r2.md) — why v1 targets Cloudflare with portable storage adapters
- [ADR 0002 — Hono JSX & Zero-Build CSS Design Tokens](./docs/adr/0002-hono-jsx-and-token-css-admin-ui.md) — how server-rendered `/admin` and IndieAuth views are built

---

## License

[MIT](./LICENSE)
