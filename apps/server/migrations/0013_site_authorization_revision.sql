ALTER TABLE sites ADD COLUMN auth_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE auth_codes ADD COLUMN site_auth_revision INTEGER;

-- Bind grants to a single tenure of a handle, even when a Site later reclaims it.
CREATE TRIGGER sites_revoke_on_rename
AFTER UPDATE OF slug ON sites
WHEN NEW.slug <> OLD.slug
BEGIN
  UPDATE sites SET auth_revision = OLD.auth_revision + 1 WHERE id = NEW.id;
  UPDATE access_tokens SET revoked_at = NEW.updated_at
    WHERE site_id = NEW.id AND revoked_at IS NULL;
  UPDATE auth_codes SET used_at = NEW.updated_at
    WHERE site_id = NEW.id AND used_at IS NULL;
END;
