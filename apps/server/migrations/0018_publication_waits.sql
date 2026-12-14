-- An event source is configured only after the deployment integration has
-- established its site mapping. The default remains portable polling.
CREATE TABLE publication_sources (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  source TEXT NOT NULL UNIQUE
);

CREATE TABLE publication_waits (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('waiting','ready','failed','skipped')),
  attempt INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT,
  error TEXT,
  last_event_at TEXT
);
CREATE INDEX publication_pending ON publication_waits(source, started_at) WHERE status='waiting';

CREATE TABLE publication_events (
  source TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY(source, event_id)
);

-- Preserve existing Workflow IDs and the original timeout window.
INSERT INTO publication_waits(post_id,status,attempt,started_at,updated_at,error)
SELECT post_id, CASE status WHEN 'pending' THEN 'waiting' WHEN 'skipped' THEN 'skipped'
  WHEN 'failed' THEN 'failed' ELSE 'ready' END, attempt, updated_at, updated_at, error
FROM bluesky_deliveries;

-- Bridge the existing Bluesky delivery UI and manual retry while readiness moves out.
CREATE TRIGGER publication_to_bluesky AFTER UPDATE ON publication_waits
WHEN NEW.status='failed' OR (NEW.status='waiting' AND NEW.attempt<>OLD.attempt)
BEGIN
  UPDATE bluesky_deliveries SET status=CASE NEW.status WHEN 'failed' THEN 'failed' ELSE 'pending' END,
    updated_at=NEW.updated_at,error=NEW.error,attempt=NEW.attempt
    WHERE post_id=NEW.post_id AND status IN ('pending','failed');
END;
CREATE TRIGGER bluesky_failure_to_publication AFTER UPDATE OF status ON bluesky_deliveries
WHEN NEW.status='failed' AND OLD.status IN ('pending','sending')
BEGIN
  UPDATE publication_waits SET status='failed',updated_at=NEW.updated_at,error=NEW.error
    WHERE post_id=NEW.post_id AND status='ready';
END;

CREATE TABLE site_destinations (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  destination TEXT NOT NULL,
  PRIMARY KEY(site_id,destination)
);
INSERT INTO site_destinations SELECT site_id,'bluesky' FROM bluesky_accounts WHERE enabled=1;
CREATE TRIGGER bluesky_connect AFTER INSERT ON bluesky_accounts WHEN NEW.enabled=1
BEGIN
  INSERT INTO site_destinations VALUES(NEW.site_id,'bluesky');
END;
CREATE TRIGGER bluesky_toggle AFTER UPDATE OF enabled ON bluesky_accounts
BEGIN
  DELETE FROM site_destinations WHERE site_id=NEW.site_id AND destination='bluesky';
  INSERT INTO site_destinations SELECT NEW.site_id,'bluesky' WHERE NEW.enabled=1;
END;
CREATE TRIGGER bluesky_disconnect AFTER DELETE ON bluesky_accounts
BEGIN
  DELETE FROM site_destinations WHERE site_id=OLD.site_id AND destination='bluesky';
END;

CREATE VIEW first_publication AS
SELECT p.id AS post_id, CASE WHEN EXISTS(SELECT 1 FROM site_destinations d WHERE d.site_id=p.site_id)
  THEN 'waiting' ELSE 'skipped' END AS status, s.source, strftime('%Y-%m-%dT%H:%M:%fZ','now') AS stamp
FROM posts p LEFT JOIN publication_sources s ON p.site_id=s.site_id;

CREATE TRIGGER wait_on_insert AFTER INSERT ON posts
WHEN NEW.status='published' AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO publication_waits(post_id,status,source,started_at,updated_at)
    SELECT post_id,status,source,stamp,stamp FROM first_publication WHERE post_id=NEW.id;
END;
CREATE TRIGGER wait_on_first_publish AFTER UPDATE OF status ON posts
WHEN OLD.status='draft' AND NEW.status='published' AND NEW.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM publication_waits WHERE post_id=NEW.id)
BEGIN
  INSERT INTO publication_waits(post_id,status,source,started_at,updated_at)
    SELECT post_id,status,source,stamp,stamp FROM first_publication WHERE post_id=NEW.id;
END;
