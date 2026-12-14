# Micropub CMS

A lightweight, self-hostable headless CMS speaking [W3C Micropub](https://www.w3.org/TR/micropub/) and [IndieAuth 1.1](https://indieauth.spec.indieweb.org/) on Cloudflare Workers, D1, R2, and Cloudflare Images.

Author Articles, Notes, Photos, Bookmarks, and Replies from native clients like [OutPost](https://jimmitchell.dev/outpost/), store private originals alongside upfront WebP Display Variants and camera EXIF, and build your website with any static site generator via `GET /micropub?q=source` and `GET /media?q=source`.

## Threads syndication

Apply all D1 migrations. In the [Meta app dashboard](https://developers.facebook.com/apps/), configure the Threads API use case and register `https://<CMS host>/admin/threads/callback/` as the exact redirect URI, including the trailing slash. Use an authorized Threads tester while the app is in development.

Set `THREADS_APP_ID` and `THREADS_APP_SECRET` as Worker secrets using the Threads app credentials. **Edit Site → Threads** appears when both are configured. Select **Connect Threads** to authorize `threads_basic` and `threads_content_publish`. Use **Verify Threads** to check the saved account. Reconnect before the displayed expiry date or after rotating `SESSION_SECRET`.

Sharing starts off, including for existing connections. Check **Share all new posts on Threads** and select **Save Threads settings**. The CMS checks publishing permission before enabling. Connecting a different account turns sharing off again.

Notes, articles, bookmarks, replies and photos share the same public permalink check as Bluesky. Threads gets a link back and up to four public HTTPS images on photo posts. The CMS creates public JPEGs from its WebP display variants. For external photos, supply JPEG or PNG URLs. **Retry Threads** in Post Details resumes processing or recovers an uncertain publish using the saved container ID. Once the media ID is known, retry only looks up the link.

## Bluesky syndication

This release supports accounts hosted by Bluesky (`bsky.social`), including custom handles. Accounts on independent personal data servers require server discovery and are outside this release.

Apply all D1 migrations, even for Bluesky-only Sites, and deploy the Worker with its `BLUESKY` Workflow binding and cleanup schedule (included in the generated deployment config). In **Edit Site → Syndication**, enter a Bluesky handle and app password, check **Share all new posts on Bluesky**, and save. Each site has one switch for all post types. Saved credentials are encrypted with a site-specific key derived from `SESSION_SECRET`; re-enter app passwords after rotating that secret.

Drafts that predate the migration are excluded because they may have been public before. New drafts qualify on first publication. Cleanup marks interrupted deliveries failed for manual retry; it never sends posts.

Use public HTTPS permalinks and photo URLs. New publications wait up to 15 minutes for the public page. **Post Details** shows website publication and each destination separately. Use **Retry Publication** for a failed permalink check or **Retry Bluesky** for a failed delivery. Retrying a destination skips the website wait and leaves successful deliveries alone. The Micropub source response includes confirmed links in `properties.syndication`.

The CMS waits once per post. By default it checks the permalink about every 30 seconds. Sites mapped to a deployment event source wait for a verified production success instead. Each event checks the site's pending permalinks once. A missing page stays pending for the next deployment until the original deadline. The event interface is internal; leave the source unset until a verified provider integration is installed.

## Local Development

1. Use the Node version in `.nvmrc` and run `pnpm install`.
2. Create a local GitHub OAuth App with homepage `http://localhost:8787` and callback `http://localhost:8787/auth/github/callback`.
3. Copy `.env.example` to `apps/server/.dev.vars` and fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_USERS`, and a random `SESSION_SECRET` (`openssl rand -hex 32`).
4. Run `pnpm db:migrate:local` then `pnpm dev` (`http://localhost:8787`).
5. Verify with `pnpm check` or the Bruno suite in `collections/bruno/` (live OpenAPI spec at `GET /openapi.json`).

## Deployment

Set the repository variable `DEPLOY_ENABLED=true` to enable release automation and production deployments. Configure the `release` and `production` GitHub environments as described below. Keep `SESSION_SECRET` and `GITHUB_CLIENT_SECRET` as Cloudflare Worker secrets.

- **Before merge:** Require `tests_before_deploy`, `copilot_review`, and resolved conversations. Enable Copilot review on new pushes. For a PR without automatic review (including release bots), request `@copilot` and rerun a timed-out check.
- **On merge:** [CI](./.github/workflows/ci.yml) runs `pnpm check` and a Worker dry run. [Release Please](./.github/workflows/release-please.yml) updates the release PR or publishes a release when that PR merges.
- **Production:** Publishing or promoting a stable GitHub Release (`v*`) triggers [Deploy Production](./.github/workflows/deploy-production.yml). It verifies the release commit, waits for reviewer approval, renders the Wrangler config, applies D1 migrations, deploys that commit and runs `pnpm smoke:check`.
- **Rollback:** Use Cloudflare Workers [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) (`wrangler rollback`) and [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

### Production release setup

GitHub runs release workflows from the tagged commit. Before allowing `v*` tags in the `production` environment:

1. Create a `release` environment that allows only the `main` branch and store `RELEASE_APP_PRIVATE_KEY` as an environment secret there. If migrating an existing installation, remove the repository or organization copy once Release Please uses the environment secret.
2. Verify existing `v*` tags point into `main` history. Create two active [tag rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) targeting `v*`: one that restricts creation with only the Release Please GitHub App on its bypass list, and one that restricts updates and deletions with an empty bypass list.
3. In the `production` environment, require reviewer approval and allow the `main` branch and `v*` tags. For manual deploys, run the workflow from `main` and set its `ref` input to the version or commit you want to deploy.

If a release was tagged before `deploy-production.yml` existed, publishing it or promoting it to stable won’t start a deploy. In **Actions → Deploy Production → Run workflow**, select `main` and enter the old tag or full commit SHA in `ref`. The tagged commit must contain the Wrangler render and smoke-check scripts.

## License

[MIT](./LICENSE)
