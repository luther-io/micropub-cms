# POSSE: shared publication, Bluesky and Threads — ISA

## Ideal State

I connect my Bluesky account once in **Edit Site → Syndication** and turn on one switch for the whole Site. I keep publishing through Outpost as usual. Once readers can open a new Post on my website, the CMS shares it with a link back to that page.

My website tells the CMS when a production deployment succeeds. The CMS checks each waiting Post's public link once for that deployment, regardless of how many destinations I enable. A single build can publish several Posts. Sites without deployment notifications still work by checking their links periodically.

In **Posts** I can see which destinations shared each Post. In **Post Details** I can distinguish a website problem from a destination failure and retry just the failure. I can connect and verify Threads separately before enabling publishing.

## Constraints

- One account and one default-off switch per Site and destination. No per-Post or per-type controls, separate configuration screen, or changes to Outpost. Bluesky and Threads share publication readiness.
- Preserve the existing build hook. Use the Site's public permalink for both readiness checks and reader links.
- Publish once. No automatic social retries, historical backfill, edit or deletion sync, generated summaries, or multi-post threads.
- Keep credentials Site-scoped. Encrypt app passwords at rest and never log secrets. Keep D1 migrations additive.
- Publication readiness belongs to the Post. Delivery status, remote identity, URL and manual retries belong to each destination. Social adapters never start builds or poll permalinks.
- Match deployment events to a trusted Site configuration. Never derive the URL to fetch from an event. Keep the incoming webhook secret separate from the outgoing deploy hook URL and social credentials.

## Decisions

