ALTER TABLE sites ADD COLUMN location_lookup INTEGER NOT NULL DEFAULT 0 CHECK (location_lookup IN (0, 1));
ALTER TABLE media_assets ADD COLUMN location_json TEXT;

-- One Worker secret serves all Sites, uploads and admin backfills.
CREATE TABLE mapsco_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  requests INTEGER NOT NULL DEFAULT 0,
  next_ms INTEGER NOT NULL DEFAULT 0
);
INSERT INTO mapsco_usage (id) VALUES (1);

-- A stale Edit Site form must not silently re-enable location sharing.
CREATE TRIGGER sites_location_edit_revision
AFTER UPDATE OF location_lookup ON sites
WHEN NEW.location_lookup IS NOT OLD.location_lookup
BEGIN
  UPDATE sites SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;
