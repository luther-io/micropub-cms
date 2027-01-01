-- Issued tokens follow Site IDs. Only unfinished sign-ins depend on the handle.
DROP TRIGGER sites_revoke_on_rename;
CREATE TRIGGER sites_expire_sign_ins_on_rename
AFTER UPDATE OF slug ON sites
WHEN NEW.slug <> OLD.slug
BEGIN
  UPDATE sites SET auth_revision = OLD.auth_revision + 1 WHERE id = NEW.id;
  UPDATE auth_codes SET used_at = NEW.updated_at
    WHERE site_id = NEW.id AND used_at IS NULL;
END;