- 2026-12-13 — Start with Bluesky and app passwords to keep setup simple. Threads, Instagram, and X follow in that order, outside this MVP.
- 2026-12-13 — One switch covers all five Post types. Connecting an account alone does not enable publishing.
- 2026-12-13 — Poll the public permalink because triggering a build does not mean readers can open the Post. Failures go to Post Details for manual investigation.
- 2026-12-13 — Preserve the Bluesky implementation as the baseline. Before adding Threads, move readiness out of Bluesky so additional destinations cannot multiply checks or block each other.
- 2026-12-13 — Prefer production deployment events. Use [Pages deployment success](https://developers.cloudflare.com/notifications/notification-available/#pages) with a [shared webhook secret](https://developers.cloudflare.com/notifications/get-started/configure-webhooks/) or [Workers Builds success via a Queue](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/). Confirm the event fields against real deployments before relying on them. Keep polling for Sites without an event source only.
- 2026-12-13 — A deployment can omit a recently submitted Post. Verify each waiting permalink once per distinct successful deployment. If absent, wait for a later deployment within the original 15-minute window. Never switch an event-enabled Site to polling on a missed notification.
- 2026-12-13 — Preserve manual recovery and the existing conservative legacy-draft policy. No migration may cause historical or previously shared Posts to be sent.
- 2026-12-14 — [Deployment captures](../../apps/server/test/fixtures/posse/README.md) establish that a Workers build can succeed without deploying. Verify the active 100% version against the build UUID. For Pages require a Site-specific secret, matching account and project, production environment and successful deploy. Use creation time for both sources.
- 2026-12-26 — Renew Threads access automatically, once a day during its last 30 days. Warn in Edit Site when 14 days remain.
- 2026-12-26 — Wait 60 seconds for Meta to answer a Threads publish. At 10 seconds, all six live Story requests ended without a confirmed result.
- 2026-12-27 — Video posts use the same switches and send the video itself. See [Video posts](./video.md).

## Ideal State Criteria

- **posse/ISC-1** — Edit Site → Syndication shows the Bluesky handle, app password input, connection status, and exactly one enable switch. — eval: test: inspect the rendered Site form for a connected and disconnected Site.
- **posse/ISC-2** — Saving credentials without enabling syndication leaves it off. — eval: test: connect and reload the Site.
- **posse/ISC-3** — A saved app password is encrypted at rest and absent from rendered pages, API responses, and logs. — eval: test: use a sentinel password and inspect storage and outputs on success and failure.
- **posse/ISC-4** — Only first publication with at least one enabled destination creates a shared wait for publication. — eval: test: compare direct publication and first draft publication with draft saves, disabled Sites, edits, republishing and enabling a Site with historical Posts.
- **posse/ISC-5** — Sites without a configured event source check each pending permalink every 30 seconds for up to 15 minutes, independently of destination count. — eval: test: advance a fake clock with two Posts, two destinations and different readiness times; count requests per Post.
- **posse/ISC-6** — At 15 minutes an unresolved wait expires without sending. — eval: test: simulate a missing event, an unreachable link and a late Workflow wake-up; verify a visible timeout and no delivery.
- **posse/ISC-7** — When the permalink becomes reachable, only the Site's currently enabled Bluesky account receives the Post. — eval: test: compare enabled and disabled accounts at readiness across two Sites.
- **posse/ISC-8** — Each Post type uses the agreed Bluesky format below. — eval: test: compare one outgoing record per type with the table.
- **posse/ISC-9** — Every Bluesky post fits 300 graphemes and retains a clickable public permalink when text is shortened. — eval: test: inspect long Unicode examples for all five types.
- **posse/ISC-10** — Photos include up to four native images with their supplied alt text. — eval: test: inspect uploads and embeds for one and five images.
- **posse/ISC-11** — A successful syndication is never automatically repeated or modified. — eval: test: repeat a scheduler run, edit, unpublish, republish, and delete a syndicated Post.
- **posse/ISC-12** — A failed Bluesky submission stays failed until manually retried. — eval: test: simulate a rejected submission and advance the scheduler without user action.
- **posse/ISC-13** — Post Details distinguishes publication status from each destination's status, timestamps, link or failure reason. — eval: test: render a waiting Post, a timeout and mixed delivery results.
- **posse/ISC-14** — The Site owner can retry a failure from Post Details without resending successes. — eval: test: retry a publication timeout with a fresh permalink check, then retry one failed destination; reject unauthorized and stale submissions.
- **posse/ISC-15** — The content API returns confirmed destination URLs exactly once in `syndication`. — eval: test: check single and list source responses before and after mixed results and a successful retry.

| Post type | Bluesky content, followed by the public permalink |
| --------- | ------------------------------------------------- |
| Note      | Text                                              |
| Article   | Title and excerpt                                 |
| Photo     | Caption and native images                         |
| Bookmark  | Commentary and bookmarked URL                     |
| Reply     | Commentary and original conversation URL          |

### Publication and delivery

- **posse/ISC-16** — Publication and the shared wait are recorded atomically. — eval: test: roll back publication and verify no wait survives; interrupt scheduling after commit and verify manual recovery.
- **posse/ISC-17** — An event-enabled Site makes no periodic permalink requests. — eval: test: advance the clock to timeout without a notification and count zero requests.
- **posse/ISC-18** — A Pages callback requires the correct Site's `cf-webhook-auth` secret. — eval: test: reject missing, incorrect and cross-Site secrets before any readiness work; check responses and logs for a sentinel secret.
- **posse/ISC-19** — Only a successful production deployment of the configured Pages project releases a check. — eval: test: replay sanitized real success, preview, failure, test and unrelated project payloads.
- **posse/ISC-20** — Only a production `cf.workersBuilds.worker.build.succeeded` event for the configured Worker and account releases a check. — eval: test: replay sanitized Queue messages for a production deploy, preview, failed build and unrelated Worker.
- **posse/ISC-21** — One qualifying deployment checks each pending Post on that Site once. — eval: test: submit two Posts and a third on another Site; return 200 and 404, then confirm only the missing Post is checked on the next deployment.
- **posse/ISC-22** — Duplicate, concurrent, stale and late events cannot release duplicate work or extend a wait. — eval: test: replay one deployment concurrently, then deliver events predating publication and after expiry.
- **posse/ISC-23** — Each ready Post is dispatched once per enabled destination, with failures isolated. — eval: test: make one adapter fail while the other succeeds and verify both outcomes survive a replay.
- **posse/ISC-24** — A changed or retracted Post or a disabled or replaced account cannot receive a stale social write. — eval: test: change eligibility during verification and image upload, then inspect outbound writes.
- **posse/ISC-25** — Existing Bluesky delivery history survives migration without backfill. — eval: test: migrate legacy drafts, skipped, waiting, interrupted, failed and confirmed rows; check links, retry eligibility and absence of duplicate sends.
- **posse/ISC-26** — Manual retry reconciles an uncertain remote write before creating another record. — eval: test: lose the response after acceptance and confirm that only a matching remote record restores the URL without uploading or posting again.

### Production probes, Threads and admin visibility

- **posse/ISC-27** — Permalink probes and redirects send anonymous GET requests with `Micropub-CMS/1.0` and `text/html`. Worker configuration, cookies and credentials stay out of the requests. A final HTTP 403 is visible in the failure reason and prevents sharing. — eval: verify the exact URLs, headers and empty bodies after authenticated build lookups, including a redirect. Test a blocked final probe.
- **posse/ISC-28** — Threads authorization requires a CSRF-protected start and single-use state bound to the initiating session and Site. — eval: reject invalid CSRF, another session, expired state and replay after denial or success.
- **posse/ISC-29** — Connecting stores a Site-specific encrypted token. Verification checks the saved identity; failed reconnection preserves the prior account. Connection alone schedules no sharing. — eval: mock Meta, inspect storage, two Site editors, verification requests and scheduled jobs.
- **posse/ISC-30** — A real Threads tester can authorize, reload the expected username and expiry, and verify the saved account. — eval: complete the live HTTPS callback and verify again from Edit Site.
- **posse/ISC-31** — Posts shows independent delivery outcomes for each recorded destination. — eval: [admin-ui/ISC-14](./admin-ui.md#ideal-state-criteria).
- **posse/ISC-32** — A Site owner can opt into Threads publishing for all five types with one default-off switch. — eval: test shared readiness, current eligibility, mixed results, confirmed links and manual reconciliation after ambiguous writes; confirm a live share.
- **posse/ISC-33** — A Site owner may opt into Instagram Stories for new Threads Photo posts. — eval: verify explicit scope consent, one request per photo or carousel, exclusion of other post types and older posts, and distinct successful, failed and unconfirmed Story results. Opt out or reconnect, then re-enable Stories: queued photos must stay Threads-only. Retry a rejected publish without Stories and reconcile an uncertain publish without duplicating it. Confirm a live Story.
- **posse/ISC-34** — Threads access renews before it expires without changing sharing settings or queued posts. — eval: test the renewal window, a failed account beside a working one, a reconnect during renewal, log contents and the Edit Site warning; confirm a live renewal.

## Status

2026-12-14 — Automated evidence: [POSSE integration tests](../../apps/server/test/posse.test.ts) via `pnpm check`. Provider calls in these tests are mocked.

- posse/ISC-1–3 — pass for connection, default-off and encrypted storage; credential exposure checks cover the tested paths.
- posse/ISC-4–7 — pass for first publication, shared waits, expiry and eligibility.
- posse/ISC-8–11 — pass for all five formats, Unicode, native photos and repeat publication protection.
- posse/ISC-12–15 — pass for owner retry, Post Details and confirmed API links.
- posse/ISC-16 — interrupted scheduling passed; the owner [waived the forced rollback test](https://github.com/luther-io/micropub-cms/issues/162) on 2026-12-14.
- posse/ISC-17 — pass: local timeout and late-event tests. After the [production Queue deployment](https://github.com/luther-io/micropub-cms/actions/runs/49486384995) on 2026-12-15, the first live article’s Workflow went directly from `publication` to `notification deadline` with no periodic checks.
- posse/ISC-18–19 — pass locally: [Pages callback](https://github.com/luther-io/micropub-cms/issues/147) tests cover per-Site authentication, real success, preview, failure and test payloads, and stored permalink checks.
- posse/ISC-20 — pass: [Queue consumer](https://github.com/luther-io/micropub-cms/issues/146) tests replay [captured events](https://github.com/luther-io/micropub-cms/issues/143) including mismatched version, split traffic and build-only rejection. On 2026-12-15 the existing hook started a `main` build 362 ms after publication. The CMS claimed the matching build UUID once and marked the permalink ready 3.9 seconds after build success. The active version served 100% of traffic.
- posse/ISC-21–22 — pass locally: concurrent Pages replay, reordered Queue batches, partial readiness, stale events and expiry.
- posse/ISC-23–24 — pass for independent dispatch, replay and changes during readiness or upload. The first event-driven article reached [Bluesky](https://bsky.app/profile/did:plc:xbkcm5wxhquvqw6nabz4ruvh/post/3n4oxpuilokls) in 76 seconds and [Threads](https://www.threads.com/@vidluther/post/Dg9iQsrmwNW) in 115 seconds, each on its first attempt.
- posse/ISC-25 — [populated legacy migration test waived](https://github.com/luther-io/micropub-cms/issues/162) by the owner on 2026-12-14.
- posse/ISC-26 — pass for matching and mismatched remote records after a lost response.
- posse/ISC-27 — pass: [probe fix](https://github.com/luther-io/micropub-cms/pull/152) tested; an article reached Bluesky in production. Local [integration tests](../../apps/server/test/posse.test.ts) verify that the authenticated build lookup is followed by anonymous requests on both permalink hops.
- posse/ISC-28–29 — pass with mocked Meta responses in [Threads connection](https://github.com/luther-io/micropub-cms/pull/155).
- posse/ISC-30 — pass (2026-12-14 @ [b55e42c](https://github.com/luther-io/micropub-cms/commit/b55e42ccf0d7bf32cfc2e07ac6c284d0f2391b57)): the owner confirmed authorization, expected username and expiry after reload, and [successful saved-account verification](https://github.com/luther-io/micropub-cms/issues/160). Sharing remained off until explicitly enabled.
- posse/ISC-31 — pass: [Posts list](https://github.com/luther-io/micropub-cms/pull/157) tested with mixed delivery records.
- posse/ISC-32 — pass (2026-12-14 @ [b55e42c](https://github.com/luther-io/micropub-cms/commit/b55e42ccf0d7bf32cfc2e07ac6c284d0f2391b57)): a live article and [photo](https://github.com/luther-io/micropub-cms/issues/161#issuecomment-7694903645) reached both destinations. The photo received a confirmed Threads media ID and independent permalinks on the first attempt. [Regression tests](../../apps/server/test/posse.test.ts) cover all five types, JPEG conversion, permissions, mixed results and recovery after uncertain writes.
- posse/ISC-33 — partial: mocked integration tests cover opt-in, Story results, offline opt-out, queued photos across re-enablement and reconnect, Threads-only retries after rejection, and recovery after a lost response even if a later attempt is rejected. On 2026-12-26 a live photo reached Threads after the CMS stopped waiting, but the owner saw no Story. Live confirmation pending with the longer wait.
- posse/ISC-34 — partial: tested with mocked Meta responses. Live renewal pending.
