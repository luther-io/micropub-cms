-- A legacy draft may have been public before. There is no publication history
-- to distinguish it from a never-published draft, so prefer not to backfill.
INSERT OR IGNORE INTO bluesky_deliveries(post_id, status, updated_at)
SELECT id, 'skipped', updated_at FROM posts;

ALTER TABLE bluesky_deliveries ADD COLUMN write_did TEXT;
CREATE INDEX bluesky_active_deliveries ON bluesky_deliveries(status, updated_at)
  WHERE status IN ('pending', 'sending');

-- Attempt zero is a durable intent, created in the publication transaction.
CREATE TRIGGER bluesky_first_insert AFTER INSERT ON posts
WHEN NEW.status = 'published' AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO bluesky_deliveries(post_id, status, attempt, updated_at)
  VALUES (NEW.id, CASE WHEN EXISTS (
    SELECT 1 FROM bluesky_accounts WHERE site_id = NEW.site_id AND enabled = 1
  ) THEN 'pending' ELSE 'skipped' END, 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

CREATE TRIGGER bluesky_first_publish AFTER UPDATE OF status ON posts
WHEN OLD.status = 'draft' AND NEW.status = 'published' AND NEW.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM bluesky_deliveries WHERE post_id = NEW.id)
BEGIN
  INSERT INTO bluesky_deliveries(post_id, status, attempt, updated_at)
  VALUES (NEW.id, CASE WHEN EXISTS (
    SELECT 1 FROM bluesky_accounts WHERE site_id = NEW.site_id AND enabled = 1
  ) THEN 'pending' ELSE 'skipped' END, 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
