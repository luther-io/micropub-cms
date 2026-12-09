# Local Development & Manual Testing Guide

This guide walks you through running `micropub-cms` completely locally using Wrangler's local Cloudflare Workers, D1, and R2 emulation, then manually verifying everything built so far (**Issues #1–#8**).

No Cloudflare account or production deploy is required.

---

## 1. Prerequisites

- **Node.js 26+** (use the version in [`.nvmrc`](./.nvmrc)) and **pnpm 12+** (repo configures `pnpm@12.23.0`)
- A **GitHub account** (used for local passwordless OAuth login into `/admin`)
- `curl` (pre-installed on macOS/Linux), **Bruno**, or **Postman** for testing `/micropub` endpoints

---

## 2. Install Dependencies

From the repository root:

```bash
pnpm install
```

---

## 3. Create a Local GitHub OAuth App

`/admin` uses GitHub OAuth for passwordless sign-in. Creating a localhost OAuth App takes ~1 minute:

1. Open GitHub → **Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App**.
2. Fill in the form with exact local URLs:
   - **Application name:** `Micropub CMS Local`
   - **Homepage URL:** `http://localhost:8787`
   - **Redirect URI** (or **Authorization callback URL**): `http://localhost:8787/auth/github/callback`
3. Click **Register application**.
4. Copy the **Client ID**, then click **Generate a new client secret** and copy the **Client Secret**.

---

## 4. Configure Local Secrets (`apps/server/.dev.vars`)

Non-secret local defaults (`SERVER_BASE_URL`, `MEDIA_BASE_URL`, etc.) are already configured in `apps/server/wrangler.jsonc`. Secrets live in `apps/server/.dev.vars` (which is gitignored).

Create the file `apps/server/.dev.vars` in your editor and paste the following contents:

```dotenv
GITHUB_CLIENT_ID=your-github-client-id
GITHUB_CLIENT_SECRET=your-github-client-secret
ALLOWED_GITHUB_USERS=your-github-username
SESSION_SECRET=replace-with-output-of-openssl-rand-hex-32
```

Generate a random `SESSION_SECRET` (minimum 16 characters; 32 hex bytes = 64 chars):

```bash
openssl rand -hex 32
```

Paste that output as `SESSION_SECRET`, along with your GitHub OAuth App credentials and your GitHub username (`ALLOWED_GITHUB_USERS` is required and can be comma-separated if testing multiple accounts).

---

## 5. Apply Local D1 Database Migrations

Initialize or update Wrangler's local SQLite-backed D1 database:

```bash
pnpm db:migrate:local
```

When Wrangler prompts to confirm applying migrations to the local database `DB`, confirm (`y`). If it prints `No migrations to apply`, your local database is already up to date.

---

## 6. Start the Local Server

```bash
pnpm dev
```

Wrangler starts the Worker at **`http://localhost:8787`**. Keep this terminal open while testing in a second terminal and your browser.

---

## 7. Manual Verification Walkthrough (Issues #1–#9)

### Testing with Postman or Bruno

If you prefer a GUI client over `curl`, use one of the executable test collections below (every request includes assertions so running without a valid token fails on `401` rather than silently showing green):

1. **Bruno (native collection — recommended):**
   - Click **Open Collection** → select [`collections/bruno`](./collections/bruno).
   - Select the **`Local`** environment, paste your full-scope token from Step D into `mpcmsToken` (both `mpcmsToken` and `mpcmsReadToken` are Bruno secret vars so they stay out of git), also paste a Read-write token minted on the second site's Tokens page into `mpcmsNotesToken` for the second-site requests, and run the Collection Runner.
   - The read-only `403` check in folder 2 auto-skips if `mpcmsReadToken` is left blank (so you can run the suite with just `mpcmsToken`). If you populate `mpcmsReadToken`, make sure it is an **active** (not revoked) read-only token.
   - `Create Article` updates `articleUrl` for downstream `Get`, `Update`, `Delete`, and `Undelete` requests, and folder `6. Media Uploads & Library` uses [`collections/bruno/fixtures/`](./collections/bruno/fixtures/) to verify `POST /media`, deduplication, `GET /media-files/*`, `GET /media?q=source`, and multipart `POST /micropub` uploads.
