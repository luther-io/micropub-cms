# Use Cloudflare Workers, D1, and R2 for the Micropub Server

Status: accepted

We will build the v1 Micropub server as a TypeScript Cloudflare Worker (using Hono) backed by Cloudflare D1 (SQLite) for canonical posts, tokens, and media metadata and Cloudflare R2 for immutable media assets. Being opinionated on Cloudflare for v1 gives us global edge CDN delivery out of the box for both the API and hosted media, $0 R2 egress, direct alignment with Cloudflare Pages deploy hooks, local full-stack parity via `wrangler dev`, and a single TypeScript workspace shared across the server and importer CLI.

## Considered Options

- **Self-hosted Docker container (Node/Bun + SQLite + local volume/S3) on a VPS:** Portable across hosts, but running on a standalone server (e.g. a VPS droplet) does not include an edge CDN or managed media delivery out of the box and adds operational setup we do not need in v1.
- **Git-backed Markdown repository:** Familiar for static sites, but makes Micropub `q=source` querying, pagination, drafts, soft-deletes, category autocomplete, and media hosting awkward and couples the CMS tightly to a Git host API.

## Consequences

- Database queries target SQLite/D1 and stay within Workers runtime constraints (stateless requests, Web Crypto APIs).
- Because Hono runs on standard Web Fetch APIs and D1 uses SQLite, keeping auth, database, media storage, and deploy-hook layers behind narrow interfaces lets us add a self-hosted Docker/Node runtime later without rewriting the Micropub core.
