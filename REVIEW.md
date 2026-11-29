# Code Review Guidelines

This document guides human reviewers and automated review tools (such as Qodo, Greptile, and CodeRabbit) reviewing pull requests in this repository.

## Project Context

Read these short documents before flagging design or terminology issues:

- [CONTEXT.md](./CONTEXT.md) — Canonical domain vocabulary (**Post**, **Article**, **Note**, **Photo**, **Bookmark**, **Reply**, **Media Asset**, **Canonical URL**, **User**, **Site**, **Micropub Client**, **Site Consumer**, **Access Token**, **Deploy Hook**) and terms to avoid.
- [docs/isa/micropub-server.md](./docs/isa/micropub-server.md) — Initiative Ideal State Criteria (`ISC-1`–`ISC-25`), constraints, and dated Decisions log.
- [docs/adr/0001-cloudflare-workers-d1-r2.md](./docs/adr/0001-cloudflare-workers-d1-r2.md) — Cloudflare Workers (Hono), D1 (SQLite), and R2 architecture.
- [docs/adr/0002-hono-jsx-and-token-css-admin-ui.md](./docs/adr/0002-hono-jsx-and-token-css-admin-ui.md) — `hono/jsx` + zero-build CSS design-token UI architecture.
- [DEVELOPMENT.md](./DEVELOPMENT.md) — Local setup, D1 migrations, and manual testing.

## High-Signal Review Checks

### 1. Security & Multi-Site Isolation

- **Hashed tokens only:** **Access Tokens** must be stored in D1 strictly as SHA-256 hashes; never log or persist plaintext tokens (`mp_*`).
- **Scope & Site enforcement:** Every Micropub and Media endpoint must enforce required scopes (`create`, `update`, `delete`, `media`, `read`, `draft`) and isolate **Posts**, tags, **Media Assets**, and **Deploy Hooks** strictly by `site_id` (resolved via `mp-destination`, token-pinned `site_id`, or default **Site**).
- **IndieAuth & Admin auth:** Verify PKCE `S256` verification on `/token`, HMAC-signed CSRF validation on `/auth` consent, `HttpOnly`/`SameSite=Lax` cookies, and `ALLOWED_GITHUB_USERS` / single-owner enforcement on `/auth/github/callback`.
- **Open-source portability (`ISC-20`):** Zero personal domains (e.g. `luther.io`), personal usernames, or secrets in `apps/*/src` or `packages/*/src`. Deployment bindings must come from `wrangler.jsonc` / Wrangler secrets; **Site** settings live in D1.

### 2. Micropub Protocol & Data Invariants

- **Canonical URL immutability:** Once a **Post** is published, edits (`action: "update"`) must never change its slug or **Canonical URL**.
- **Soft deletion:** `action: "delete"` soft-deletes (`deleted_at`) so `action: "undelete"` can restore it, while keeping uploaded R2 **Media Assets** intact.
- **Deploy Hook discipline:** **Deploy Hooks** fire only when publicly visible content on a **Site** changes — never on draft-only writes or per-post during bulk imports.
- **Unsupported post types:** `like-of`, `repost-of`, and `rsvp` return HTTP `400` without writing to D1.

### 3. Admin & IndieAuth UI (`apps/server/src/ui/`)

- **XSS safety & dual-mode errors:** Use `hono/jsx` auto-escaping by default (never inject unescaped user input via raw HTML). Browser form submissions to `/admin/*` and `/auth` must return HTML error pages or inline `400` re-renders — never raw JSON blobs — while JSON callers (`Accept: application/json` or `Content-Type: application/json`) continue receiving JSON.
- **Destructive actions:** **Access Token** `Revoke`/`Delete` and **Site** deletion must require confirmation (e.g., native `<dialog>`) with clear consequences, never immediate one-click loss.
- **Web Interface Guidelines:** Check accessible `<label>` associations, `:focus-visible` outlines, native light/dark mode (`color-scheme: light dark`), `aria-live="polite"` status updates, and `prefers-reduced-motion` support.

### 4. Verification

- All PRs must pass `pnpm check` (`oxfmt --check`, `oxlint`, `pnpm -r typecheck`, and `pnpm -r test`).

## What Not to Suggest

Please avoid suggesting changes that contradict intentional architectural decisions:

- **Do not suggest ESLint or Prettier:** This repository uses **Oxlint** (`.oxlintrc.json`) and **Oxfmt** (`.oxfmtrc.json`).
- **Do not suggest Tailwind CSS, Vite, or a separate SPA:** Admin and IndieAuth views intentionally use server-rendered `hono/jsx` with zero-build CSS design tokens (ADR-0002).
- **Do not suggest an ORM (Prisma, Drizzle, etc.):** D1 queries intentionally use parameterized SQL behind narrow repository interfaces (ADR-0001).
- **Do not suggest Dependabot update PRs:** Dependency updates are managed by **Renovate** via `renovate.json` extending `github>luther-io/renovate-config`.
- **Do not suggest a proprietary `/api/posts` read API or web post editor:** Standard W3C Micropub (`GET /micropub?q=source`) is the sole content API, and native clients such as OutPost are the v1 authoring UI.
