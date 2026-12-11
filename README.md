# Micropub CMS

A lightweight, self-hostable headless CMS speaking [W3C Micropub](https://www.w3.org/TR/micropub/) and [IndieAuth 1.1](https://indieauth.spec.indieweb.org/) on Cloudflare Workers, D1, R2, and Cloudflare Images.

Author Articles, Notes, Photos, Bookmarks, and Replies from native clients like [OutPost](https://jimmitchell.dev/outpost/), store private originals alongside upfront WebP Display Variants and camera EXIF, and build your website with any static site generator via `GET /micropub?q=source` and `GET /media?q=source`.

## Local Development

1. Use the Node version in `.nvmrc` and run `pnpm install`.
2. Create a local GitHub OAuth App with homepage `http://localhost:8787` and callback `http://localhost:8787/auth/github/callback`.
3. Copy `.env.example` to `apps/server/.dev.vars` and fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_USERS`, and a random `SESSION_SECRET` (`openssl rand -hex 32`).
4. Run `pnpm db:migrate:local` then `pnpm dev` (`http://localhost:8787`).
5. Verify with `pnpm check` or the Bruno suite in `collections/bruno/` (live OpenAPI spec at `GET /openapi.json`).

## Deployment

Deployments run via [`.github/workflows/deploy-staging.yml`](./.github/workflows/deploy-staging.yml) and [`.github/workflows/deploy-production.yml`](./.github/workflows/deploy-production.yml) using `scripts/render-wrangler-config.mjs` (set `DEPLOY_ENABLED=true` and the per-environment variables in GitHub Environments; keep `SESSION_SECRET` and `GITHUB_CLIENT_SECRET` as Cloudflare Worker secrets via `wrangler secret put`).

- **Staging:** Merging to `main` runs `pnpm check`, applies remote D1 migrations, deploys Staging, runs `pnpm smoke:check`, and updates the `release-please` Release PR.
- **Production:** Merging the `release-please` Release PR publishes a GitHub Release (`v*`), which triggers Production deployment after reviewer approval (allow both `main` and `v*` tags in the `production` GitHub Environment).
- **Rollback:** Use Cloudflare Workers [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) (`wrangler rollback`) and [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

## License

[MIT](./LICENSE)
