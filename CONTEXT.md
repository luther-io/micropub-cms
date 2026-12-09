# Micropub Headless CMS

A lightweight, self-hostable headless CMS speaking W3C Micropub and IndieAuth so authors can manage posts from native clients like OutPost and build websites with any static site generator.

## Language

### Content

**Post**:
A single authored unit of content stored as canonical raw Markdown with structured Micropub metadata and a lifecycle state (`draft`, `published`, or soft-deleted).
_Avoid_: Entry, item, document

**Article**:
A titled long-form **Post** intended to stand on its own as prose.
_Avoid_: Blog post, essay

**Photo**:
A **Post** centered on one or more uploaded **Media Assets**, optionally accompanied by a title or Markdown caption.
_Avoid_: Image post, gallery post

**Bookmark**:
A **Post** referencing an external URL (`bookmark-of`) with optional title and commentary.
_Avoid_: Link post, saved link

**Reply**:
A **Post** responding to an external URL (`in-reply-to`) such as an article, tweet, or post with commentary.
_Avoid_: Comment, response

**Note**:
A short untitled text **Post** (active on the server for W3C Micropub conformance; **Site Consumers** choose whether to render Notes).
_Avoid_: Micro-post, status, toot

**Media Asset**:
An uploaded web image scoped to a **Site**, stored immutably in object storage, and referenced by a public URL.
_Avoid_: Attachment, upload, file

**Canonical URL**:
The immutable public permalink minted from a **Site**'s URL, fixed post-type path (`/articles/`, `/notes/`, `/photos/`, `/bookmarks/`, `/replies/`), and slug — used for both web/SEO identity and Micropub edit/delete lookups.
_Avoid_: Permalink, post link

### Accounts & Sites

**User**:
A passwordless account stored in D1 (linked to an OAuth provider identity such as GitHub via `user_identities`, gated on sign-in by a required non-empty `ALLOWED_GITHUB_USERS` allowlist) that owns one or more **Sites** and manages **Access Tokens** via **Admin Sessions** in `/admin`.
_Avoid_: Owner, admin

**Site**:
A configured publishing destination owned by a **User**, holding its own `site_url`, optional media origin override, optional **Deploy Hook**, and isolated **Posts** and **Media Assets**.
_Avoid_: Blog, destination, tenant

### Access & Integration

**Micropub Client**:
An authoring app (such as OutPost) or script that creates, lists, edits, or deletes **Posts** and uploads **Media Assets** over Micropub.
_Avoid_: Client (unqualified)

**Site Consumer**:
A static site generator or loader (such as a standalone Astro plugin, Hugo, or Eleventy) that reads published **Posts** via Micropub `q=source` to build a website.
_Avoid_: Client (unqualified), frontend

**Access Token**:
Belongs to exactly one **Site**. A revocable, scoped Bearer credential — minted via IndieAuth or a **Site**'s Tokens page (`/admin/sites/{id}/tokens`) and stored hashed — that authorizes a **Micropub Client** or **Site Consumer**.
_Avoid_: API key, session, JWT

**Admin Session**:
A revocable, SHA-256-hashed browser authentication record stored in the D1 `sessions` table and carried via an `HttpOnly` cookie (supporting single-session logout and all-session revocation) for signing into `/admin` and `/auth` — separate from Micropub **Access Tokens**.
_Avoid_: Access Token, API key

**Deploy Hook**:
An optional per-**Site** outbound webhook URL stored in D1 and pinged via HTTP `POST` whenever publicly visible **Posts** on that **Site** change so the downstream website rebuilds automatically.
_Avoid_: Ping, build trigger

## Relationships

- A **User** owns one or more **Sites** (with one marked as default) and manages **Access Tokens** per **Site**
- Every **Post** and **Media Asset** belongs to exactly one **Site**
- A **Post** is exactly one of: **Article**, **Note**, **Photo**, **Bookmark**, or **Reply**
- A **Post** has exactly one **Canonical URL** and zero or more tags
- A **Photo** references one or more **Media Assets**; an **Article** may embed zero or more **Media Assets**
- A **Bookmark** references exactly one external target URL (`bookmark-of`); a **Reply** references exactly one external target URL (`in-reply-to`)
- A **Micropub Client** authenticates with an **Access Token** (targeting the **Site** its token belongs to; an `mp-destination` must match that **Site**) to create, query, update, or soft-delete **Posts** and upload **Media Assets**
- A **Site Consumer** authenticates with a read-scoped **Access Token** to read a **Site**'s **Posts** via Micropub `q=source`
- A public mutation to a **Post** triggers that **Site**'s **Deploy Hook** if configured (suppressed for drafts)

## Example dialogue

> **Dev:** "When the user edits an **Article**'s title in a **Micropub Client**, should its **Canonical URL** update to match the new title?"
> **Domain expert:** "No — once a **Post** is published, its slug and **Canonical URL** stay immutable so bookmarks and SEO links never break."
>
> **Dev:** "What happens if they save a draft **Article** or delete a **Photo**?"
> **Domain expert:** "Saving a draft does not trigger the **Deploy Hook** and stays hidden from **Site Consumers** by default. Deleting a **Photo** soft-deletes the **Post** so it can be undeleted later, while keeping its **Media Assets** intact in object storage."

## Flagged ambiguities

- "Client" was overloaded for both authoring apps (OutPost, scripts) and site generators (Astro, Hugo) — resolved: **Micropub Client** (authoring/mutations) vs. **Site Consumer** (read-only site building).
- "Link" vs. "Bookmark" — resolved: **Bookmark** is the canonical term, matching Micropub (`bookmark-of`) and OutPost's Bookmark composer, with opinionated per-type URL paths (`/articles/{slug}/`, `/notes/{slug}/`, `/photos/{slug}/`, `/bookmarks/{slug}/`, `/replies/{slug}/`) combined with each **Site**'s `site_url`.
- "Token" vs. user login session — resolved: **Access Token** is always a revocable, DB-hashed Micropub Bearer credential, distinct from an **Admin Session** (the D1-backed, revocable `HttpOnly` cookie session used to access `/admin` and the IndieAuth consent screen).
