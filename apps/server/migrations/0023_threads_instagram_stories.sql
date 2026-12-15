ALTER TABLE threads_accounts ADD COLUMN instagram_stories INTEGER NOT NULL DEFAULT 0
  CHECK (instagram_stories IN (0,1));
ALTER TABLE threads_writes ADD COLUMN story_eligible INTEGER NOT NULL DEFAULT 0
  CHECK (story_eligible IN (0,1));
ALTER TABLE threads_writes ADD COLUMN story_status TEXT
  CHECK (story_status IN ('pending','shared','failed','unconfirmed'));

-- Opting in later must not cross-share older posts on a delayed send or retry.
CREATE TRIGGER snapshot_instagram_story AFTER INSERT ON threads_writes
WHEN EXISTS (
  SELECT 1 FROM posts p JOIN threads_accounts a ON a.site_id=p.site_id
  WHERE p.id=NEW.post_id AND p.type='photo' AND a.account_id=NEW.account_id
    AND a.enabled=1 AND a.instagram_stories=1
)
BEGIN
  UPDATE threads_writes SET story_eligible=1,story_status='pending' WHERE post_id=NEW.post_id;
END;

-- Opt-out and reconnect revoke queued shares. Keep the original container's
-- Story status so a lost publish response can still be reconciled.
CREATE TRIGGER revoke_instagram_stories AFTER UPDATE OF instagram_stories ON threads_accounts
WHEN OLD.instagram_stories=1 AND NEW.instagram_stories=0
BEGIN
  UPDATE threads_writes SET story_eligible=0
  WHERE account_id=OLD.account_id AND story_eligible=1 AND media_id IS NULL
    AND post_id IN (SELECT id FROM posts WHERE site_id=OLD.site_id);
END;
