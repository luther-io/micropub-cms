# Bookmark titles — ISA

## Ideal State

I save a link from any Micropub app, and the bookmark gets the page's title without the app having to send it.

## Constraints

- Saving never waits for the page or fails because of it.
- A title I send or add always wins.
- Requests go only to public addresses, identify the CMS honestly and carry no credentials.

## Decisions

- 2026-12-30 — Look titles up on the server so every client benefits.
- 2026-12-30 — Fetch the title only. The website shows a post's summary as the author's own words.
- 2026-12-30 — Leave the title empty when a site refuses the request.

## Ideal State Criteria

- **bookmark-titles/ISC-1** — A bookmark saved without a title gets the page's title in the background. — eval: test
- **bookmark-titles/ISC-2** — A title from the owner is never replaced, even if it arrives during the lookup. — eval: test
- **bookmark-titles/ISC-3** — Adding a title builds the site only if the site shows the post. — eval: test
- **bookmark-titles/ISC-4** — A failed lookup leaves the bookmark saved without a title. Temporary failures are retried. — eval: test
- **bookmark-titles/ISC-5** — The lookup and its redirects can't reach private addresses, and send no credentials. — eval: test
- **bookmark-titles/ISC-6** — Titles are decoded, tidied and limited to 300 characters. The sharing title is used before the page title. — eval: test

Run them with `pnpm test -t 'bookmark-titles/ISC'`.
