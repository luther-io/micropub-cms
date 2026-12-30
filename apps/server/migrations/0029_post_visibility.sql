ALTER TABLE posts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'
  CHECK (visibility IN ('public','unlisted','private'));

-- Private posts never reach the website, so nothing waits for their permalink.
DROP TRIGGER wait_on_insert;
CREATE TRIGGER wait_on_insert AFTER INSERT ON posts
WHEN NEW.status='published' AND NEW.visibility<>'private' AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO publication_waits(post_id,status,source,started_at,updated_at)
    SELECT post_id,status,source,stamp,stamp FROM first_publication WHERE post_id=NEW.id;
END;
DROP TRIGGER wait_on_first_publish;
CREATE TRIGGER wait_on_first_publish AFTER UPDATE OF status, visibility ON posts
WHEN (OLD.status='draft' OR OLD.visibility='private')
  AND NEW.status='published' AND NEW.visibility<>'private' AND NEW.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM publication_waits WHERE post_id=NEW.id)
BEGIN
  INSERT INTO publication_waits(post_id,status,source,started_at,updated_at)
    SELECT post_id,status,source,stamp,stamp FROM first_publication WHERE post_id=NEW.id;
END;
