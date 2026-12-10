CREATE TRIGGER sites_check_reserved_on_insert
BEFORE INSERT ON sites
WHEN EXISTS (SELECT 1 FROM reserved_handles WHERE handle = NEW.slug)
BEGIN
  SELECT RAISE(ABORT, 'site_handle_reserved');
END;

CREATE TRIGGER sites_check_reserved_on_rename
BEFORE UPDATE OF slug ON sites
WHEN NEW.slug <> OLD.slug
  AND EXISTS (SELECT 1 FROM reserved_handles WHERE handle = NEW.slug)
BEGIN
  SELECT RAISE(ABORT, 'site_handle_reserved');
END;

-- Keep older Workers' inserts valid, including during a deploy or rollback.
ALTER TABLE reserved_handles ADD COLUMN revision TEXT NOT NULL DEFAULT '';
UPDATE reserved_handles SET revision = lower(hex(randomblob(16)));

CREATE TRIGGER reserved_handles_set_revision
AFTER INSERT ON reserved_handles
BEGIN
  UPDATE reserved_handles SET revision = lower(hex(randomblob(16))) WHERE handle = NEW.handle;
END;
