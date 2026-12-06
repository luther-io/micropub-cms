# Cloudflare Deployment & Conformance Guide

This guide walks through deploying `micropub-cms` to Cloudflare Workers, D1, and R2 (staging or production), configuring GitHub OAuth login, and running the W3C conformance suite on [`micropub.rocks`](https://micropub.rocks/) (**Issue #13 / ISC-22**).

> Keep your real deployment configs (`apps/server/wrangler.staging.jsonc`, `apps/server/wrangler.production.jsonc`) out of git — they are gitignored so your Cloudflare database IDs, account domains, and allowlisted GitHub usernames stay private.

---

## Prerequisites

- A **Cloudflare account** with Workers, D1, and R2 enabled (R2 requires a card on file even within the free tier)
- **Node.js 26+** and **pnpm 12+** (`pnpm install` already completed from the repo root)
- A **GitHub account** for OAuth authentication into `/admin`
- OpenSSL (`openssl rand -hex 32`) or any CSPRNG to generate `SESSION_SECRET`

---

## Step 1 — Authenticate Wrangler with Cloudflare

From the repository root:

```bash
pnpm --filter @micropub-cms/server exec wrangler login
pnpm --filter @micropub-cms/server exec wrangler whoami
```

Confirm `wrangler whoami` prints the Cloudflare account you want to deploy to.

---

## Step 2 — Create the D1 Database & R2 Bucket

Create a dedicated D1 database and R2 bucket for staging (or production):

```bash
pnpm --filter @micropub-cms/server exec wrangler d1 create micropub-cms-staging
pnpm --filter @micropub-cms/server exec wrangler r2 bucket create micropub-cms-media-staging
```

Save the **`database_id`** printed by `wrangler d1 create` (a UUID like `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).

> **Tip:** If Wrangler asks to automatically add these D1/R2 bindings to `wrangler.jsonc`, choose **No** (`n`) — `wrangler.jsonc` holds local dev defaults, and you'll put your real IDs into the gitignored `wrangler.staging.jsonc` in Step 3.

### Optional: Custom Media Domain on R2

- **Quickest option (no DNS changes):** Use the Worker's built-in read-only media route (`https://<your-worker-domain>/media-files`) as `MEDIA_BASE_URL`. Uploaded images are served with `Cache-Control: public, max-age=31536000, immutable`.
- **Custom CDN domain (optional):** In the Cloudflare Dashboard → **R2** → `micropub-cms-media-staging` → **Settings** → **Public access**, connect a custom domain (e.g., `https://media.example.com`) so you can use it for `MEDIA_BASE_URL` in Step 6 (or per site in `/admin/sites`).

---

## Step 3 — Create `apps/server/wrangler.staging.jsonc` & Apply Remote Migrations

Copy the checked-in template to create your local gitignored staging config (for production, follow [Step 11 — Deploying Production](#step-11--deploying-production), which uses separate resource names):

```bash
cp apps/server/wrangler.staging.example.jsonc apps/server/wrangler.staging.jsonc
```

For this initial setup pass, edit `apps/server/wrangler.staging.jsonc` and set:

- `d1_databases[0].database_id`: paste the UUID from Step 2
- `vars.ALLOWED_GITHUB_USERS`: comma-separated GitHub usernames allowed to sign into `/admin` (for example `octocat`)

> **Fail-closed safety:** `ALLOWED_GITHUB_USERS` is required in every environment. Leave no empty value — `/health` returns `500` and `/admin` refuses sign-in if `ALLOWED_GITHUB_USERS` has no entries.

### Using a Custom Domain Instead of `*.workers.dev` (Optional)

If you own a Cloudflare-proxied domain and want `https://cms.example.com` instead of `*.workers.dev`, add a `routes` entry to `apps/server/wrangler.staging.jsonc` now:

```jsonc
  "routes": [
    { "pattern": "cms.example.com", "custom_domain": true }
  ],
```

### Apply Remote D1 Migrations

Apply all 7 migrations (`0001_users.sql` through `0007_media_assets.sql`) to your remote D1 database:

```bash
pnpm db:migrate:remote -c wrangler.staging.jsonc
```

Confirm when Wrangler prompts to apply the migrations to remote `DB`.

---

## Step 4 — Deploy Once to Get Your Live Worker URL

Run your initial deploy so Cloudflare provisions your live HTTPS Worker URL (including creating your `*.workers.dev` subdomain if you haven't set one up yet, or attaching your custom domain):

```bash
pnpm run deploy -c wrangler.staging.jsonc
```

Wrangler prints your deployed URL at the end, for example:

```text
https://micropub-cms-staging.<your-subdomain>.workers.dev
```

Save that exact `https://<your-worker-domain>` URL — you'll need it in Steps 5 and 6.

> **Expected right now:** `/health` will still return `500` after this first deploy because `SERVER_BASE_URL`, `MEDIA_BASE_URL`, `GITHUB_CLIENT_ID`, and Worker secrets aren't populated yet. That gets fixed in Steps 5–7.

---

## Step 5 — Create Your Staging/Production GitHub OAuth App

Now that you have your live Worker URL from Step 4, create a separate GitHub OAuth App for it (`localhost` OAuth apps only work locally):

1. Open GitHub → **Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App**.
2. Fill in the OAuth App form using the exact URL printed in Step 4:
   - **Application name:** `Micropub CMS Staging`
   - **Homepage URL:** `https://<your-worker-domain>`
   - **Redirect URI** (or **Authorization callback URL**): `https://<your-worker-domain>/auth/github/callback`
3. Click **Register application**.
4. Copy the **Client ID**, then click **Generate a new client secret** and copy the **Client Secret**.

---

## Step 6 — Finish `wrangler.staging.jsonc` & Upload Wrangler Secrets

1. Update `vars` in `apps/server/wrangler.staging.jsonc`:
   - `vars.SERVER_BASE_URL`: `https://<your-worker-domain>` (no trailing slash)
   - `vars.MEDIA_BASE_URL`: `https://<your-worker-domain>/media-files` (or your custom R2 domain `https://media.example.com` from Step 2)
   - `vars.GITHUB_CLIENT_ID`: Client ID from Step 5
   - Confirm `vars.ALLOWED_GITHUB_USERS` is set to your GitHub username(s)
2. Generate a 64-character `SESSION_SECRET`:

   ```bash
   openssl rand -hex 32
   ```

3. Upload `GITHUB_CLIENT_SECRET` (from Step 5) and `SESSION_SECRET` as encrypted Cloudflare Worker secrets (each command prompts interactively — works identically in `fish`, `zsh`, and `bash`):

   ```bash
   pnpm --filter @micropub-cms/server exec wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.staging.jsonc
   pnpm --filter @micropub-cms/server exec wrangler secret put SESSION_SECRET -c wrangler.staging.jsonc
   ```

---

## Step 7 — Redeploy & Smoke Check

Redeploy so the updated `SERVER_BASE_URL`, `MEDIA_BASE_URL`, and `GITHUB_CLIENT_ID` vars in `wrangler.staging.jsonc` take effect:

```bash
pnpm run deploy -c wrangler.staging.jsonc
```

Verify the live endpoints:

1. **Health check:**

   ```bash
   curl -i https://<your-worker-domain>/health
   ```

   **Expected:** `HTTP/2 200` and `{"status":"ok"}`.

2. **IndieAuth discovery headers:**

   ```bash
   curl -I https://<your-worker-domain>/
   ```

   **Expected:** `Link` headers pointing to `indieauth-metadata`, `authorization_endpoint`, `token_endpoint`, and `micropub`.

---

## Step 8 — Bootstrap `/admin` & Create a Staging Site

1. Open `https://<your-worker-domain>/admin` in your browser and sign in with your allowlisted GitHub account.
2. Open `/admin/sites` and create your staging **Site**:
   - **Name:** `Staging Blog`
   - **Site URL:** `https://<your-worker-domain>` (or a staging frontend URL if you are hosting one separately)
   - **Media Base URL (optional):** leave blank to use the Worker's `MEDIA_BASE_URL`, or set a custom R2 media origin
   - **Deploy Webhook URL (optional):** any public `https://` endpoint (such as a Cloudflare Pages Deploy Hook or temporary HTTPS request bin)
   - **Default site:** checked

> **Separate site domain note:** If your staging **Site URL** is on a different domain than the Worker (for example `https://staging.example.com` while the Worker lives at `https://cms.example.com`), IndieAuth clients discover your server by reading `Link` / `<link>` tags at the Site URL. Either point `Site URL` to the Worker URL for `micropub.rocks`, or serve the four IndieAuth `<link>` tags (`indieauth-metadata`, `authorization_endpoint`, `token_endpoint`, `micropub`) on your staging site's HTML/headers.

---

## Step 9 — Run `micropub.rocks` Server Conformance Tests (`ISC-22`)

1. Open [https://micropub.rocks/](https://micropub.rocks/) in your browser.
2. Sign in as a **Server Validator** against your staging URL (`https://<your-worker-domain>` or your IndieAuth-linked Site URL) and authorize the requested scopes when redirected to your staging `/auth` consent screen.
3. Run the applicable W3C Micropub server suites:
   - **Discovery, Auth & Error Handling** (`<link>` / metadata discovery, unauthenticated `401`, insufficient scope `403`, invalid requests `400`)
   - **Create Posts (`POST /micropub`)** — JSON, `application/x-www-form-urlencoded`, and `multipart/form-data` (Article, Note, Photo, Bookmark, Reply, drafts, `mp-slug`, `content: { html }`, `photo: [{ value, alt }]`)
   - **Media Endpoint (`POST /media` & `GET /media?q=source`)** — image upload returning `201 Created` + `Location`, serving the uploaded image over HTTPS
   - **Updates, Deletes & Undeletes (`POST /micropub`)** — `action: "update"` (`replace`, `add`, `delete`), `action: "delete"`, `action: "undelete"`
   - **Queries (`GET /micropub`)** — `q=config`, `q=source` (list + single `url` + `properties[]` filtering), `q=category`, `q=syndicate-to`
4. **Expected exclusions** (intentionally out of v1 scope per [docs/isa/micropub-server.md](./docs/isa/micropub-server.md)):
   - Live POSSE syndication (`mp-syndicate-to` targets)
   - Audio or video media uploads (`POST /media` accepts web images only: JPEG, PNG, WebP, GIF, AVIF)
   - Unsupported post types (`like-of`, `repost-of`, `rsvp`) which intentionally return `400 Bad Request`
5. Record the test run results in [docs/isa/micropub-server.md](./docs/isa/micropub-server.md) (under `Status` → `ISC-22`) and file bug issues for any failures discovered.

---

## Step 10 — Deploying Updates & Rotating Secrets

Every command in this step takes the config of the environment you are updating. The examples use staging; for production, replace `wrangler.staging.jsonc` with `wrangler.production.jsonc` in each command.

After pulling new changes from `main`:

1. Apply migrations and confirm the prompt:

   ```bash
   pnpm db:migrate:remote -c wrangler.staging.jsonc
   ```

2. Only after Wrangler reports the migrations applied (or that there are none to apply), deploy:

   ```bash
   pnpm run deploy -c wrangler.staging.jsonc
   ```

### Rotate `SESSION_SECRET`

Rotating this signs out every admin session in that environment.

```bash
pnpm --filter @micropub-cms/server exec wrangler secret put SESSION_SECRET -c wrangler.staging.jsonc
```

### Rotate `GITHUB_CLIENT_SECRET`

1. In that environment's GitHub OAuth App, click **Generate a new client secret** and copy it.
2. Upload it to the Worker:

   ```bash
   pnpm --filter @micropub-cms/server exec wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.staging.jsonc
   ```

3. Sign out and back in to `/admin` to confirm a fresh login works.
4. Delete the old client secret in GitHub.

---

## Step 11 — Deploying Production

Production is a separate Worker with its own D1 database, R2 bucket, GitHub OAuth App, and secrets. Do not reuse any staging resource name, and do not re-run the Step 3 `cp` command: it would overwrite your staging config. Every edit below goes in `apps/server/wrangler.production.jsonc`.

1. Create the production resources:

   ```bash
   pnpm --filter @micropub-cms/server exec wrangler d1 create micropub-cms-production
   pnpm --filter @micropub-cms/server exec wrangler r2 bucket create micropub-cms-media-production
   ```

2. Copy the template to the production file:

   ```bash
   cp apps/server/wrangler.staging.example.jsonc apps/server/wrangler.production.jsonc
   ```

3. Edit `apps/server/wrangler.production.jsonc` and change **every** field below from its staging value:

   | Field                           | Production value                                    |
   | ------------------------------- | --------------------------------------------------- |
   | `name`                          | `micropub-cms-production`                           |
   | `d1_databases[0].database_name` | `micropub-cms-production`                           |
   | `d1_databases[0].database_id`   | UUID printed by the production `wrangler d1 create` |
   | `r2_buckets[0].bucket_name`     | `micropub-cms-media-production`                     |
   | `vars.ALLOWED_GITHUB_USERS`     | GitHub usernames allowed into production `/admin`   |

   To use a custom domain, add the `routes` entry from Step 3 with your production hostname. Leave `SERVER_BASE_URL`, `MEDIA_BASE_URL`, and `GITHUB_CLIENT_ID` for substep 8.

4. Re-check that `name` in the file is `micropub-cms-production` (the dry run does not print it), then dry-run the deploy and confirm the printed D1 and R2 bindings are the production ones:

   ```bash
   pnpm run deploy -c wrangler.production.jsonc --dry-run
   ```

5. Apply migrations to the production database and confirm the prompt:

   ```bash
   pnpm db:migrate:remote -c wrangler.production.jsonc
   ```

6. Deploy once to get the production URL (`/health` returns `500` until substep 10, as in Step 4):

   ```bash
   pnpm run deploy -c wrangler.production.jsonc
   ```

7. Create a separate production GitHub OAuth App as in Step 5, using the production URL for the homepage and `/auth/github/callback` callback.

8. Finish the `vars` in `apps/server/wrangler.production.jsonc`:

   | Field                   | Production value                                      |
   | ----------------------- | ----------------------------------------------------- |
   | `vars.SERVER_BASE_URL`  | production origin (no trailing slash)                 |
   | `vars.MEDIA_BASE_URL`   | production origin + `/media-files`, or your R2 domain |
   | `vars.GITHUB_CLIENT_ID` | Client ID of the production GitHub OAuth App          |

9. Upload the production secrets. Generate a new `SESSION_SECRET` with `openssl rand -hex 32`; do not reuse staging's.

   ```bash
   pnpm --filter @micropub-cms/server exec wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.production.jsonc
   pnpm --filter @micropub-cms/server exec wrangler secret put SESSION_SECRET -c wrangler.production.jsonc
   ```

10. Redeploy, then run the Step 7 smoke checks against the production URL:

    ```bash
    pnpm run deploy -c wrangler.production.jsonc
    ```

11. Sign in to the production `/admin` and create the production Site as in Step 8.
