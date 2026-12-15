# Production release automation — ISA

## Ideal State

Merging to `main` runs CI and Release Please independently. A stable release or explicit production dispatch starts verification. A reviewer approves deployment of the verified commit before migrations, Worker deployment and smoke checks.

## Decisions

2026-12-14 — [PR #159](https://github.com/luther-io/micropub-cms/pull/159) supersedes the staging steps in the [original workflow](https://github.com/luther-io/micropub-cms/issues/46) and [environment verification](https://github.com/luther-io/micropub-cms/issues/48). Removing staging saves runner time. It does not remove the production approval gate or decommission existing resources.

2026-12-15 — The owner made Copilot optional so release automation does not depend on paid review availability. Keep required tests and conversation resolution.

## Ideal State Criteria

- **cicd/ISC-35** — With deployment enabled, pushes to `main` run CI and Release Please without staging verification, migrations, deployment or smoke checks. Release Please uses the release environment and GitHub App token without Cloudflare credentials. — eval: inspect [workflow tests](../../scripts/cicd.test.mjs) and the merge's Actions runs.
- **cicd/ISC-36** — A stable release triggers [production](../../.github/workflows/deploy-production.yml) for the verified SHA, with approval, migrations, deploy and smoke checks in order. Manual deployment remains available. — eval: check workflow assertions and observe a release after the split.
- **cicd/ISC-37** — Require passing tests and resolved review conversations before merging. — eval: inspect effective rules on `main` and verify CI can pass without a Copilot review.
- **cicd/ISC-38** — Optional [PR-Agent](../../.github/workflows/pr-agent.yml) reviews use the owner's same-repository PRs, default-branch [guidance](../../AGENTS.md#code-reviews) and a dedicated API key in `pr-review`. — eval: check workflow isolation, request `/review` on a draft and verify automatic review when marked ready.

## Status

2026-12-15 — Release automation and both review triggers verified. Live Anthropic review pending.

- cicd/ISC-35 — pass: [CI](https://github.com/luther-io/micropub-cms/actions/runs/49258453424) and [Release Please](https://github.com/luther-io/micropub-cms/actions/runs/49258453470) ran independently on `main` without staging. The [release workflow](../../.github/workflows/release-please.yml) uses the GitHub App token and release environment.
- cicd/ISC-36 — pass: the [production run](https://github.com/luther-io/micropub-cms/actions/runs/49258522214) verified the release SHA before approval, migration, deployment and smoke checks. [Manual dispatch](../../.github/workflows/deploy-production.yml#L7) remains available.
- cicd/ISC-37 — pass: the [default branch ruleset](https://github.com/luther-io/micropub-cms/rules/28334056) requires `tests_before_deploy` and resolved conversations. [CI](../../.github/workflows/ci.yml) runs independently of Copilot.
- cicd/ISC-38 — the [manual run](https://github.com/luther-io/micropub-cms/actions/runs/49528644156) reviewed [PR #179](https://github.com/luther-io/micropub-cms/pull/179) as a draft. After enabling the [owner-only workflow policy](https://github.com/luther-io/micropub-cms/settings/actions/rules/33547), the [ready-for-review run](https://github.com/luther-io/micropub-cms/actions/runs/49531190024) updated the [same review](https://github.com/luther-io/micropub-cms/pull/179#issuecomment-7733204697). Both runs used Workers AI. Verify `/review` again after the Anthropic change reaches `main`.
