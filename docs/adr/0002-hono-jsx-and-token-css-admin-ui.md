# Use Hono JSX and Zero-Build CSS Design Tokens for the Admin and IndieAuth UI

Status: accepted

We will build all server-rendered UI views (`/`, `/login`, `/admin`, `/admin/sites`, `/admin/tokens`, `/auth`, and browser error pages) inside `apps/server/src/ui/` using Hono's built-in `hono/jsx` (`"jsx": "react-jsx"`, `"jsxImportSource": "hono/jsx"` in `apps/server/tsconfig.json`) styled with a single zero-build Liquid Glass & semantic CSS design-token stylesheet. Views default to Light mode (`<meta name="color-scheme" content="light" />`) with a footer Dark/Light toggle (`localStorage` + cross-tab sync, separated from `Sign Out`), `@media (prefers-reduced-transparency: reduce)` fallback, native `<dialog>` confirmation modals for destructive actions, and `<details>` progressive disclosure. At the application seam (`createApp`), request-scoped `AppConfig` and D1 repository adapters will be attached once per request (with optional `AppDeps` overrides), browser form submissions will receive HTML error responses (inline `400` re-renders on `/admin/sites` and `/admin/tokens`, and styled recovery pages on OAuth/IndieAuth callbacks) rather than raw JSON, and post-redirect success banners will use allowlisted `?notice=` query keys.

## Considered Options

- **Raw TypeScript HTML template strings:** Minimal today, but error-prone to compose and scale if `/admin` later grows to cover Media Asset browsing, Deploy Hook logs, or Post inspection.
- **Tailwind CSS / Vite SPA or static asset pipeline:** Introduces a separate CSS/frontend build step, watch process, and Wrangler static-asset configuration that add unnecessary complexity for a compact, self-hostable control panel.

## Consequences

- Zero new npm dependencies and zero extra build steps for `wrangler dev`, `wrangler deploy`, or `vitest` — Wrangler and Vitest compile `.tsx` directly.
- `hono/jsx` escapes interpolated values automatically by default, preventing accidental HTML injection while enabling typed, reusable UI primitives (`PageShell`, `StatusBanner`, `ScopeCheckboxes`, `ConfirmDialog`, `ErrorPage`).
- Leaving styles behind the `PageShell` seam preserves an easy migration path to optional `hono/jsx/dom` interactive islands or an external asset pipeline if `/admin` expands significantly later.
