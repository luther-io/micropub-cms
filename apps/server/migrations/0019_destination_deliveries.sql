CREATE TABLE destination_deliveries (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  destination TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','sending','published','failed')),
  attempt INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  error TEXT,
  url TEXT,
  write_did TEXT,
  PRIMARY KEY(post_id,destination)
);
CREATE INDEX destination_active ON destination_deliveries(status,updated_at)
  WHERE status IN ('pending','sending');

-- Older failures may predate readiness tracking. Require a fresh check before
-- resuming them and retain the original identity for remote reconciliation.
INSERT INTO destination_deliveries
SELECT b.post_id,'bluesky',CASE WHEN w.status='failed' THEN 'pending' ELSE b.status END,
  CASE WHEN w.status IN ('waiting','failed') THEN 1 ELSE max(1,b.attempt) END,
  b.updated_at,CASE WHEN w.status!='failed' THEN b.error END,b.url,b.write_did
FROM bluesky_deliveries b JOIN publication_waits w USING(post_id) WHERE b.status!='skipped';

-- Snapshot eligible destinations at first publication, never on a replay.
CREATE TRIGGER snapshot_destinations AFTER INSERT ON publication_waits
WHEN NEW.status='waiting'
BEGIN
  INSERT INTO destination_deliveries(post_id,destination,status,attempt,updated_at)
    SELECT NEW.post_id,d.destination,'pending',1,NEW.started_at
    FROM posts p JOIN site_destinations d ON d.site_id=p.site_id WHERE p.id=NEW.post_id;
END;

-- Retain outcomes from Workers finishing an old send during deployment.
CREATE TRIGGER legacy_send AFTER UPDATE ON bluesky_deliveries
WHEN NEW.status IN ('sending','published') OR (OLD.status='sending' AND NEW.status='failed')
BEGIN
  -- The previous Worker's failure trigger also fails the publication wait.
  -- Its owner will retry publication, so leave the destination queued.
  UPDATE destination_deliveries SET status=CASE WHEN NEW.status='failed' THEN 'pending' ELSE NEW.status END,
    attempt=CASE WHEN NEW.status='failed' THEN 1 ELSE NEW.attempt END,updated_at=NEW.updated_at,
    error=CASE WHEN NEW.status!='failed' THEN NEW.error END,url=NEW.url,write_did=NEW.write_did
    WHERE post_id=NEW.post_id AND destination='bluesky' AND status IN ('pending','sending');
END;
