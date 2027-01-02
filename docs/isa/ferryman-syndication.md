# Crossposting with Ferryman — ISA

## Ideal State

I publish from Studio or OutPost the way I do today. I connect Ferryman once and turn on crossposting for the Sites I want to share. Once I can read my post on my website, the CMS asks Ferryman to share it. I can see where it went and retry a failed network from Admin or Studio.

**Why:** I want to share my posts on the networks I use without maintaining each social integration. I'd rather spend that time on the CMS and Studio.

## Constraints

- Keep the [Site access rules](./cms-wide-indieauth.md#choosing-access), [post visibility](./visibility.md) and [security guidelines](../../SECURITY.md). Use additive migrations. Keep keys, originals and raw provider errors private.
- Use separate staging and production credentials. Leave Dry run on throughout [staging verification](./cicd-deployments.md#staging). Use synthetic content and simulated delivery results for live-send tests.
- Never backfill or automatically retry social requests. Editing, deleting or restoring a post does not change existing social posts.
- Leave app.posse.to and the Astro loader alone. The CMS can ship before Studio. Close the epic after both products are accepted and the integrated checks pass.

## Decisions

- 2027-01-02 — Use [Ferryman's API](https://ferryman.io/developers) directly after verifying publication. This supersedes the feed-only approach in [POSSE](./posse.md) and the removal of delivery results in [Admin](./admin-ui.md). Keep the existing build hook and publication checks.
- 2027-01-02 — One encrypted key and one Dry run setting per CMS account. Dry run starts on and only the owner can change it in Admin. Each Site starts with crossposting off. Use all connected publishing networks. Defer account and network selection. No per-post controls.
- 2027-01-02 — Skip Notes by default because I use them to work through ideas. Link Replies and Bookmarks directly to the original page. Let Ferryman handle length limits. Support video publishing outside this trial's checks.
- 2027-01-02 — Keep successful links in Micropub and add status and retry operations for Studio using existing permissions.
- 2027-01-02 — Include the existing probe and deployment security checks in ISC-7 and ISC-8 so content matching retains those protections.

## Open questions

- **ferryman/Q-1** — Does the direct REST request inherit long-post threading? Record what a long preview reveals; leave actual delivery unverified if the preview is silent.
- **ferryman/Q-2** — Does Ferryman expose image alt text through its [REST API](https://ferryman.io/api/v1/openapi.json)? Check the documented fields and preview. Preserve the website's alt text.

## Ideal State Criteria

### Connection

- **ferryman/ISC-1** — I can verify my key and see available networks. — eval: test: simulate valid, revoked and refreshed connections and compare the displayed list.
- **ferryman/ISC-2** — Only my account can use my saved key. — eval: test: inspect encrypted storage and check another owner's access, responses, failures and logs for disclosure.
- **ferryman/ISC-3** — Only my explicit choice in Admin can turn off Dry run. — eval: test: check missing settings, saving a key, publishing from an app, enabling a Site and reloading my choice.

### Sites

- **ferryman/ISC-4** — Each Site requires its own opt-in. — eval: test: enable one of two Sites, add a third and confirm only the enabled Site can request a preview.
- **ferryman/ISC-5** — Enabling or disabling sharing leaves website publishing and existing posts alone. — eval: test: toggle the switch around a new publication and inspect build and sharing requests.

### Publication

- **ferryman/ISC-6** — Only the first public publication of an eligible post can start sharing. — eval: test: cover draft publication, private, unlisted, deleted and restored posts, edits and replayed events.
- **ferryman/ISC-7** — The Site's public permalink must show the intended content. — eval: test: reject a 404, a generic success page and a previous revision with the same title; accept the matching page. Validate the initial URL and every redirect, rejecting loopback and private destinations. Check each request is anonymous and carries no credentials, cookies or Worker secrets.
- **ferryman/ISC-8** — Sites with notifications check after a verified deployment. Others poll. — eval: test: require the configured source and active production deployment to match. Reject preview builds and stale events. Exercise polling and manually recheck a 15-minute timeout.
- **ferryman/ISC-9** — Pending work respects withdrawals and changes. — eval: test: change content, visibility, key or Site settings while waiting and check that stale work cannot send.
- **ferryman/ISC-10** — Preview requests can never turn into live posts. — eval: test: toggle Dry run in both directions during a wait and before a retry; inspect outbound requests.
- **ferryman/ISC-11** — Articles share the title, summary and permalink. — eval: test: inspect the full text without added hashtags, shortening or client-side threading.
- **ferryman/ISC-12** — Photos share the caption, permalink and first four public WebP images in order. — eval: test: inspect requests with one and five images.
- **ferryman/ISC-13** — Replies and Bookmarks share my commentary and the original URL only. — eval: test: verify the CMS checks my page first and sends only the intended link.
- **ferryman/ISC-14** — Notes are skipped by default. — eval: test: publish a Note and check no preview or live request is made.
- **ferryman/ISC-15** — Each available network receives one request for an eligible publication. — eval: test: simulate four connected networks and replay the deployment with Dry run off against a stub.

### Admin

- **ferryman/ISC-16** — I can distinguish a website wait, preview and actual delivery. — eval: test: inspect Posts and Post Details for each state, including three successes out of four.
- **ferryman/ISC-17** — I can manually retry only a confirmed failure. — eval: test: retry one failure twice, check other networks remain untouched, and disallow uncertain, stale and withdrawn attempts.

### Client API

- **ferryman/ISC-18** — Apps with read permission can see results only for accessible posts. — eval: test: compare the documented status response with Admin and check restricted posts and another Site.
- **ferryman/ISC-19** — Apps with update permission can retry the original failure only. — eval: test: reject read-only, cross-Site, changed-target and changed-content requests; apply Admin's retry rules.
- **ferryman/ISC-20** — Micropub returns each successful link once. — eval: test: combine existing and new links and exclude previews and failures from `properties.syndication`.

### Studio

- **ferryman/ISC-21** — Studio shows the selected Site's results and preserves links on older servers. — eval: test: switch Sites and simulate a server without status support.
- **ferryman/ISC-22** — Studio offers retry only when allowed. — eval: test: simulate read-only access, a failed delivery, success and an uncertain outcome.

### End to end

- **ferryman/ISC-23** — A staging publication produces a preview after the article appears. — eval: question set: does the request target every connected network, including X, Threads, Mastodon and Bluesky for this trial? Does Admin identify the preview? Do social accounts stay untouched through the staging publishing test?
- **ferryman/ISC-24** — Studio and Admin agree on the same preview. — eval: question set: does the same post show matching results on iPhone, Mac and Admin? Record tested builds on the epic.

## Status

- ferryman/ISC-1 — untested
- ferryman/ISC-2 — untested
- ferryman/ISC-3 — untested
- ferryman/ISC-4 — untested
- ferryman/ISC-5 — untested
- ferryman/ISC-6 — untested
- ferryman/ISC-7 — untested
- ferryman/ISC-8 — untested
- ferryman/ISC-9 — untested
- ferryman/ISC-10 — untested
- ferryman/ISC-11 — untested
- ferryman/ISC-12 — untested
- ferryman/ISC-13 — untested
- ferryman/ISC-14 — untested
- ferryman/ISC-15 — untested
- ferryman/ISC-16 — untested
- ferryman/ISC-17 — untested
- ferryman/ISC-18 — untested
- ferryman/ISC-19 — untested
- ferryman/ISC-20 — untested
- ferryman/ISC-21 — untested
- ferryman/ISC-22 — untested
- ferryman/ISC-23 — untested
- ferryman/ISC-24 — untested
