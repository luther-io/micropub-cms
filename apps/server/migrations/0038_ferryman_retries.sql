ALTER TABLE ferryman_results ADD COLUMN retry_id TEXT;
UPDATE ferryman_results SET retry_id=lower(hex(randomblob(16))) WHERE status='failed';
CREATE TRIGGER ferryman_failure_id AFTER UPDATE OF status ON ferryman_results
WHEN NEW.status='failed' AND OLD.status<>'failed'
BEGIN
  UPDATE ferryman_results SET retry_id=lower(hex(randomblob(16)))
    WHERE post_id=NEW.post_id AND network=NEW.network;
END;
