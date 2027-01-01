# Read later: guide for Micropub clients

Save bookmarks privately, read them later, then share, reply, keep or delete. The server rules are in the [visibility ISA](./isa/visibility.md).

## Before you start

- Call `GET /micropub?q=config`. Offer private posts only if `visibility` contains `private`:

  ```json
  { "visibility": ["public", "unlisted", "private"] }
  ```

  **An older server ignores `visibility` and publishes the post.** If the key is missing, don't save privately.

- The token needs the `create`, `update` and `delete` scopes. `create` or `update` also allows reading private posts.
- Send `Authorization: Bearer <token>` with every request, and `Content-Type: application/json` with every `POST`.

## Visibility

| Value      | Who can see the post                                                                          |
| ---------- | --------------------------------------------------------------------------------------------- |
| `public`   | Everyone. This is the default when a new post doesn't set `visibility`.                       |
| `unlisted` | Anyone with the link. The website must support this first; until then the link returns a 404. |
| `private`  | Only the owner, in the CMS and in apps with a suitable token                                  |

`visibility` is separate from `post-status`. A saved bookmark is `published` and `private`, not a draft.

## Requests

### Save a bookmark

`POST /micropub`

```json
{
  "type": ["h-entry"],
  "properties": {
    "name": ["Page title"],
    "bookmark-of": ["https://example.org/essay"],
    "visibility": ["private"]
  }
}
```

Returns `201`. The `Location` header is the post's URL. Keep it: every later request uses it. It doesn't open on the website while the post is private.

`name` is optional, but send it whenever the client has a title. Without it, the CMS looks the title up after saving, and many news sites refuse that request. The list can contain bookmarks without `name`; show the `bookmark-of` address for those.

#### Get the title when a URL is pasted

- Look the title up on the device as soon as the URL is pasted, and put it in an editable title field. On macOS and iOS, use `LPMetadataProvider` from LinkPresentation. Create a new one for each URL, because each works only once. A sandboxed Mac app needs the outgoing network connections permission.
- Never replace a title the owner typed. Ignore a result for a URL that has since been changed.
- Let the owner save before the lookup finishes. Leave out `name` if there is no title yet.
- Treat a title that is only the site's name, such as "X", as no title.

### List saved bookmarks

`GET /micropub?q=source&visibility=private&limit=20&offset=0`

```json
{
  "items": [
    {
      "type": ["h-entry"],
      "properties": {
        "url": ["https://example.com/bookmarks/page-title/"],
        "name": ["Page title"],
        "bookmark-of": ["https://example.org/essay"],
        "post-status": ["published"],
        "visibility": ["private"],
        "published": ["2026-12-30T10:00:00.000Z"]
      }
    }
  ],
  "paging": { "limit": 20, "offset": 0, "total": 1, "hasMore": false }
}
```

Other properties are left out of this example. The list can contain any type of private post, so show the ones with `bookmark-of`. The newest `published` date comes first. `limit` can be up to 100.

| Query                                        | Published posts returned |
| -------------------------------------------- | ------------------------ |
| No `visibility`                              | Public only              |
| `visibility=public`, `unlisted` or `private` | Only that visibility     |
| `visibility=all`                             | All                      |

Add `post-status=draft` for drafts only, or `post-status=all` for drafts as well. Without `visibility`, both return drafts of any visibility.

### Share it

`POST /micropub`

```json
{
  "action": "update",
  "url": "https://example.com/bookmarks/page-title/",
  "replace": {
    "content": ["Why this is worth reading."],
    "visibility": ["public"],
    "published": ["2026-12-31T09:30:00.000Z"]
  }
}
```

Returns `200` and starts a site build. Set `published` to the current time, or the post appears under the date it was saved. Leave out `content` to share without a note.

### Reply to it

A post's type and URL never change, so a bookmark can't become a reply. Create the reply first:

```json
{
  "type": ["h-entry"],
  "properties": {
    "in-reply-to": ["https://example.org/essay"],
    "content": ["My reply."]
  }
}
```

After it returns `201`, delete the bookmark.

### Delete it

```json
{ "action": "delete", "url": "https://example.com/bookmarks/page-title/" }
```

Returns `200`. The owner can restore it with `"action": "undelete"` or in the CMS.

## Errors

Errors are JSON with `error` and `error_description`. Show the description.

| Status | Meaning                                                               |
| ------ | --------------------------------------------------------------------- |
| `400`  | A value is invalid, such as an unknown `visibility`. Nothing changed. |
| `401`  | The token is missing or no longer valid.                              |
| `403`  | The token lacks a scope.                                              |
| `404`  | The post doesn't exist or was deleted.                                |
| `409`  | The post changed at the same time. Try again.                         |

## Limits

- Photos and videos keep public addresses, even in a private post.
- The CMS has no "read" or "unread" state. Leaving a bookmark private means keeping it.

## Client criteria

- **read-later/ISC-1** — Saving a page creates a private bookmark. If `q=config` doesn't list `private`, the client explains why and sends nothing.
- **read-later/ISC-2** — Read later lists every private bookmark across pages, and no drafts, public posts or other post types.
- **read-later/ISC-3** — Share publishes the bookmark with an optional note and the current time, then removes it from Read later.
- **read-later/ISC-4** — Reply creates a public reply to the original page, then deletes the bookmark. If creating the reply fails, the bookmark stays.
- **read-later/ISC-5** — Delete asks for confirmation, then removes the bookmark.
- **read-later/ISC-6** — A failed request keeps the bookmark and the typed text, and shows the server's description.
- **read-later/ISC-7** — A bookmark becomes public only after the owner chooses Share.
- **read-later/ISC-8** — Pasting a URL fills in the page's title, and saving sends it as `name`. A title the owner typed is never replaced.
- **read-later/ISC-9** — Saving never waits for the title. If the lookup is unfinished, fails or returns only the site's name, the client saves without `name`.
- **read-later/ISC-10** — If the URL changes during a lookup, the old page's title is never used.
