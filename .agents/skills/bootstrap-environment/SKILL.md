---
name: bootstrap-environment
description: Guide coding agents and repository owners through idempotently bootstrapping local, staging, or production environments for Micropub CMS using Cloudflare skills/MCP (wrangler) and gh CLI, while keeping secrets out of chat and public git history.
---

# Bootstrap Environment (`local` | `staging` | `production`)

Use this skill whenever setting up a fresh `local`, `staging`, or `production` environment for `micropub-cms`, or onboarding a forked self-hosted instance onto GitHub Actions continuous deployment.

## Non-Negotiable Security Guardrails

- **Never ask the user to paste secret values into chat.** Credentials (`CLOUDFLARE_API_TOKEN`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`) must be created and entered out-of-band by the human (or piped directly into `wrangler secret put` without echoing to stdout).
- **Keep runtime app secrets Cloudflare-only.** `SESSION_SECRET` and `GITHUB_CLIENT_SECRET` live exclusively as Cloudflare Worker secrets — never store them in GitHub Actions secrets, GitHub Environment variables, or committed files.
- **Keep personal domains, Cloudflare IDs, and usernames out of git (`ISC-20`).** Never edit `apps/server/wrangler.jsonc` with real staging/production `database_id`, `bucket_name`, domains, or `ALLOWED_GITHUB_USERS`.
- **Isolate Cloudflare API tokens per environment.** `staging` and `production` GitHub Environments must each use their own narrowly scoped `CLOUDFLARE_API_TOKEN`.
- **Protect the Environment before storing any secret.** Always create the GitHub Environment, prune every non-`main` deployment branch policy, add `main`, and verify protection rules before uploading `CLOUDFLARE_API_TOKEN` or any other secret.

---

## Mode 1 — `local`

1. Copy `.env.example` to `apps/server/.dev.vars` (if missing) and confirm local placeholder values are present.
2. Apply local D1 migrations:
   ```bash
   pnpm db:migrate:local
   ```
3. Start the local Worker:
   ```bash
   pnpm dev
   ```
4. Verify with the Phase 1 Bruno smoke suite:
   ```bash
   pnpm smoke:check -- --url http://localhost:8787
   ```

---

## Mode 2 — `staging` or `production`

Determine `<env>` (`staging` or `production`), `<worker_name>` (e.g., `micropub-cms-staging` or `micropub-cms`), `<d1_name>`, and `<r2_name>` before mutating any resources.

### Step 1 — Preflight Auth Checks

Verify both CLIs are authenticated before making changes:

```bash
pnpm --filter @micropub-cms/server exec wrangler whoami
gh auth status
```

If either is not signed in, stop and ask the user to authenticate in their terminal (`wrangler login` / `gh auth login`).

### Step 2 — Idempotently Create or Reuse Cloudflare D1 & R2

Always list existing resources first so re-runs never create duplicates:

```bash
pnpm --filter @micropub-cms/server exec wrangler d1 list
pnpm --filter @micropub-cms/server exec wrangler r2 bucket list
```

Create only what is missing (answer **No** if Wrangler prompts to edit `wrangler.jsonc`):

```bash
pnpm --filter @micropub-cms/server exec wrangler d1 create <d1_name>
pnpm --filter @micropub-cms/server exec wrangler r2 bucket create <r2_name>
```

Record the D1 **`database_id`** UUID and Cloudflare **`account_id`** (from `wrangler whoami`).

### Step 3 — Determine Live Worker URL Before Creating the GitHub OAuth App

- **Using a custom domain** (typical for `production`): pick your Cloudflare-proxied hostname (e.g., `cms.example.com`), set `CUSTOM_DOMAIN=cms.example.com`, and use `https://cms.example.com` as `SERVER_BASE_URL`.
- **Using `*.workers.dev`** (typical for `staging`): if the Worker URL is not yet known, do one throwaway deploy to discover it:
  1. Render a temporary gitignored `apps/server/wrangler.deploy.jsonc` with the real resource values and placeholder URLs (the renderer rejects empty values):
     ```bash
     WORKER_NAME=<worker_name> D1_DATABASE_NAME=<d1_name> D1_DATABASE_ID=<database_id> R2_BUCKET_NAME=<r2_name> \
       SERVER_BASE_URL=https://placeholder.invalid MEDIA_BASE_URL=https://placeholder.invalid/media-files \
       GITHUB_CLIENT_ID=placeholder ALLOWED_GITHUB_USERS=<github_username> \
       pnpm wrangler:render
     ```
  2. Apply remote migrations and deploy once; Wrangler prints the exact `https://<worker_name>.<subdomain>.workers.dev` URL:
     ```bash
     pnpm --filter @micropub-cms/server exec wrangler d1 migrations apply DB --remote -c wrangler.deploy.jsonc
     pnpm --filter @micropub-cms/server exec wrangler deploy -c wrangler.deploy.jsonc
     ```
  3. Use that URL as `SERVER_BASE_URL` from here on and delete the temporary config. The placeholder deploy cannot serve logins; the first GitHub Actions deploy in Step 9 replaces it with the real values.

### Step 4 — Generate & Upload `SESSION_SECRET` (Zero Echo)

First check whether the Worker already has one. Replacing it signs out every admin session and breaks in-flight OAuth logins, so skip this step when `SESSION_SECRET` is listed (rotation is a separate, deliberate operation):

```bash
pnpm --filter @micropub-cms/server exec wrangler secret list --name <worker_name>
```

An error saying the Worker does not exist yet also means the secret is missing.

Only when it is missing, generate a 64-character random hex secret and pipe it straight into Cloudflare without printing it to stdout or chat:

```bash
openssl rand -hex 32 | pnpm --filter @micropub-cms/server exec wrangler secret put SESSION_SECRET --name <worker_name>
```

### Step 5 — Create & Lock Down the GitHub Environment (Before Storing Any Secrets)

Create or update the GitHub Environment (`staging` or `production`) so only `main` can deploy to it. Without this policy, any branch pushed with an edited workflow can target the Environment and read its `CLOUDFLARE_API_TOKEN`.

- **For `staging`:**
  ```bash
  gh api --method PUT "repos/{owner}/{repo}/environments/staging" \
    -F "deployment_branch_policy[protected_branches]=false" \
    -F "deployment_branch_policy[custom_branch_policies]=true"
  ```
- **For `production`** (enables `custom_branch_policies` and requires human reviewer approval via valid JSON piped to `--input -`, compatible with `fish`, `zsh`, and `bash`):
  ```bash
  gh api user --jq '.id' | node -e 'const fs=require("node:fs"); const id=Number(fs.readFileSync(0,"utf8").trim()); process.stdout.write(JSON.stringify({deployment_branch_policy:{protected_branches:false,custom_branch_policies:true},reviewers:[{type:"User",id}]}));' | gh api --method PUT "repos/{owner}/{repo}/environments/production" --input -
  ```

Next, **prune any existing non-`main` deployment branch policies** so a reused Environment cannot still permit `*` or feature branches (CWE-284):

1. List all current policies with their IDs:
   ```bash
   gh api "repos/{owner}/{repo}/environments/<env>/deployment-branch-policies" --jq '.branch_policies[] | {id, name, type}'
   ```
2. Delete every policy whose `name` is not `"main"` or whose `type` is not `"branch"`:
   ```bash
   gh api --method DELETE "repos/{owner}/{repo}/environments/<env>/deployment-branch-policies/<branch_policy_id>"
   ```
3. Add `main` **only if** the list did not already contain `{ name: "main", type: "branch" }`:
   ```bash
   gh api --method POST "repos/{owner}/{repo}/environments/<env>/deployment-branch-policies" \
     -f name=main -f type=branch
   ```
4. **Verify before storing any secret** that `custom_branch_policies` is `true`, the policy list is strictly `["main"]`, and (for `production`) `protection_rules` includes `required_reviewers`:
   ```bash
   gh api "repos/{owner}/{repo}/environments/<env>" --jq '{deployment_branch_policy, protection_rules}'
   gh api "repos/{owner}/{repo}/environments/<env>/deployment-branch-policies" --jq '[.branch_policies[] | {name, type}]'
   ```

### Step 6 — Enforce `main` Branch Protection Ruleset (Before Storing Any Secrets)

The Environment only accepts deployments from `main`, so anyone who can push straight to `main` can still run a workflow that reads its secrets. Verify, or ask the user to enable, a branch ruleset on `main` that requires pull requests and a passing `CI` (`check`) status check and blocks direct pushes and force pushes. Do not continue until it is active:

```bash
gh api repos/{owner}/{repo}/rulesets
```

Release PRs opened with the default `GITHUB_TOKEN` do not trigger `CI`, so the required `check` would never start on them. Ask the human to create a fine-grained personal access token (or GitHub App token) limited to this repository with **Contents: Read and write** and **Pull requests: Read and write**, and store it out-of-band as a repository secret:

```bash
gh secret set RELEASE_PLEASE_TOKEN
```

### Step 7 — Human-Only Credential Handoffs (Out of Band)

Now that `<env>` exists and both its protection rules and the `main` ruleset are verified, pause and print these exact instructions for the human to complete outside agent chat:

1. **Create a dedicated GitHub OAuth App** for `<env>` (GitHub → Settings → Developer settings → OAuth Apps → New OAuth App):
   - **Homepage URL:** `<SERVER_BASE_URL>`
   - **Authorization callback URL:** `<SERVER_BASE_URL>/auth/github/callback`
   - Share only the non-secret **Client ID** back to the agent (stored as the `OAUTH_CLIENT_ID` Environment Variable and rendered into the Worker as `GITHUB_CLIENT_ID`), and upload the **Client Secret** directly in a terminal:
     ```bash
     pnpm --filter @micropub-cms/server exec wrangler secret put GITHUB_CLIENT_SECRET --name <worker_name>
     ```
2. **Create a narrowly scoped Cloudflare API Token** for `<env>` (Cloudflare Dashboard → My Profile → API Tokens → Create Custom Token):
   - **For `*.workers.dev` deployments:** restrict to account-scoped **Workers Scripts: Edit**, **D1: Edit**, and **Workers R2 Storage: Edit**.
   - **These grants cover every Worker, D1 database, and R2 bucket in the account.** If `staging` and `production` share one Cloudflare account, the `staging` token can modify `production` resources. Put `production` in its own Cloudflare account when that isolation is required; otherwise tell the user they are accepting this risk before continuing.
   - **For custom domains or zone routes (`CUSTOM_DOMAIN` / `ROUTES_JSON`):** also add zone-scoped **Workers Routes: Edit** on the target zone (and zone-scoped **DNS: Edit** on that zone when using `custom_domain: true`). Retain the narrower 3-permission token whenever deploying only to `*.workers.dev`.
   - Store the token directly in the verified `<env>` GitHub Environment without pasting it into chat:
     ```bash
     gh secret set CLOUDFLARE_API_TOKEN --env <env>
     ```

### Step 8 — Configure GitHub Environment Variables, Non-Credential Secrets, and Opt-In Flag

Set the discrete **Environment Variables** (`gh variable set <NAME> --env <env> --body "<VALUE>"`):

| Variable               | Required | Purpose                                                                       |
| ---------------------- | -------- | ----------------------------------------------------------------------------- |
| `WORKER_NAME`          | Yes      | Cloudflare Worker name (lowercase alphanumeric + hyphens)                     |
| `D1_DATABASE_NAME`     | Yes      | Cloudflare D1 database name                                                   |
| `R2_BUCKET_NAME`       | Yes      | Cloudflare R2 bucket name                                                     |
| `SERVER_BASE_URL`      | Yes      | Public HTTPS origin of this Worker (no trailing slash)                        |
| `MEDIA_BASE_URL`       | Yes      | Public HTTPS media origin (`<SERVER_BASE_URL>/media-files` or custom R2 CDN)  |
| `OAUTH_CLIENT_ID`      | Yes      | Non-secret GitHub OAuth App Client ID for `<env>` (GitHub forbids `GITHUB_*`) |
| `ALLOWED_GITHUB_USERS` | Yes      | Comma-separated allowlisted GitHub usernames (fail-closed)                    |
| `CUSTOM_DOMAIN`        | Optional | Single custom domain hostname (mutually exclusive with `ROUTES_JSON`)         |
| `ROUTES_JSON`          | Optional | Custom Wrangler `routes` JSON array (mutually exclusive with `CUSTOM_DOMAIN`) |

Set the remaining **Environment Secrets** (`CLOUDFLARE_API_TOKEN` was set out-of-band by the human in Step 7):

| Secret                  | Required | Scope                                                 |
| ----------------------- | -------- | ----------------------------------------------------- |
| `D1_DATABASE_ID`        | Yes      | Environment (`staging` / `production`)                |
| `CLOUDFLARE_ACCOUNT_ID` | Yes      | Environment (`staging` / `production`)                |
| `CLOUDFLARE_API_TOKEN`  | Yes      | Separate scoped token per Environment (human-entered) |

Enable the deploy workflow at the **Repository** level (keeps public forks green by default):

```bash
gh variable set DEPLOY_ENABLED --body "true"
```

### Step 9 — Trigger Initial Deploy & Verify

Trigger a manual deployment via `workflow_dispatch` from `main` (or merge a PR to `main` for `staging`):

```bash
gh workflow run deploy.yml --ref main -f environment=<env> -f ref=main
```

Confirm the workflow completes green (approving the `production` reviewer gate when targeting `production`), or run the Phase 1 Bruno smoke suite directly:

```bash
pnpm smoke:check -- --url <SERVER_BASE_URL>
```

Finally, open `<SERVER_BASE_URL>/admin` in a browser, sign in with your allowlisted GitHub account, and configure your default Site in `/admin/sites`.

---

## Emergency Rollback & Recovery

- **Re-deploy a prior release tag via GitHub Actions:** Run **Actions → Deploy → Run workflow**, keep **Use workflow from** set to `main`, choose `staging` or `production`, and pass the previous release tag (for example `v0.1.0`) as `ref`. The workflow verifies the tag is an ancestor of `origin/main` before deploying, and `wrangler d1 migrations apply` no-ops on already-applied migrations. Redeploying old code does not undo schema changes: before rolling back, check the migrations added since that tag. If any of them dropped or renamed something the old release still uses (a contract migration), restore D1 with Time Travel first or roll forward with a fix instead.
- **Sub-minute Worker code rollback via CLI:**
  ```bash
  pnpm --filter @micropub-cms/server exec wrangler rollback --name <worker_name>
  ```
- **D1 point-in-time recovery (Cloudflare D1 Time Travel):** Worker rollbacks revert code only, not database rows or schema. To inspect bookmarks and restore D1 state:
  ```bash
  pnpm --filter @micropub-cms/server exec wrangler d1 time-travel info <d1_name>
  pnpm --filter @micropub-cms/server exec wrangler d1 time-travel restore <d1_name> --bookmark=<bookmark-id>
  ```
