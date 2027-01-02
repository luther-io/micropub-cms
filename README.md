# Micropub CMS

A lightweight, self-hostable headless CMS speaking [W3C Micropub](https://www.w3.org/TR/micropub/) and [IndieAuth 1.1](https://indieauth.spec.indieweb.org/) on Cloudflare Workers, D1, R2, and Cloudflare Images.

Author Articles, Notes, Photos, Videos, Bookmarks, and Replies from native clients like [OutPost](https://jimmitchell.dev/outpost/), store private originals alongside upfront WebP Display Variants and camera EXIF, and build your website with any static site generator via `GET /micropub?q=source` and `GET /media?q=source`.

## Connect a writing app

In **Admin → Sites**, copy the **CMS sign-in address** and enter it in your app. To start with a specific Site, copy its **IndieAuth endpoint** (`/sites/{handle}/`). Both addresses return the same user profile (`me`).

Review the Sites and permissions before approving. **All current and future Sites** includes Sites you add later. Checking individual Sites keeps the list fixed, even if you check every Site today. If the app leaves out the sign-in address, choose the Sites yourself. Uncheck any permissions the app doesn’t need.

Before selecting **Authorize application**, you can enter a **Connection name** such as “OutPost on my phone”. The name stays in the CMS. Each sign-in can have its own name, even for the same app and Site. In **Admin → Connected Apps**, choose **Rename** to change it or clear it to show the client URL as the heading again.

`GET /micropub?q=config` lists each authorized Site with a permanent `uid`, a `name` and a public `url`. Send the exact `uid` as `mp-destination` for post and media requests. For example:

```json
{
  "mp-destination": "https://cms.example.com/destinations/0123456789abcdef01234567",
  "type": ["h-entry"],
  "properties": { "content": ["Testing a note"] }
}
```

Use the query string for reads. Writes also accept the destination in JSON or a form field, including after an uploaded file. If omitted, the CMS uses the sole authorized Site or, for multiple Sites, the authorized Admin default. If the default is outside the grant, supply a destination. Empty, conflicting, stale and unauthorized destinations fail.

For the Astro loader, copy **Site destination** from Admin into `MPCMS_SITE`. Existing clients using a public URL as the UID need to refresh configuration.

In **Admin → Connected Apps**, each active sign-in appears separately, even for the same app. Check the date, last activity, permissions and Sites before choosing **Revoke**. Only that connection loses access. Older connections show the connection date when the approval date is unavailable. Manage manual API tokens under **Sites → Tokens**.

Changing a handle keeps connected apps and manual tokens on the original Site. Restart unfinished sign-ins that used the old address. Deleting a Site removes access to it. Connections keep access to any remaining approved Sites. Deleting your last Site revokes all your Micropub tokens, including all-Sites connections. Creating a new Site cannot restore revoked access.

## Photo locations

Set `MAPS_CO_GEOCODE_KEY` as a Cloudflare Worker secret and apply the D1 migrations. Under **Edit site details**, enable **Look up photo locations with Maps.co** for each Site that should use it. The setting defaults to off.

For new geotagged uploads, the Worker sends the photo's GPS coordinates to [Maps.co](https://geocode.maps.co/docs/) in the background. The original stays private. Only the place name and credit are saved as location metadata. Turning lookups off keeps saved locations visible.

Open a photo in **Media** or read `GET /media?q=source`. Each item's `location` is `null` until resolved, then contains `city`, `region` (both nullable), `country`, `countryCode` and `attribution`. Display [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) with the place. Late results appear on the next normal build. A failed lookup leaves the location blank.

For earlier uploads, choose **Media → Backfill Locations** on a Site with lookups enabled. Keep the page open while the CMS checks batches of originals and sends GPS coordinates to Maps.co. It skips photos without GPS or with saved locations. If Maps.co rate-limits the requests, wait and continue from Media. Each saved location survives an interruption. **Backfill WebP & EXIF** runs separately, shows its progress on the page, and never contacts Maps.co.

Uploads and backfills across all Sites share one D1 counter. The CMS spaces lookups at least 250 ms apart for the first 25,000 attempts, then 1.1 seconds apart to stay within the [free plan](https://geocode.maps.co/plans/). The counter only tracks this CMS instance. A `429` pauses lookups across all Sites for the provider's `Retry-After` interval, or one minute if unavailable.

Run **Backfill Locations** again to retry missed photos, including uploads made during a pause. For persistent failures, check Worker logs for `Photo location lookup failed`. The reason identifies provider HTTP errors, transport failures, invalid responses, database errors or unreadable originals.

## Videos

Upload an MP4 or MOV of up to 90 MB to the media endpoint and use its URL as a post's `video` property. The CMS keeps the original private and converts it to an H.264 MP4 of at most 1920 pixels on the long side, with a poster image. iPhone HEVC and HDR videos work. The upload returns the final URL immediately, but the file only exists once it is converted.

The site build starts when the video is ready. Until then, read-only tokens don't see the post in `GET /micropub?q=source`, so another build can't publish it early. **Media** and **Post Details** show a failed conversion with **Retry Conversion**. In `GET /media?q=source`, a video has a `status` of `processing`, `ready` or `failed`, its `duration` in seconds, and its poster sizes in `variants`. If place lookups are on, they also work for geotagged videos. The public MP4 can still contain the location your phone recorded.

Conversion runs `ffmpeg` in a [Cloudflare Container](https://developers.cloudflare.com/containers/), which needs the Workers Paid plan. To turn it on:

1. Update your website first, so its build accepts Video posts at `/videos/<slug>/`.
2. Give the deploy token permission to edit Containers.
3. Set the `VIDEO_ENABLED` variable to `true` in the `production` GitHub environment and deploy. If you deploy from your own computer, Docker must be running.

Without it, the CMS doesn't list Video as a post type and rejects video uploads.

## Private and unlisted posts

Set a post's `visibility` when you create or update it:

| Value              | Who sees it                                                              |
| ------------------ | ------------------------------------------------------------------------ |
| `public` (default) | Everyone                                                                 |
| `unlisted`         | Anyone with the link. Your website must leave it out of lists and feeds. |
| `private`          | Only you, in the CMS and your Micropub apps                              |

`GET /micropub?q=source` leaves out unlisted and private posts. Add `visibility=unlisted`, `private` or `all` to get them. `private` and `all` need a token with the `draft`, `create` or `update` scope, so a read-only site build can't receive private posts.

To publish unlisted posts, make your website also load `visibility=unlisted`. Until then, their links return a 404. Photos and videos keep their public addresses, even in a private post.

For a private reading list in a Micropub client, follow the [read later guide](docs/read-later-client.md).

## Bookmark titles

If a new bookmark has no `name`, the CMS reads the page's title in the background and adds it. A title you send or add yourself is never replaced. Some sites refuse these requests, and their bookmarks stay untitled.

## Deleting posts and media

Open a post in **Posts** and choose **Delete post**. It leaves your site at the next build. To bring it back, open it from **Posts → Deleted** and choose **Restore post**.

Open a file in **Media** and choose **Delete image** or **Delete video**. The CMS first lists the posts that will change:

- The file is removed from every post that uses it. A published photo or video post with nothing else to show becomes a draft.
- If the file appears in a post's text, you must remove it there first.
- Every size and the private original are erased. This can't be undone. Browsers and CDNs may keep a cached copy for a while.

Apps can't leave a published photo, video, bookmark or reply without its photo, video or link. The CMS answers `400 invalid_request` and names the missing property. An app can add a replacement in the same request, save the post as a draft, or delete it.

## Social sharing

Open **Account → Ferryman** and enter a [Ferryman API key](https://ferryman.io/developers). **Verify and save** lists the connected networks and turns on **Dry run**. Use **Refresh networks** after changing connections in Ferryman. This setup step does not send social posts. Links from earlier shares stay in Post Details and in `properties.syndication`.

Use a separate key for staging and leave Dry run on. Each CMS account's key is encrypted with a key derived from its owner ID and the Worker's `SESSION_SECRET`. After rotating that secret, enter the Ferryman key again.

Turn on **Crosspost new public posts with Ferryman** in **Edit Site** for each Site you want to share. The CMS checks the public page before sending a post to all connected networks. Notes, private and unlisted posts are skipped. The CMS shares only on first public publication. It doesn't backfill, sync edits or delete social posts.

**Posts** shows progress. **Post Details** lists previews, published links and failures. Retry a confirmed failure there. If the outcome is uncertain, check the network directly. Changing a connection, Dry run, Site settings or the post can cancel pending work.

Apps can use `GET /syndication` with `read` access. Pass the post's `url` and the Site's `mp-destination` UID from `q=config`. With `update` access, use `POST /syndication/retry` with the same query parameters and a JSON body containing only the returned `retryId`. Fetch status again after the attempt. See `/openapi.json` for examples. `properties.syndication` combines successful links with older shares.

The old account and delivery tables remain in D1 but nothing reads the saved credentials. Revoke the app password in Bluesky and remove the app in Threads if you no longer use them. You can delete the `THREADS_APP_ID` and `THREADS_APP_SECRET` Worker secrets.

## Optional deployment notifications

Ferryman crossposting can use verified deployment notifications to start the public page check.

The CMS waits once per post. By default it checks the permalink about every 30 seconds for up to 15 minutes. Keep the outgoing deploy hook. To replace polling for a Site, configure **one** source below, deploy the CMS with its bindings, then add the Site mapping in D1. Use `SELECT id, slug FROM sites` to find the Site ID.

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

Set the repository variable `DEPLOY_ENABLED=true` to enable release automation and deployments. Configure the `staging`, `release` and `production` GitHub environments as described below. Keep `SESSION_SECRET` and `GITHUB_CLIENT_SECRET` as separate Cloudflare Worker secrets for each deployment environment.

- **Before merge:** Require `tests_before_deploy` and resolve all review conversations. AI review is optional.
- **On merge:** [CI](./.github/workflows/ci.yml) runs `pnpm check` and a Worker dry run. [Release Please](./.github/workflows/release-please.yml) updates the release PR or publishes a release when that PR merges.
- **Staging:** After CI passes on `main`, [Deploy Staging](./.github/workflows/deploy-staging.yml) applies D1 migrations, deploys the tested commit and runs `pnpm smoke:check`. This includes release merges. A queued job or rerun refuses to deploy if `main` has moved. To retry, rerun the deployment for the current `main` commit.
- **Production:** Publishing or promoting a stable GitHub Release (`v*`) triggers [Deploy Production](./.github/workflows/deploy-production.yml). It verifies the release commit, waits for reviewer approval, renders the Wrangler config, applies D1 migrations, deploys that commit and runs `pnpm smoke:check`.
- **Running version:** Every CMS page, including `/login`, shows the release or package version and short commit (e.g. `v0.0.19+abc1234`). Staging also shows **Staging**. Deployment smoke checks compare the public home page footer with the expected release tag or full commit. Signed-in Admin links to GitHub and shows **Deployed** in your browser's time zone. A rollback shows the restored version's original upload time.
- **Rollback:** Use Cloudflare Workers [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) (`wrangler rollback`) and [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

### Optional PR reviews

[PR-Agent](./.github/workflows/pr-agent.yml) sends PR context and diffs to Claude Haiku 5.5 through the [Anthropic API](https://platform.claude.com/docs/en/about-claude/pricing). It reads the [code review rules](./AGENTS.md#code-reviews) and [security review guidelines](./SECURITY.md) from `main` and posts a summary comment. To enable it:

1. Create a `pr-review` GitHub environment restricted to the `main` branch. Store a dedicated Anthropic API key there as the `CLAUDE_PR_AGENT_KEY` secret.
2. On public repositories, create an active [Actions policy](https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution) targeting only `.github/workflows/pr-agent.yml`. Allow only your GitHub account and the `pull_request_target` and `issue_comment` events. GitHub blocks `pull_request_target` by default.
3. Set the **repository** variable `PR_AGENT_USER` to your GitHub login. Remove it to disable reviews.

PR-Agent reviews your same-repository PRs targeting `main` when you open or reopen a ready PR or mark a draft ready. Comment `/review` on the PR to request another review, including on a draft.

### Staging setup

Restrict the `staging` GitHub environment to the `main` branch. Store `CLOUDFLARE_ACCOUNT_ID`, a dedicated `CLOUDFLARE_API_TOKEN` and `D1_DATABASE_ID` as environment secrets. Set the variables in [Deploy Staging](./.github/workflows/deploy-staging.yml) here, including `SMOKE_SITE_HANDLE`. Use a separate Worker, database, buckets, OAuth app and custom domain. Set the OAuth callback to `/auth/github/callback` on the staging host. Keep any build notifications and sharing destinations isolated from production.

If you rename the Worker, set `CMS_WORKFLOW_NAME` to the existing Cloudflare Workflow name alongside the new `WORKER_NAME`. Otherwise the renderer derives the Workflow name from the Worker name. All staging deploy jobs must share the `deploy-staging` concurrency group through smoke testing. When rendering staging config, pass `CMS_ENVIRONMENT=staging`, `CMS_REPOSITORY=owner/repo` and the full deployed commit SHA as `CMS_REVISION`.

### On-demand staging publishing test

Choose **Actions → Test staging publishing → Run workflow → main**, or run `gh workflow run publishing-e2e.yml --ref main`. Follow the steps in the Actions log. This manual check is independent of deployments and release checks.

The [runner](./scripts/publishing-e2e.mjs) publishes “Testing a photo” with a unique marker, edits it, then removes it. It checks the index, permalink, archive, RSS and public journal after each change. A draft, private post, unlisted post and second Site post must remain absent. Each rebuild has five minutes. The test reuses a staging WebP and soft-deletes only its own posts, including after failed checks. If the job is forcibly cancelled or cleanup fails, check the logged run ID in both staging Sites before removing anything.

Use two isolated synthetic Sites with sharing disabled. Only the first should have an Astro deploy hook. In the **main-only staging environment**, set these secrets:

- `PUBLISHING_WRITER`: a token for the Astro Site with `create update delete`.
- `PUBLISHING_CONTROL_WRITER`: a separate token for the control Site with `create delete`.
- `PUBLISHING_TARGETS`: a JSON object like the one below. Keep these values in one environment secret so Actions does not print hostnames. Copy each Site UID and public URL from its `q=config` entry. Use a `staging-` or `staging.` CMS host, a reserved `.invalid` control origin, and an existing synthetic 960px display variant served by the staging CMS.

```json
{
  "SERVER_BASE_URL": "https://staging-cms.example",
  "MPCMS_SITE": "https://staging-cms.example/destinations/aaaaaaaaaaaaaaaaaaaaaaaa",
  "MPCMS_PUBLIC_URL": "https://journal.example",
  "CONTROL_SITE": "https://staging-cms.example/destinations/bbbbbbbbbbbbbbbbbbbbbbbb",
  "CONTROL_URL": "https://control.invalid",
  "PHOTO_URL": "https://staging-cms.example/media-files/aaaaaaaaaaaaaaaaaaaaaaaa/2026/12/0123456789ab-lake-123-w960.webp"
}
```

Keep the read-only build token and deploy hook out of the runner. Run `pnpm test:scripts` for offline checks.

### Production release setup

GitHub runs release workflows from the tagged commit. Before allowing `v*` tags in the `production` environment:

1. Create a `release` environment that allows only the `main` branch and store `RELEASE_APP_PRIVATE_KEY` as an environment secret there. If migrating an existing installation, remove the repository or organization copy once Release Please uses the environment secret.
2. Verify existing `v*` tags point into `main` history. Create two active [tag rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) targeting `v*`: one that restricts creation with only the Release Please GitHub App on its bypass list, and one that restricts updates and deletions with an empty bypass list.
3. In the `production` environment, require reviewer approval and allow the `main` branch and `v*` tags. For manual deploys, run the workflow from `main` and set its `ref` input to the version or commit you want to deploy.

If a release was tagged before `deploy-production.yml` existed, publishing it or promoting it to stable won’t start a deploy. In **Actions → Deploy Production → Run workflow**, select `main` and enter the old tag or full commit SHA in `ref`. The tagged commit must contain the Wrangler render and smoke-check scripts.

## License

[MIT](./LICENSE)