2. **Postman:**
   - Click **Import** → select [`collections/postman/micropub-cms.postman_collection.json`](./collections/postman/micropub-cms.postman_collection.json), set `mpcmsToken` (and optionally an active read-only `mpcmsReadToken`) in Collection Variables, plus `mpcmsNotesToken` (a Read-write token minted on the second site's Tokens page) for the second-site requests, set Postman's working directory to the repository root so the media fixtures in `collections/bruno/fixtures/` resolve automatically (or re-select `sample-photo.png` and `not-an-image.txt` in folder `6. Media Uploads & Library`), and run the Collection Runner (`pm.test(...)` assertions are included on all 29 requests).
3. **OpenAPI exploration (`GET /openapi.json`):**
   - With `pnpm dev` running, you can still import `http://localhost:8787/openapi.json` (**Import → URL** in Postman or **Import Collection → OpenAPI V3** in Bruno) to browse schemas and parameters, though OpenAPI specs do not include executable test assertions.

### Step A — Health & IndieAuth Discovery (Issues #1 & #5)

In a second terminal:

1. **Check server health:**

   ```bash
   curl -i http://localhost:8787/health
   ```

   **Expected:** `HTTP/1.1 200 OK` and `{"status":"ok"}`. If environment configuration is invalid, `/health` returns `500` with `{"status":"error","message":"Invalid configuration"}` (detailed validation errors are logged server-side only).

2. **Check Site discovery:** After adding a Site in Admin, copy its Sign-in Address from the Sites page. For a Site with handle `garden`:

   ```bash
   curl -i http://localhost:8787/sites/garden/
   ```

   **Expected:** `Link` headers for `indieauth-metadata` and `micropub`. The bare `/` shows connection instructions instead.

3. **Check IndieAuth metadata JSON:**

   ```bash
   curl -s http://localhost:8787/sites/garden/.well-known/oauth-authorization-server | jq .
   ```

   _(If you don't have `jq`, omit `| jq .`.)_  
   **Expected:** JSON containing `issuer`, `authorization_endpoint`, `token_endpoint`, and `scopes_supported`.

   Run the read-only Bruno checks with `pnpm smoke:check -- --site-handle garden`. Omit the handle for an empty instance.

---

### Step B — Passwordless GitHub Sign-In (Issue #2)

1. Open **`http://localhost:8787/admin`** in your browser.
   - You should be redirected to `/login` (not logged in yet).
2. Click **Sign in with GitHub** and authorize the local OAuth App.
   - You should land back on **`http://localhost:8787/admin`**, showing your GitHub handle.
   - `/admin` sessions are stored hashed in D1 (`sessions` table). Use **Log out** (`POST /admin/logout`) to revoke the current session or **Sign out all sessions** (`POST /admin/logout-all`) to invalidate every active admin session.
3. Optional security check: if you set `ALLOWED_GITHUB_USERS` to a different username temporarily and restart `pnpm dev`, signing in with your own GitHub account should be rejected (`403`).

---

### Step C — Multi-Site Management (Issue #3)

On **`/admin`** (or navigate to **`http://localhost:8787/admin/sites`**):

1. Create your first site:
   - **Name:** `Main Blog`
   - **Site URL:** `https://example.com`
   - **Default site:** checked
   - **What to expect:** `Main Blog` appears in the sites list and is marked as default.
2. Create a second site:
   - **Name:** `Notes Site`
   - **Site URL:** `https://notes.example.com`
   - Leave **Default site** unchecked.
3. Try editing `Notes Site` (e.g., rename it or add a `Deploy Webhook URL` like `https://example.com/hook`) and verify the change persists after refreshing the page.
4. Click **Set as Default** on `Notes Site`, verify it becomes default, then switch the default back to `Main Blog` (`https://example.com`) for the remaining steps.
5. Optional: test **Delete Site** on a temporary third site — clicking **Delete Site** opens a confirmation modal explaining that deleting a site permanently removes its posts, deletes that site's access tokens, and promotes the oldest remaining site to default if the deleted site was default.

---

### Step D — Access Tokens & Auth Protection (Issue #4)

Navigate to the site's Tokens page, **`http://localhost:8787/admin/sites/{id}/tokens`** (or open `/admin/tokens`, which redirects to your default site's Tokens page):

1. **Create a scoped access token:**
   - **Name:** `Local CLI`
   - **Access:** Read-write (or open **Choose scopes** to pick individual scopes)
   - Click **Copy token** immediately (the plaintext token is only shown once) and set `MPCMS_TOKEN` in your shell:

   ```bash
   # bash / zsh
   export MPCMS_TOKEN="paste-your-token-here"
   ```

   ```fish
   # fish
   set -x MPCMS_TOKEN "paste-your-token-here"
   ```

   - This token belongs to the site whose Tokens page you used. Mint a second token on the Notes site's Tokens page and set it as `MPCMS_NOTES_TOKEN` the same way.

2. **Verify unauthenticated requests are rejected (`401`):**

   ```bash
   curl -i "http://localhost:8787/micropub?q=config"
   ```

   **Expected:** `401 Unauthorized`.

3. **Verify insufficient scopes are rejected (`403`):**
   - Mint a second token on the same site with **Access:** Read-only (`export MPCMS_READ_TOKEN="..."` in bash/zsh, or `set -x MPCMS_READ_TOKEN "..."` in fish).
   - Try creating a post with it:

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_READ_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"type":["h-entry"],"properties":{"content":["Should fail"]}}'
   ```

   **Expected:** `403 Forbidden`.

4. **Revoke & delete a token, and inspect Last seen (`401`):**
   - Click **Revoke** next to the read-only token on the site's Tokens page, then retry `GET /micropub?q=config` with `$MPCMS_READ_TOKEN` (**Expected:** `401 Unauthorized`).
   - Optionally click **Delete** on the revoked token to permanently remove it from the list.
   - Note that new tokens display `Last seen: Never` until used; once you run Bearer requests in Step E, refreshing the Tokens page shows each token's updated **Last seen** timestamp.

---

### Step E — Micropub Capabilities & Creating Posts (Issue #6)

Use your full `$MPCMS_TOKEN` set in Step D (it targets its own site). Requests for the Notes site use `$MPCMS_NOTES_TOKEN`.

1. **Query Micropub configuration (`q=config`):**

   ```bash
   curl -s "http://localhost:8787/micropub?q=config" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   **Expected:** JSON with `media-endpoint`, `destination` (listing only `https://example.com`, the site this token belongs to; the Notes token lists only `https://notes.example.com`), and `post-types` (`article`, `note`, `photo`, `bookmark`, `reply`).

