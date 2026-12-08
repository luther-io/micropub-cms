# Deploy Micropub CMS to Cloudflare

## Deploy an already configured environment

In your GitHub repository, open **Actions → Deploy → Run workflow**. Select workflow branch **main**, target **staging**, and ref **main**. Click **Run workflow**. The CLI equivalent, from the repository root:

```sh
gh workflow run deploy.yml --ref main -f environment=staging -f ref=main
```

Open the new run. Look for a green **verify** job and a green **deploy-staging** job, including **Run Phase 1 Bruno smoke checks (staging)**. A run with skipped deploy jobs hasn't deployed anything. Open `/admin` on the Worker and sign in with an allowlisted GitHub account to check OAuth separately.

For configured **production**, select `production` and the release tag you intend to deploy, then approve the GitHub Environment deployment. The workflow accepts `main`, a `vX.Y.Z` release tag, or a full commit SHA in `main` history.

## First-time setup: staging on `workers.dev`

Use a GitHub repository you administer with Actions enabled, a Cloudflare account with Workers, D1, and R2 enabled, and a `workers.dev` subdomain. From the repository root, use the Node version in `.nvmrc`, the pnpm version in `package.json`, and an authenticated GitHub CLI. The variable assignments below use **fish**.

### 1. Create the storage and discover the Worker URL

```fish
pnpm install --frozen-lockfile
gh auth status
pnpm --filter @micropub-cms/server exec wrangler whoami
```

Confirm the GitHub repository (`gh repo view`) and Cloudflare account. Record the **account ID** from `whoami`. Choose names for this environment and replace `YOUR_GITHUB_LOGIN`:

```fish
set -gx WORKER_NAME micropub-cms-staging
set -gx D1_DATABASE_NAME micropub-cms-staging
set -gx R2_BUCKET_NAME micropub-cms-media-staging
set -gx ALLOWED_GITHUB_USERS YOUR_GITHUB_LOGIN

pnpm --filter @micropub-cms/server exec wrangler d1 list
pnpm --filter @micropub-cms/server exec wrangler r2 bucket list
```

Reuse your existing staging resources. Run each creation command **only if that resource is missing**:

```fish
pnpm --filter @micropub-cms/server exec wrangler d1 create $D1_DATABASE_NAME --no-update-config
pnpm --filter @micropub-cms/server exec wrangler r2 bucket create $R2_BUCKET_NAME --no-update-config
```

Set the D1 UUID from the list or creation output, then check for an existing Worker:

```fish
set -gx D1_DATABASE_ID YOUR_STAGING_DATABASE_UUID
pnpm --filter @micropub-cms/server exec wrangler deployments list --name $WORKER_NAME
```

**If the Worker already exists**, use its live URL from the Cloudflare dashboard and skip the following block. **If Wrangler says the Worker does not exist**, run this once to get its URL. For an auth or network error, resolve the error before continuing.

```fish
env SERVER_BASE_URL=https://placeholder.invalid MEDIA_BASE_URL=https://placeholder.invalid/media-files GITHUB_CLIENT_ID=placeholder pnpm wrangler:render
pnpm --filter @micropub-cms/server exec wrangler d1 migrations apply DB --remote -c wrangler.deploy.jsonc
pnpm --filter @micropub-cms/server exec wrangler deploy -c wrangler.deploy.jsonc
```

The last command prints the Worker URL. The config is generated at `apps/server/wrangler.deploy.jsonc` and is gitignored. Keep real IDs out of the tracked `wrangler.jsonc`. This first deployment uses placeholder URLs; the Actions deploy replaces them.

### 2. Set up admin sign-in

In the same fish shell, set `SERVER_BASE_URL` to the actual URL with **no trailing slash**:

```fish
set -gx SERVER_BASE_URL https://micropub-cms-staging.YOUR_SUBDOMAIN.workers.dev
set -gx MEDIA_BASE_URL "$SERVER_BASE_URL/media-files"
pnpm --filter @micropub-cms/server exec wrangler secret list --name $WORKER_NAME
```

Only if `SESSION_SECRET` is missing, generate it directly into Cloudflare. Replacing it signs out existing sessions.

```fish
openssl rand -hex 32 | pnpm --filter @micropub-cms/server exec wrangler secret put SESSION_SECRET --name $WORKER_NAME
```

