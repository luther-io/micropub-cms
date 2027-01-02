# Staging and production releases — ISA

## Ideal State

I can connect OutPost and Studio to a persistent staging address and try a change without touching my published Sites. Admin shows me when I’m on staging and which commit I’m testing. Staging updates when a merge to `main` passes CI.

Before I authorize a release, I can see which tickets passed testing and what changed since I tested. I approve the production deployment in GitHub.

**Why:** A local test run can’t show how a real writing app follows sign-in redirects or publishes to a remote Site. A stable test address lets me check those flows without risking live posts, media or credentials.

## Constraints

- Keep staging available between runs. Use environment configuration for the custom domain, server and media URLs, GitHub OAuth callback and smoke-test Site. Keep personal domains and secrets out of source and logs.
- Pass `WORKER_NAME` and `CMS_WORKFLOW_NAME` from the staging environment to the Wrangler config renderer. A Worker rename leaves the existing Cloudflare Workflow name unchanged.
- Isolate staging data, app credentials, session secrets and deployment permissions from production. Use synthetic content. Staging must never trigger production builds, sharing or notifications.
- Keep `DEPLOY_ENABLED`, protected environments and production’s ref and ancestry checks. Only CI deploys staging, from `main`. Keep deploy credentials out of pull request jobs.
- Serialize changes to the shared staging Worker and database through smoke testing. Use additive migrations.

## Decisions

2026-12-14 — [PR #159](https://github.com/luther-io/micropub-cms/pull/159) supersedes the staging steps in the [original workflow](https://github.com/luther-io/micropub-cms/issues/46) and [environment verification](https://github.com/luther-io/micropub-cms/issues/48). Removing staging saves runner time. It does not remove the production approval gate or decommission existing resources.

2026-12-15 — The owner made Copilot optional so release automation does not depend on paid review availability. Keep required tests and conversation resolution.

2026-12-31 — Restore staging as a separate deployment initiative for testing real clients. This supersedes the December 14 decision to skip staging on `main`. Keep CI and Release Please independent. Use the existing staging Worker and GitHub environment, with a recognizable custom domain.

2027-01-01 — Move tickets to **Human Review** after the merged change reaches staging. Record the tested commit and check for subsequent changes before release. Flag untested changes for the owner.

2027-01-01 — The owner merges the Release Please PR or explicitly authorizes an agent to merge it. Keep production verification, reviewer approval, migrations and smoke checks. The owner's deployment approval signs off the listed tickets. Mark them **Done** only after the deployment succeeds and link the release.

2027-01-02 — Verify the public footer during staging and production smoke checks. The build can be identified before sign-in.

## Ideal State Criteria

- **cicd/ISC-35** — CI and Release Please run independently on `main`. — eval: test: inspect [workflow tests](../../scripts/cicd.test.mjs) and the merge’s Actions runs. Release Please uses the release environment and GitHub App token without Cloudflare credentials.
- **cicd/ISC-36** — A reviewer must approve the verified commit before production changes. — eval: test: inspect the effective production environment rules and observe a run waiting for approval. Verify rejection prevents migrations and deployment. After approval, check the same SHA proceeds through migrations, deployment and production smoke checks in order.
- **cicd/ISC-37** — Require passing tests and resolved review conversations before merging. — eval: inspect effective rules on `main` and verify CI can pass without a Copilot review.
- **cicd/ISC-38** — Optional [PR-Agent](../../.github/workflows/pr-agent.yml) reviews use the owner's same-repository PRs, default-branch [guidance](../../AGENTS.md#code-reviews) and a dedicated API key in `pr-review`. — eval: check workflow isolation, request `/review` on a draft and verify automatic review when marked ready.

### Staging

- **cicd/ISC-39** — I can sign in at the same staging address between deployments. — eval: question set: does HTTPS work before and after a deploy? Does GitHub sign-in return to that host? Do discovery and media links stay on staging?
- **cicd/ISC-40** — I can tell which build I’m using before signing in. — eval: test: compare the home page footer with the deployed commit or release tag in CI. Check that `/login` and Admin show the same version and only staging displays the staging label.
- **cicd/ISC-41** — Staging activity stays separate from production. — eval: test: compare resource bindings without printing secrets. Create a synthetic post and upload on staging. Verify only staging data and storage change and no production integration fires.
- **cicd/ISC-42** — Each successful `main` merge updates staging automatically. — eval: test: follow a passing merge through staging migrations, deploy and `pnpm smoke:check`. Include a release merge. Failed or cancelled CI cannot deploy, and a late run cannot overwrite a newer merge.

## Status

- cicd/ISC-35 — pass: [CI](https://github.com/luther-io/micropub-cms/actions/runs/49258453424) and [Release Please](https://github.com/luther-io/micropub-cms/actions/runs/49258453470) ran independently on `main`. The [release workflow](../../.github/workflows/release-please.yml) uses the GitHub App token and release environment.
- cicd/ISC-36 — pending live verification (2026-12-31): restored the required reviewer in the [production environment](https://github.com/luther-io/micropub-cms/settings/environments). Self-review is allowed, administrator bypass is disabled and the `main` branch and `v*` tag rules are intact. The [earlier approved run](https://github.com/luther-io/micropub-cms/actions/runs/49258522214) predates this change. Verify waiting, rejection and approval on the next planned production runs.
- cicd/ISC-37 — pass: the [default branch ruleset](https://github.com/luther-io/micropub-cms/rules/28334056) requires `tests_before_deploy` and resolved conversations. [CI](../../.github/workflows/ci.yml) runs independently of Copilot.
- cicd/ISC-38 — the [manual run](https://github.com/luther-io/micropub-cms/actions/runs/49528644156) reviewed [PR #179](https://github.com/luther-io/micropub-cms/pull/179) as a draft. After enabling the [owner-only workflow policy](https://github.com/luther-io/micropub-cms/settings/actions/rules/33547), the [ready-for-review run](https://github.com/luther-io/micropub-cms/actions/runs/49531190024) updated the [same review](https://github.com/luther-io/micropub-cms/pull/179#issuecomment-7733204697). Both runs used Workers AI. Verify `/review` again after the Anthropic change reaches `main`.
- cicd/ISC-39 — pass (2026-12-31): HTTPS and GitHub sign-in worked before and after deploying [the tested main commit](https://github.com/luther-io/micropub-cms/commit/d30acec1e607076203bb0f7e7e338dca0d0b7026). Admin showed the deployed revision. Both Sites passed all seven smoke requests. Discovery and the uploaded display image used the staging hostname.
- cicd/ISC-40 — local checks passed (2027-01-02): [footer tests](../../apps/server/test/shared-utils-and-ui.test.tsx) cover two staging commits and production. [Smoke tests](../../scripts/smoke-check.test.mjs) reject stale and missing revisions. Live verification awaits deployment.
- cicd/ISC-41 — pass (2026-12-31): a synthetic draft and upload changed staging D1 and both staging buckets only. No deployment hooks or sharing destinations were configured. Production counts stayed unchanged. Revoked the temporary writer. Verified separate OAuth apps and secret bindings; the owner confirmed distinct session secrets and deployment tokens.
- cicd/ISC-42 — local checks passed (2026-12-31): [workflow tests](../../scripts/cicd.test.mjs) cover the CI filters, staging lock, stale reruns and step order. Wrangler dry run passed with staging variables and a placeholder D1 ID. After [Deploy Staging](../../.github/workflows/deploy-staging.yml) reaches `main`, verify an ordinary merge and a release merge through migrations, deployment and smoke checks.
