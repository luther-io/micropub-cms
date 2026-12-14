# Production release automation — ISA

## Ideal State

Merging to `main` runs CI and Release Please independently. A stable release or explicit production dispatch starts verification. A reviewer approves deployment of the verified commit before migrations, Worker deployment and smoke checks.

## Decisions

2026-12-14 — [PR #159](https://github.com/luther-io/micropub-cms/pull/159) supersedes the staging steps in the [original workflow](https://github.com/luther-io/micropub-cms/issues/46) and [environment verification](https://github.com/luther-io/micropub-cms/issues/48). Removing staging saves runner time. It does not remove the production approval gate or decommission existing resources.

## Ideal State Criteria

- **cicd/ISC-35** — With deployment enabled, pushes to `main` run CI and Release Please without staging verification, migrations, deployment or smoke checks. Release Please uses the release environment and GitHub App token without Cloudflare credentials. — eval: inspect [workflow tests](../../scripts/cicd.test.mjs) and the merge's Actions runs.
- **cicd/ISC-36** — A stable release triggers [production](../../.github/workflows/deploy-production.yml) for the verified SHA, with approval, migrations, deploy and smoke checks in order. Manual deployment remains available. — eval: check workflow assertions and observe a release after the split.
- **cicd/ISC-37** — Before merging, require a submitted Copilot review for the current PR head and resolution of review conversations. — eval: verify a previous commit's review does not count, a new push requests a fresh review, and the required check passes after review. If automatic review is unavailable, request `@copilot` manually and rerun the check.

## Status

- cicd/ISC-35 — pass: [merge checks](https://github.com/luther-io/micropub-cms/commit/2d9163572f235c9d980a0c007bff41d3a4ae5058/checks) showed Tests, Package Scanner and Release Please with no staging run.
- cicd/ISC-36 — pass: [production run](https://github.com/luther-io/micropub-cms/actions/runs/49246698335) verified the release SHA before approval, migration, deployment and smoke checks.
- cicd/ISC-37 — [CI](../../.github/workflows/ci.yml) checks the head SHA. Require `copilot_review` and conversation resolution in the default branch ruleset.
