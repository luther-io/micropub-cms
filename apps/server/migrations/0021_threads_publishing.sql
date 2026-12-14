ALTER TABLE threads_accounts ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1));

CREATE TRIGGER threads_toggle AFTER UPDATE OF enabled ON threads_accounts
BEGIN
  DELETE FROM site_destinations WHERE site_id=NEW.site_id AND destination='threads';
  INSERT INTO site_destinations SELECT NEW.site_id,'threads' WHERE NEW.enabled=1;
END;
CREATE TRIGGER threads_disconnect AFTER DELETE ON threads_accounts
BEGIN
  DELETE FROM site_destinations WHERE site_id=OLD.site_id AND destination='threads';
END;

-- Bind pending deliveries to the original account, even across reconnects.
CREATE TABLE threads_writes (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  container_id TEXT,
  post_version TEXT,
  media_id TEXT
);
CREATE TRIGGER threads_snapshot AFTER INSERT ON destination_deliveries
WHEN NEW.destination='threads'
BEGIN
  INSERT INTO threads_writes(post_id,account_id)
  SELECT NEW.post_id,a.account_id FROM posts p JOIN threads_accounts a ON a.site_id=p.site_id
  WHERE p.id=NEW.post_id AND a.enabled=1;
END;
