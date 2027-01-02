ALTER TABLE sites ADD COLUMN crossposting INTEGER NOT NULL DEFAULT 0 CHECK (crossposting IN (0,1));

CREATE TRIGGER sites_crossposting_revision
AFTER UPDATE OF crossposting ON sites WHEN OLD.crossposting <> NEW.crossposting
BEGIN
  UPDATE sites SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;
