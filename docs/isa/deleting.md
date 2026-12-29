# Deleting posts and media — ISA

Parent: [Micropub server](./micropub-server.md)

## Ideal State

I can delete a post or a file from the CMS and see what will change first. I can bring a deleted post back. Nothing I delete or edit, here or in an app, leaves a published post that breaks my site.

## Constraints

- An app can't show the CMS's warnings, so a change that would break a published post is refused, not adjusted.
- Deleting a file erases every size and the private original.
- No schema migration.

## Later

Deleting a post permanently, deleting files from an app, and deleting several items at once.

## Decisions

- 2026-12-29 — A photo or video post that loses its last file becomes a draft, so its caption, tags and date are kept.
- 2026-12-29 — Erase files at once instead of keeping a trash. A deleted file is usually being replaced.
- 2026-12-29 — Block deleting a file that appears in a post's text. Unlinking it would mean editing the text. Deleted posts don't block it, because they can't be edited.
- 2026-12-29 — A video can't be deleted while it is converting, because the conversion would store its files again.

## Ideal State Criteria

- **deleting/ISC-1** — An update that would leave a published photo, video, bookmark or reply without its photo, video or link returns 400 and names the property. The post doesn't change and no build starts. — eval: test
- **deleting/ISC-2** — Only the final post is checked, so a photo can be swapped in one request. Drafts can be incomplete but can't be published that way. — eval: test
- **deleting/ISC-3** — Post Details deletes a post after a confirmation, and restores it. A post whose required property is gone comes back as a draft. — eval: test
- **deleting/ISC-4** — **Posts** shows published posts. Drafts and deleted posts have their own pages at `posts/drafts/` and `posts/deleted/`. Paging stays in the same list, and a post's breadcrumb leads to the list it belongs to. — eval: test
- **deleting/ISC-5** — Deleting a file lists the affected posts first, then unlinks it from them and erases its files. The site builds once if a published post changed. — eval: test
- **deleting/ISC-6** — A file used in a live post's text can't be deleted, and the page links to those posts. — eval: test
- **deleting/ISC-7** — If a file can't be erased, the asset stays listed so it can be deleted again. Uploading the same file meanwhile stores a new copy. — eval: test
- **deleting/ISC-8** — Only the Site's owner can delete its posts and files. — eval: test

Run them with `pnpm test -t 'deleting/ISC'`. The video cases are under `video/ISC-11`.
