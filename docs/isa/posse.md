# POSSE: shared publication readiness and Bluesky — ISA

## Ideal State

I connect my Bluesky account once in **Edit Site → Syndication** and turn on one switch for the whole Site. I keep publishing through Outpost as usual. Once readers can open a new Post on my website, the CMS shares it with a link back to that page.

My website tells the CMS when a production deployment succeeds. The CMS checks each waiting Post's public link once for that deployment, regardless of how many destinations I enable. A single build can publish several Posts. Sites without deployment notifications still work by checking their links periodically.

In **Post Details** I can tell whether the CMS is waiting for the website or a specific destination failed. I can open each successful social post or retry just the failure.

## Constraints

- One Bluesky account per Site. No per-Post or per-type controls, separate configuration screen, or changes to Outpost. Bluesky remains the only live destination in this phase; use a test destination to verify independence.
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

## Status

- posse/ISC-1 — untested
- posse/ISC-2 — untested
- posse/ISC-3 — untested
- posse/ISC-4 — untested
- posse/ISC-5 — untested
- posse/ISC-6 — untested
- posse/ISC-7 — untested
- posse/ISC-8 — untested
- posse/ISC-9 — untested
- posse/ISC-10 — untested
- posse/ISC-11 — untested
- posse/ISC-12 — untested
- posse/ISC-13 — untested
- posse/ISC-14 — untested
- posse/ISC-15 — untested
- posse/ISC-16 — untested
- posse/ISC-17 — untested
- posse/ISC-18 — untested
- posse/ISC-19 — untested
- posse/ISC-20 — untested
- posse/ISC-21 — untested
- posse/ISC-22 — untested
- posse/ISC-23 — untested
- posse/ISC-24 — untested
- posse/ISC-25 — untested
- posse/ISC-26 — untested
