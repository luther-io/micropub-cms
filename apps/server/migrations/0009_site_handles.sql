-- A handle is the Site's sign-in address on the shared CMS host, so it must be
-- unique across the whole instance, not just per user. The per-user UNIQUE(user_id, slug)
-- constraint from 0002 remains but is implied by this stronger index.
CREATE UNIQUE INDEX IF NOT EXISTS sites_slug_unique ON sites (slug);
