# Micropub CMS

A lightweight, self-hostable headless CMS speaking [W3C Micropub](https://www.w3.org/TR/micropub/) and [IndieAuth 1.1](https://indieauth.spec.indieweb.org/) on Cloudflare Workers, D1, R2, and Cloudflare Images.

Author Articles, Notes, Photos, Videos, Bookmarks, and Replies from native clients like [OutPost](https://jimmitchell.dev/outpost/), store private originals alongside upfront WebP Display Variants and camera EXIF, and build your website with any static site generator via `GET /micropub?q=source` and `GET /media?q=source`.

## Photo locations

Set `MAPS_CO_GEOCODE_KEY` as a Cloudflare Worker secret and apply the D1 migrations. Under **Edit site details**, enable **Look up photo locations with Maps.co** for each Site that should use it. The setting defaults to off.

For new geotagged uploads, the Worker sends the photo's GPS coordinates to [Maps.co](https://geocode.maps.co/docs/) in the background. The original stays private. Only the place name and credit are saved as location metadata. Turning lookups off keeps saved locations visible.

Open a photo in **Media** or read `GET /media?q=source`. Each item's `location` is `null` until resolved, then contains `city`, `region` (both nullable), `country`, `countryCode` and `attribution`. Display [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) with the place. Late results appear on the next normal build. A failed lookup leaves the location blank.

For earlier uploads, choose **Media → Backfill Locations** on a Site with lookups enabled. Keep the page open while the CMS checks batches of originals and sends GPS coordinates to Maps.co. It skips photos without GPS or with saved locations. If Maps.co rate-limits the requests, wait and continue from Media. Each saved location survives an interruption. **Backfill WebP & EXIF** runs separately, shows its progress on the page, and never contacts Maps.co.

Uploads and backfills across all Sites share one D1 counter. The CMS spaces lookups at least 250 ms apart for the first 25,000 attempts, then 1.1 seconds apart to stay within the [free plan](https://geocode.maps.co/plans/). The counter only tracks this CMS instance. A `429` pauses lookups across all Sites for the provider's `Retry-After` interval, or one minute if unavailable.

Run **Backfill Locations** again to retry missed photos, including uploads made during a pause. For persistent failures, check Worker logs for `Photo location lookup failed`. The reason identifies provider HTTP errors, transport failures, invalid responses, database errors or unreadable originals.

## Videos

Upload an MP4 or MOV of up to 90 MB to the media endpoint and use its URL as a post's `video` property. The CMS keeps the original private and converts it to an H.264 MP4 of at most 1920 pixels on the long side, with a poster image. iPhone HEVC and HDR videos work. The upload returns the final URL immediately, but the file only exists once it is converted.

The site build and social sharing start when the video is ready. Until then, read-only tokens don't see the post in `GET /micropub?q=source`, so another build can't publish it early. **Media** and **Post Details** show a failed conversion with **Retry Conversion**. In `GET /media?q=source`, a video has a `status` of `processing`, `ready` or `failed`, its `duration` in seconds, and its poster sizes in `variants`. If place lookups are on, they also work for geotagged videos. The public MP4 can still contain the location your phone recorded.

Conversion runs `ffmpeg` in a [Cloudflare Container](https://developers.cloudflare.com/containers/), which needs the Workers Paid plan. To turn it on:

1. Update your website first, so its build accepts Video posts at `/videos/<slug>/`.
2. Give the deploy token permission to edit Containers.
3. Set the `VIDEO_ENABLED` variable to `true` in the `production` GitHub environment and deploy. If you deploy from your own computer, Docker must be running.

Without it, the CMS doesn't list Video as a post type and rejects video uploads.

### Sharing videos

Threads and Bluesky get the converted video itself, with your caption, alt text and a link. Threads accepts up to 5 minutes and 1 GB, and Bluesky up to 10 minutes and 300 MB. A longer or larger video, or one hosted elsewhere, is shared there as text and a link.

Each platform gets about four minutes to process a video. If it needs longer, use **Retry Threads** or **Retry Bluesky** in Post Details. Bluesky also requires a verified email address and limits how many videos you can post per day.

## Threads syndication

Apply all D1 migrations. In the [Meta app dashboard](https://developers.facebook.com/apps/), configure the Threads API use case and register `https://<CMS host>/admin/threads/callback/` as the exact redirect URI, including the trailing slash. Use an authorized Threads tester while the app is in development.

Set `THREADS_APP_ID` and `THREADS_APP_SECRET` as Worker secrets using the Threads app credentials. **Edit Site → Threads** appears when both are configured. Select **Connect Threads** to authorize `threads_basic` and `threads_content_publish`. Use **Verify Threads** to check the saved account. Access lasts 60 days and renews automatically during its last 30. Reconnect if **Edit Site** says renewal failed, or after rotating `SESSION_SECRET`. Meta requires [private Threads profiles](https://developers.facebook.com/docs/threads/get-started/long-lived-tokens) to grant access again every 90 days.

Sharing starts off, including for existing connections. Check **Share all new posts on Threads** and select **Save Threads settings**. The CMS checks publishing permission before enabling. Connecting a different account turns sharing off again.

All post types share the same public permalink check as Bluesky. Threads gets a link back, up to four public HTTPS images on photo posts, and the first video on Video posts. The CMS creates public JPEGs from its WebP display variants. For external photos, supply JPEG or PNG URLs. **Retry Threads** in Post Details resumes processing or recovers an uncertain publish using the saved container ID. Once the media ID is known, retry only looks up the link.

If a share fails, Post Details shows the failed step with Meta's HTTP status, error code and subcode, such as `Threads carousel failed (HTTP 400, Meta 100/4279004)`. Retrying clears that message, but every failed attempt stays in Worker logs as `Syndication failed` for your plan's log retention period. Meta gets 60 seconds to answer the publish request, and 10 seconds for every other step.

### Instagram Stories for Photo posts

Link Instagram to your Threads account and add `threads_share_to_instagram` to the Meta app. In **Edit Site → Threads**, check **Also share Photo posts to Instagram Stories** before connecting or reconnecting. Grant access, then select both sharing options and save. Reconnecting resets Story sharing until you save again.

New Photo posts request one [Instagram Story](https://developers.facebook.com/documentation/threads/create-posts/share-to-ig-stories), including for a carousel. Stories expire after 24 hours. An unlinked account can cause Meta to reject the Threads container. If the Threads post succeeds, **Posts** and **Post Details** show the Story as Shared, Failed or Unconfirmed based on Meta's response. Post Details also shows the reason, and Worker logs record each `Threads published` result with its timing. A failed Story does not trigger another Threads post.

Turning Stories off works even if Meta is unavailable. Turning them off or reconnecting cancels Story sharing for queued photos, even if you turn Stories back on. If Meta rejects a publish, turn off Stories and select **Retry Threads** to share the photo on Threads alone. If the outcome is uncertain, the CMS checks the original container before allowing a replacement.

## Bluesky syndication

This release supports accounts hosted by Bluesky (`bsky.social`), including custom handles. Accounts on independent personal data servers require server discovery and are outside this release.

Apply all D1 migrations, even for Bluesky-only Sites, and deploy the Worker with its `BLUESKY` Workflow binding and cleanup schedule (included in the generated deployment config). In **Edit Site → Syndication**, enter a Bluesky handle and app password, check **Share all new posts on Bluesky**, and save. Each site has one switch for all post types. Saved credentials are encrypted with a site-specific key derived from `SESSION_SECRET`; re-enter app passwords after rotating that secret.

Drafts that predate the migration are excluded because they may have been public before. New drafts qualify on first publication. Cleanup marks interrupted deliveries failed for manual retry; it never sends posts.

Use public HTTPS permalinks and photo URLs. New publications wait up to 15 minutes for the public page. **Post Details** shows website publication and each destination separately. Use **Retry Publication** for a failed permalink check or **Retry Bluesky** for a failed delivery. Retrying a destination skips the website wait and leaves successful deliveries alone. The Micropub source response includes confirmed links in `properties.syndication`.

## Optional deployment notifications

The CMS waits once per post. By default it checks the permalink about every 30 seconds. Keep the outgoing deploy hook. To replace polling for a Site, configure **one** source below, deploy the CMS with its bindings, then add the Site mapping in D1. Use `SELECT id, slug FROM sites` to find the Site ID.

### Workers Builds

1. Create a dedicated Cloudflare Queue with no other producers or consumers. Add an [event subscription](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/) for the **website** Worker (`workersBuilds.worker`, `build.succeeded`). Record the account ID, Worker name, subscription ID and production branch.
2. Set `BUILDS_QUEUE` to the Queue name in the `production` GitHub environment (or local Wrangler renderer environment). The generated config adds the CMS consumer. Leave it unset for installations without a Queue. The deploy token needs permission to configure the Queue consumer.
3. Create a dedicated [user API token](https://dash.cloudflare.com/profile/api-tokens/) with **Workers Metadata Read-Only** scoped to the website’s Cloudflare account. Set it as the CMS Worker secret `DEPLOYMENT_READ_TOKEN`. Before adding the Site mapping, verify both [deployment and version-to-build lookups](apps/server/test/fixtures/posse/README.md#what-the-live-hook-produced). An account-owned token passed the deployment lookup but returned HTTP 401 for the build lookup during production setup. The CMS requires the sole version serving 100% of traffic to match the successful build on the configured branch.
4. Use `workers:<account-id>:<worker-name>:<subscription-id>:<production-branch>` as the source below. Use the 32-character hexadecimal account and subscription IDs.

### Cloudflare Pages

1. Set `PAGES_WEBHOOK_SECRETS` as a CMS Worker secret containing a JSON object keyed by Site ID, e.g. `{"<site-id>":"<random-secret>"}`. Generate a different value for each Site with `openssl rand -hex 32`. Keep it separate from the outgoing deploy hook.
2. Create a [generic webhook](https://developers.cloudflare.com/notifications/get-started/configure-webhooks/#generic-webhooks) at `https://<CMS host>/hooks/pages/<site-id>` with the matching secret. Cloudflare sends it in `cf-webhook-auth`. Destination tests should return HTTP 200.
3. Add a Pages alert for the website project, **Production** and **Deployment successful** only. Use `pages:<account-id>:<project-uuid>` as the source below (32-character account ID; project UUID, not project name).

### Enable or remove a mapping

```sql
INSERT INTO publication_sources (site_id, source) VALUES ('<site-id>', '<source>');
```

Publish a new post and check **Post Details**. Each [verified production deployment](apps/server/test/fixtures/posse/README.md) checks the Site's waiting permalinks once. A missing page waits for the next deployment. A missing event fails visibly after 15 minutes. **Retry Publication** allows a manual check. To resume polling for new publications, remove the mapping with `DELETE FROM publication_sources WHERE site_id='<site-id>'`. Existing waits retain their original source and deadline.

## Local Development

1. Use the Node version in `.nvmrc` and run `pnpm install`.
2. Create a local GitHub OAuth App with homepage `http://localhost:8787` and callback `http://localhost:8787/auth/github/callback`.
3. Copy `.env.example` to `apps/server/.dev.vars` and fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_USERS`, and a random `SESSION_SECRET` (`openssl rand -hex 32`).
4. Run `pnpm db:migrate:local` then `pnpm dev` (`http://localhost:8787`).
5. Verify with `pnpm check` or the Bruno suite in `collections/bruno/` (live OpenAPI spec at `GET /openapi.json`).

## Deployment

Set the repository variable `DEPLOY_ENABLED=true` to enable release automation and production deployments. Configure the `release` and `production` GitHub environments as described below. Keep `SESSION_SECRET` and `GITHUB_CLIENT_SECRET` as Cloudflare Worker secrets.

- **Before merge:** Require `tests_before_deploy` and resolve all review conversations. AI review is optional.
- **On merge:** [CI](./.github/workflows/ci.yml) runs `pnpm check` and a Worker dry run. [Release Please](./.github/workflows/release-please.yml) updates the release PR or publishes a release when that PR merges.
- **Production:** Publishing or promoting a stable GitHub Release (`v*`) triggers [Deploy Production](./.github/workflows/deploy-production.yml). It verifies the release commit, waits for reviewer approval, renders the Wrangler config, applies D1 migrations, deploys that commit and runs `pnpm smoke:check`.
- **Running version:** The signed-in admin footer links to the CMS release. For manual deployments, the version includes a short SHA (e.g. `v0.0.19+abc1234`) and links to the deployed commit. **Deployed** shows when Cloudflare uploaded the Worker version serving the page, in your browser's time zone. A rollback shows the restored version's original timestamp.
- **Rollback:** Use Cloudflare Workers [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) (`wrangler rollback`) and [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

### Optional PR reviews

[PR-Agent](./.github/workflows/pr-agent.yml) sends PR context and diffs to Claude Haiku 5.5 through the [Anthropic API](https://platform.claude.com/docs/en/about-claude/pricing). It reads the [code review rules](./AGENTS.md#code-reviews) and [security review guidelines](./SECURITY.md) from `main` and posts a summary comment. To enable it:

1. Create a `pr-review` GitHub environment restricted to the `main` branch. Store a dedicated Anthropic API key there as the `CLAUDE_PR_AGENT_KEY` secret.
2. On public repositories, create an active [Actions policy](https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution) targeting only `.github/workflows/pr-agent.yml`. Allow only your GitHub account and the `pull_request_target` and `issue_comment` events. GitHub blocks `pull_request_target` by default.
3. Set the **repository** variable `PR_AGENT_USER` to your GitHub login. Remove it to disable reviews.

PR-Agent reviews your same-repository PRs targeting `main` when you open or reopen a ready PR or mark a draft ready. Comment `/review` on the PR to request another review, including on a draft.

### Production release setup

GitHub runs release workflows from the tagged commit. Before allowing `v*` tags in the `production` environment:

1. Create a `release` environment that allows only the `main` branch and store `RELEASE_APP_PRIVATE_KEY` as an environment secret there. If migrating an existing installation, remove the repository or organization copy once Release Please uses the environment secret.
2. Verify existing `v*` tags point into `main` history. Create two active [tag rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) targeting `v*`: one that restricts creation with only the Release Please GitHub App on its bypass list, and one that restricts updates and deletions with an empty bypass list.
3. In the `production` environment, require reviewer approval and allow the `main` branch and `v*` tags. For manual deploys, run the workflow from `main` and set its `ref` input to the version or commit you want to deploy.

If a release was tagged before `deploy-production.yml` existed, publishing it or promoting it to stable won’t start a deploy. In **Actions → Deploy Production → Run workflow**, select `main` and enter the old tag or full commit SHA in `ref`. The tagged commit must contain the Wrangler render and smoke-check scripts.

## License

[MIT](./LICENSE)