2. **Create a Note (short post without `name`):**

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": ["h-entry"],
       "properties": {
         "content": ["Hello from my local Micropub server!"],
         "category": ["indieweb", "testing"]
       }
     }'
   ```

   **Expected:** `201 Created`, `Location: https://example.com/notes/.../`, and JSON `{"url":"https://example.com/notes/.../"}`.

3. **Create an Article (post with `name`) and a Bookmark (`bookmark-of`):**

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": ["h-entry"],
       "properties": {
         "name": ["My First Local Article"],
         "content": ["Full article body goes here."],
         "category": ["writing", "indieweb"]
       }
     }'
   ```

   **Expected:** `201 Created` at `https://example.com/articles/my-first-local-article/`.

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": ["h-entry"],
       "properties": {
         "name": ["IndieWeb Micropub Spec"],
         "bookmark-of": ["https://micropub.spec.indieweb.org/"],
         "content": ["Great reference for Micropub."],
         "category": ["indieweb"]
       }
     }'
   ```

   **Expected:** `201 Created` at `https://example.com/bookmarks/indieweb-micropub-spec/`.

4. **Save a draft on the second site with its own token:**

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_NOTES_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": ["h-entry"],
       "mp-destination": "https://notes.example.com",
       "properties": {
         "content": ["Draft note for second site"],
         "post-status": ["draft"]
       }
     }'
   ```

   **Expected:** `201 Created` with URL starting with `https://notes.example.com/notes/.../`. Sending the same request with `$MPCMS_TOKEN` returns `403` "Access token is pinned to a different site".

