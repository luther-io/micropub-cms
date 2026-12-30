# Post visibility — ISA

## Ideal State

I can save something for myself, such as a bookmark to read later, and decide afterwards whether to share it. A private post never reaches my website.

## Constraints

- Use the `visibility` property from [Micropub extensions](https://indieweb.org/Micropub-extensions): `public` (default), `unlisted` or `private`.
- A website that doesn't know about visibility must not list an unlisted post or receive a private one.
- Visibility covers the post. Its photos and videos keep their public addresses.

## Decisions

- 2026-12-30 — Visibility is separate from `post-status`, so finished private posts don't mix with drafts.
- 2026-12-30 — Lists contain only public posts unless the request asks for others with `visibility`, because existing site builds would list anything they receive. Requests for drafts still return drafts of any visibility.

## Ideal State Criteria

- **visibility/ISC-1** — A post can be created and updated with each visibility, and `q=source` returns it. Any other value returns 400 and changes nothing. — eval: test
- **visibility/ISC-2** — A read-only token can't read a private post by URL, in a list or through its tags. — eval: test
- **visibility/ISC-3** — Lists leave out unlisted and private posts by default. `visibility=unlisted`, `private` or `all` returns them. — eval: test
- **visibility/ISC-4** — Creating, editing or deleting a private post doesn't build the site. Making it public or unlisted does, and so does making a public post private. — eval: test
- **visibility/ISC-5** — The admin has a **Private** list at `posts/private/`, and marks unlisted posts in **Published**. — eval: test
- **visibility/ISC-6** — A client can save a private bookmark, share it with a note and a new date, reply to the page, or delete the bookmark, using the requests in the [client guide](../read-later-client.md). — eval: test

Run them with `pnpm test -t 'visibility/ISC'`.