In [GitHub OAuth Apps](https://github.com/settings/developers), create or reuse a dedicated staging OAuth app. Set **Homepage URL** to your actual `SERVER_BASE_URL` and **Authorization callback URL** to that URL followed by `/auth/github/callback`. Copy its public **Client ID** for step 5.

For a new or existing Worker, skip the command below only if `GITHUB_CLIENT_SECRET` is already set to a valid secret for that same OAuth app. Otherwise, paste the selected app's **Client secret** at Wrangler's hidden prompt before deploying its Client ID:

```fish
pnpm --filter @micropub-cms/server exec wrangler secret put GITHUB_CLIENT_SECRET --name $WORKER_NAME
```

Both runtime secrets belong on the Worker. GitHub Actions doesn't need their values.

### 3. Protect the GitHub deployment

1. Open **Settings → Environments**, create or select `staging`, and under **Deployment branches and tags** choose **Selected branches and tags**. Add the **branch** `main`. Verify that it's the only entry; remove wildcard or tag entries.
2. Open **Settings → Rules → Rulesets**. Verify an **active** ruleset for `main` requires pull requests, blocks force pushes, and requires the GitHub Actions status check **`tests_before_deploy`**. If the check isn't listed, let the CI workflow pass on a pull request first. Confirm these protections before adding deployment credentials.
3. For release-please, create a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) with your repository owner as **Resource owner**, access only to this repository, and **Contents** and **Pull requests** set to **Read and write**. If your organization requires approval, wait for approval. Paste the token at this prompt:

   ```fish
   gh secret set RELEASE_PLEASE_TOKEN
   ```

   This is a **repository secret** so release-please can open release pull requests that trigger CI. It grants no Cloudflare access.

### 4. Create the Cloudflare deploy token

Open [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens), click **Create Token**, and give it a name such as `micropub staging deployer`.

1. Under **Policies**, choose **Start from scratch**. The **Edit Cloudflare Workers** preset grants more permissions than this deployment needs.

   ![Cloudflare Create token page with the Start from scratch option](images/deploy/01-create-token.png)

2. Select **Start with an Account policy**.

   ![Custom policy menu showing Account, Zone, and User options](images/deploy/02-account-policy.png)

3. Include only your target account. Add **D1 → Edit**, **Workers R2 Storage → Edit**, and **Workers Scripts → Edit**. Edit includes read access. These grants apply across that account; separate staging and production tokens in a shared account do not isolate the resources.
4. Choose an expiration you can renew before it lapses. Leave **Client IP address filtering** blank for standard GitHub-hosted runners. Click **Continue to summary** and verify the account and the three permissions.

   ![Token summary showing the three Edit permissions; expiration is your choice](images/deploy/03-token-summary.png)

5. Click **Create Token**, copy the one-time value, and paste it at the prompt for the **staging Environment**:

   ```fish
   gh secret set CLOUDFLARE_API_TOKEN --env staging
   ```

### 5. Connect GitHub Actions and deploy

In the same shell, set the staging **Environment variables** using the values from steps 1 and 2:

```fish
gh variable set WORKER_NAME --env staging --body "$WORKER_NAME"
gh variable set D1_DATABASE_NAME --env staging --body "$D1_DATABASE_NAME"
gh variable set R2_BUCKET_NAME --env staging --body "$R2_BUCKET_NAME"
gh variable set SERVER_BASE_URL --env staging --body "$SERVER_BASE_URL"
gh variable set MEDIA_BASE_URL --env staging --body "$MEDIA_BASE_URL"
gh variable set ALLOWED_GITHUB_USERS --env staging --body "$ALLOWED_GITHUB_USERS"
gh variable set OAUTH_CLIENT_ID --env staging --body YOUR_PUBLIC_OAUTH_CLIENT_ID
```

Store the two remaining **Environment secrets**. Paste the Cloudflare account ID from `wrangler whoami` when prompted:

```fish
gh secret set D1_DATABASE_ID --env staging --body "$D1_DATABASE_ID"
gh secret set CLOUDFLARE_ACCOUNT_ID --env staging
```

This **repository** flag enables both staging and production deployments. You can enable it to test staging now, but **leave the release-please release pull request open until production is configured**. Merging it creates a release and triggers the production deploy, which fails if the production variables or secrets are missing.

```fish
gh variable set DEPLOY_ENABLED --body true
```

[Run the staging workflow](#deploy-an-already-configured-environment). After the first successful sign-in, configure your default Site at `/admin/sites`.

For a new production environment, use [the production bootstrap instructions](../.agents/skills/bootstrap-environment/SKILL.md): provision separate resources, OAuth app, and token; restrict the `production` Environment to `main` and require a reviewer. A custom domain needs additional zone permissions beyond the three shown here.