5. **Check categories (`q=category`):**

   ```bash
   curl -s "http://localhost:8787/micropub?q=category" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   **Expected:** `{"categories":["indieweb","testing","writing"]}` (distinct sorted categories from the token's site).

6. **Verify unsupported post types are rejected (`400`):**

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": ["h-entry"],
       "properties": {
         "like-of": ["https://example.org/post/1"]
       }
     }'
   ```

   **Expected:** `400 Bad Request`.

---

### Step F — Listing & Querying Posts (`q=source`, Issue #7)

1. **List published posts on the token's site:**

   ```bash
   curl -s "http://localhost:8787/micropub?q=source&limit=10&offset=0" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   **Expected:** JSON with `"items"` containing your published posts (ordered newest-first) and `"paging": {"limit":10,"offset":0,"total":3,"hasMore":false}`. Drafts on the second site do not appear here.

2. **Query the second site including drafts:**

   ```bash
   curl -s "http://localhost:8787/micropub?q=source&mp-destination=https://notes.example.com&post-status=all" \
     -H "Authorization: Bearer $MPCMS_NOTES_TOKEN"
   ```

   **Expected:** Includes the draft post from Step E.4 with `"post-status": ["draft"]`.

3. **Fetch a single post by canonical URL and filter properties:**

   ```bash
   curl -s "http://localhost:8787/micropub?q=source&url=https://example.com/articles/my-first-local-article/" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   And filtered to specific properties:

   ```bash
   curl -g -s "http://localhost:8787/micropub?q=source&url=https://example.com/articles/my-first-local-article/&properties[]=name&properties[]=category" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   **Expected:** First returns the full `h-entry` object; second returns only `name` and `category` inside `properties`.

---

### Step G — Updating, Deleting, and Restoring Posts (Issue #8)

1. **Update an existing post (replace content, add a tag):**

   ```bash
   curl -s -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action": "update",
       "url": "https://example.com/articles/my-first-local-article/",
       "replace": {
         "name": ["Updated Article Title"],
         "content": ["Updated body content."]
       },
       "add": {
         "category": ["edited"]
       }
     }'
   ```

   **Expected:** `200 OK` and `{"url":"https://example.com/articles/my-first-local-article/"}` — notice the canonical URL stays immutable even though `name` changed. Re-fetch with `q=source&url=...` to verify the updated `name`, `content`, and `category`.

2. **Soft-delete the post:**

   ```bash
   curl -s -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action": "delete",
       "url": "https://example.com/articles/my-first-local-article/"
     }'
   ```

   **Expected:** `200 OK` and `{"deleted":true}`. Querying `q=source` or `q=source&url=...` now excludes/returns `404` for that post.

3. **Restore (`undelete`) the post:**

   ```bash
   curl -s -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action": "undelete",
       "url": "https://example.com/articles/my-first-local-article/"
     }'
   ```

   **Expected:** `200 OK` and `{"url":"https://example.com/articles/my-first-local-article/"}`. Re-running `q=source&url=...` shows the post again.

---

### Step H — Media Uploads & Media Library (Issue #9)

1. **Upload an image (`POST /media`):**

   ```bash
   curl -i -X POST http://localhost:8787/media \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -F "file=@/path/to/photo.jpg"
   ```

   **Expected:** `201 Created` with a `Location` like `http://localhost:8787/media-files/<site-id>/2026/11/<short-hash>-photo.jpg`. Opening that URL returns the image with `Cache-Control: public, max-age=31536000, immutable`. Uploading the same file again returns the same `Location`.

