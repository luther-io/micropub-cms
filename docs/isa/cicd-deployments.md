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

Complete — 2026-12-14 @ [b55e42c](https://github.com/luther-io/micropub-cms/commit/b55e42ccf0d7bf32cfc2e07ac6c284d0f2391b57) (v0.0.17). All three criteria pass.

- cicd/ISC-35 — pass: [CI](https://github.com/luther-io/micropub-cms/actions/runs/49258453424) and [Release Please](https://github.com/luther-io/micropub-cms/actions/runs/49258453470) ran independently on `main` without staging. The [release workflow](../../.github/workflows/release-please.yml) uses the GitHub App token and release environment.
- cicd/ISC-36 — pass: the [production run](https://github.com/luther-io/micropub-cms/actions/runs/49258522214) verified the release SHA before approval, migration, deployment and smoke checks. [Manual dispatch](../../.github/workflows/deploy-production.yml#L7) remains available.
- cicd/ISC-37 — pass: the [default branch ruleset](https://github.com/luther-io/micropub-cms/rules/28371367) requires `copilot_review` and resolved conversations, with review on new pushes. After the [first review](https://github.com/luther-io/micropub-cms/pull/170#pullrequestreview-6327862349), the [new head check](https://github.com/luther-io/micropub-cms/actions/runs/49256214842/job/151538427721) waited for the [second review](https://github.com/luther-io/micropub-cms/pull/170#pullrequestreview-6328001271), which confirmed both findings resolved.
