# Production release automation — ISA

## Ideal State

Merging to `main` runs CI and Release Please independently. A stable release or explicit production dispatch starts verification. A reviewer approves deployment of the verified commit before migrations, Worker deployment and smoke checks.

## Decisions

2026-12-14 — [PR #159](https://github.com/luther-io/micropub-cms/pull/159) supersedes the staging steps in the [original workflow](https://github.com/luther-io/micropub-cms/issues/46) and [environment verification](https://github.com/luther-io/micropub-cms/issues/48). Removing staging saves runner time. It does not remove the production approval gate or decommission existing resources.

## Ideal State Criteria

- **cicd/ISC-35** — With deployment enabled, pushes to `main` run CI and Release Please without staging verification, migrations, deployment or smoke checks. Release Please uses the release environment and GitHub App token without Cloudflare credentials. — eval: inspect [workflow tests](../../scripts/cicd.test.mjs) and the merge's Actions runs.
- **cicd/ISC-36** — A stable release triggers [production](../../.github/workflows/deploy-production.yml) for the verified SHA, with approval, migrations, deploy and smoke checks in order. Manual deployment remains available. — eval: check workflow assertions and observe a release after the split.

## Status

- cicd/ISC-35 — pass: [merge checks](https://github.com/luther-io/micropub-cms/commit/2d9163572f235c9d980a0c007bff41d3a4ae5058/checks) showed Tests, Package Scanner and Release Please with no staging run.
- cicd/ISC-36 — partial: workflow checks pass. [Last verified production run](https://github.com/luther-io/micropub-cms/actions/runs/49222380856) predates the split.