2. **Verify rejected uploads:** a non-image file returns `400 Bad Request`; a file over 20 MB returns `413`.

3. **List the media library (`GET /media?q=source`):**

   ```bash
   curl -s "http://localhost:8787/media?q=source" \
     -H "Authorization: Bearer $MPCMS_TOKEN"
   ```

   **Expected:** `items` newest first (`url`, `published`, `name`, `content-type`, `size`) for the token's site only. Use `$MPCMS_NOTES_TOKEN` to list the second site; `&mp-destination=` with the other site's URL returns `403`.

4. **Create a Photo with a multipart file upload (`POST /micropub`):**

   ```bash
   curl -i -X POST http://localhost:8787/micropub \
     -H "Authorization: Bearer $MPCMS_TOKEN" \
     -F "h=entry" \
     -F "content=Morning light on the pier" \
     -F "mp-photo-alt=Sunrise over the pier" \
     -F "photo=@/path/to/photo.jpg"
   ```

   **Expected:** `201 Created` with `Location: https://example.com/photos/morning-light-on-the-pier/`; `q=source&url=...` shows the stored media URL under `photo`.

---

### Step I — Viewing Posts & Media in the Browser (Issue #37)

1. Open [http://localhost:8787/admin/sites](http://localhost:8787/admin/sites) while signed in and click **Posts** on a site.

   **Expected:** `/admin/sites/<site-id>/posts` lists that site's posts newest first, each with its type, status (`Published`, `Draft`, or `Deleted`), publish date, and canonical URL.

2. Click a post title.

   **Expected:** its stored properties, tags, any photos rendered with their alt text, and the raw Markdown or HTML source.

3. Go back to the site's posts and click the **Media** pill (or **Media** on the Sites page).

   **Expected:** thumbnails of the images uploaded in Step H, newest first, with filename, type, and size. Clicking one opens the public media URL.

These pages are read-only; there are no create, edit, or delete controls.

---

### Step J — Deploy Webhooks (Issue #12)

1. In `/admin/sites`, set a site's **Deploy Webhook URL** to an `https://` endpoint (for local inspection, a temporary HTTPS request bin such as Webhook.site or a Cloudflare Pages Deploy Hook; plain `http://` and private/local IPs are rejected with `400`).
2. Publish a post (`POST /micropub`), edit a published post, transition a post between `draft` and `published`, or delete/undelete a published post.
   - **Expected:** The Worker sends an async `POST` (via `ctx.waitUntil`) with `{ event, site_url, post_url, timestamp }` to `deploy_webhook_url`.
3. Create, edit, or delete a **draft** without publishing it.
   - **Expected:** No deploy webhook request is sent.

---

## 8. Running Automated Tests, Linting & Typechecking

Run formatting/lint checks, TypeScript typechecking, and the automated Vitest suite (uses `@cloudflare/vitest-plugin` against isolated Workers/D1/R2 per test) from the repo root:

```bash
pnpm check
pnpm test
pnpm typecheck
```

---

## 9. Resetting Local Data

To wipe your local D1 SQLite and R2 state and start completely fresh:

```bash
rm -rf apps/server/.wrangler/state
pnpm db:migrate:local
```

---

## 10. Next Up (Remaining v1 Milestones)

All core server endpoints and `/admin` workflows are complete locally. Remaining milestones are deployment & external interoperability verification:

- **Issue #13:** Document Cloudflare deployment, deploy staging Worker/D1/R2, and run `micropub.rocks` conformance tests
- **Issue #14:** End-to-end OutPost (macOS/iOS) walkthrough against staging with media uploads and deploy webhook triggers
