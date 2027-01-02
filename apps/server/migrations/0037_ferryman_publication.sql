ALTER TABLE ferryman_accounts ADD COLUMN destinations TEXT;
-- Keys saved before primary-account checks must be refreshed before enabling live posts.
UPDATE ferryman_accounts SET dry_run=1 WHERE destinations IS NULL;

-- An unlisted post already has a website wait. Remember whether it has yet to go public.
CREATE TABLE ferryman_unlisted (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE
);
CREATE TABLE ferryman_publications (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  account_revision TEXT NOT NULL,
  site_revision INTEGER NOT NULL,
  dry_run INTEGER NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ferryman_results (
  post_id TEXT NOT NULL REFERENCES ferryman_publications(post_id) ON DELETE CASCADE,
  network TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK(status IN ('waiting','sending','preview','published','failed','uncertain','cancelled')),
  attempt INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  url TEXT,
  error TEXT,
  PRIMARY KEY(post_id,network)
);

CREATE VIEW ferryman_eligible AS
SELECT p.id AS post_id, a.revision AS account_revision, s.edit_revision AS site_revision, a.dry_run
FROM posts p JOIN sites s ON p.site_id=s.id JOIN ferryman_accounts a ON a.user_id=s.user_id
WHERE s.crossposting=1 AND p.status='published' AND p.visibility='public'
  AND p.deleted_at IS NULL AND p.type<>'note' AND json_array_length(a.networks)>0;

CREATE TRIGGER ferryman_first_publication AFTER INSERT ON publication_waits
BEGIN
  INSERT INTO ferryman_unlisted SELECT id FROM posts WHERE id=NEW.post_id AND visibility='unlisted';
  INSERT INTO ferryman_publications(post_id,account_revision,site_revision,dry_run)
    SELECT * FROM ferryman_eligible WHERE post_id=NEW.post_id;
END;

CREATE TRIGGER ferryman_first_listed AFTER UPDATE OF status,visibility ON posts
WHEN NEW.status='published' AND NEW.visibility='public' AND NEW.deleted_at IS NULL
  AND OLD.deleted_at IS NULL AND EXISTS(SELECT 1 FROM ferryman_unlisted WHERE post_id=NEW.id)
BEGIN
  DELETE FROM ferryman_unlisted WHERE post_id=NEW.id;
  INSERT INTO ferryman_publications(post_id,account_revision,site_revision,dry_run)
    SELECT * FROM ferryman_eligible WHERE post_id=NEW.id;
END;

CREATE TRIGGER ferryman_start AFTER INSERT ON ferryman_publications
BEGIN
  INSERT INTO ferryman_results(post_id,network,updated_at)
    SELECT NEW.post_id,n.value,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM posts p JOIN sites s ON p.site_id=s.id JOIN ferryman_accounts a ON a.user_id=s.user_id,
      json_each(a.networks) n WHERE p.id=NEW.post_id;
  UPDATE publication_waits SET status='waiting',started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source=(SELECT source FROM publication_sources WHERE site_id=(SELECT site_id FROM posts WHERE id=NEW.post_id))
    WHERE post_id=NEW.post_id AND status='skipped';
END;

-- A title fetched asynchronously for a Reply or Bookmark isn't part of the social post.
CREATE TRIGGER ferryman_withdraw AFTER UPDATE ON posts
WHEN OLD.status='published' AND OLD.visibility='public' AND (
  NEW.deleted_at IS NOT NULL OR NEW.status<>'published' OR NEW.visibility<>'public'
  OR NEW.content IS NOT OLD.content OR NEW.content_format IS NOT OLD.content_format
  OR NEW.canonical_url IS NOT OLD.canonical_url OR NEW.summary IS NOT OLD.summary
  OR (NEW.type='article' AND NEW.title IS NOT OLD.title)
  OR NEW.photos_json IS NOT OLD.photos_json OR NEW.videos_json IS NOT OLD.videos_json
  OR NEW.in_reply_to IS NOT OLD.in_reply_to OR NEW.bookmark_of IS NOT OLD.bookmark_of)
BEGIN
  UPDATE ferryman_publications SET cancelled=1 WHERE post_id=NEW.id;
END;

CREATE VIEW ferryman_active AS
SELECT f.post_id FROM ferryman_publications f JOIN ferryman_eligible e
  USING(post_id,account_revision,site_revision,dry_run)
JOIN publication_waits w ON w.post_id=f.post_id JOIN posts p ON p.id=f.post_id
LEFT JOIN publication_sources s ON s.site_id=p.site_id
WHERE f.cancelled=0 AND w.source IS s.source;
