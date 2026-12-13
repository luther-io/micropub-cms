# POSSE: Bluesky — ISA

## Ideal State

I connect my Bluesky account once in **Edit Site → Syndication** and turn on one switch for the whole Site. I keep publishing through Outpost as usual. Once readers can open a new Post on my website, the CMS shares it on Bluesky with a link back to that page.

I can open **Post Details** to see what happened, visit the Bluesky post, or investigate a failure and retry it myself.

## Constraints

- One Bluesky account per Site. No per-Post or per-type controls, separate configuration screen, or changes to Outpost.
- Preserve the existing build hook. Use the Site's public permalink for both readiness checks and reader links.
- Publish once. No automatic social retries, historical backfill, edit or deletion sync, generated summaries, or multi-post threads.
- Keep credentials Site-scoped. Encrypt app passwords at rest and never log secrets. Keep D1 migrations additive.

## Decisions

- 2026-12-13 — Start with Bluesky and app passwords to keep setup simple. Threads, Instagram, and X follow in that order, outside this MVP.
- 2026-12-13 — One switch covers all five Post types. Connecting an account alone does not enable publishing.
- 2026-12-13 — Poll the public permalink because triggering a build does not mean readers can open the Post. Failures go to Post Details for manual investigation.

## Ideal State Criteria

- **posse/ISC-1** — Edit Site → Syndication shows the Bluesky handle, app password input, connection status, and exactly one enable switch. — eval: test: inspect the rendered Site form for a connected and disconnected Site.
- **posse/ISC-2** — Saving credentials without enabling syndication leaves it off. — eval: test: connect and reload the Site.
- **posse/ISC-3** — A saved app password is encrypted at rest and absent from rendered pages, API responses, and logs. — eval: test: use a sentinel password and inspect storage and outputs on success and failure.
- **posse/ISC-4** — Only a new publication on an enabled Site starts a permalink check. — eval: test: compare direct publication and draft publication with draft saves, a disabled Site, and enabling a Site with existing Posts.
- **posse/ISC-5** — The CMS checks each pending public permalink independently every 30 seconds for up to 15 minutes. — eval: test: advance a fake clock with two Posts becoming reachable at different times.
- **posse/ISC-6** — An unreachable permalink results in a visible timeout failure and no Bluesky post. — eval: test: keep the URL unavailable for 15 minutes.
- **posse/ISC-7** — When the permalink becomes reachable, only the Site's currently enabled Bluesky account receives the Post. — eval: test: compare enabled and disabled accounts at readiness across two Sites.
- **posse/ISC-8** — Each Post type uses the agreed Bluesky format below. — eval: test: compare one outgoing record per type with the table.
- **posse/ISC-9** — Every Bluesky post fits 300 graphemes and retains a clickable public permalink when text is shortened. — eval: test: inspect long Unicode examples for all five types.
- **posse/ISC-10** — Photos include up to four native images with their supplied alt text. — eval: test: inspect uploads and embeds for one and five images.
- **posse/ISC-11** — A successful syndication is never automatically repeated or modified. — eval: test: repeat a scheduler run, edit, unpublish, republish, and delete a syndicated Post.
- **posse/ISC-12** — A failed Bluesky submission stays failed until manually retried. — eval: test: simulate a rejected submission and advance the scheduler without user action.
- **posse/ISC-13** — Read-only Post Details shows syndication status, timestamps, and the Bluesky link or failure reason as applicable. — eval: test: render pending, successful, and failed Posts.
- **posse/ISC-14** — The Site owner can retry a failed syndication from Post Details. — eval: test: retry a failure successfully and verify retry is unavailable after success.
- **posse/ISC-15** — The content API returns the successful Bluesky URL in `syndication`. — eval: test: fetch the Post before and after success.

| Post type | Bluesky content, followed by the public permalink |
| --------- | ------------------------------------------------- |
| Note      | Text                                              |
| Article   | Title and excerpt                                 |
| Photo     | Caption and native images                         |
| Bookmark  | Commentary and bookmarked URL                     |
| Reply     | Commentary and original conversation URL          |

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
