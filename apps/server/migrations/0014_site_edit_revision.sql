ALTER TABLE sites ADD COLUMN edit_revision INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER sites_increment_edit_revision
AFTER UPDATE OF slug, name, site_url, media_base_url, deploy_webhook_url, is_default ON sites
WHEN NEW.slug IS NOT OLD.slug
  OR NEW.name IS NOT OLD.name
  OR NEW.site_url IS NOT OLD.site_url
  OR NEW.media_base_url IS NOT OLD.media_base_url
  OR NEW.deploy_webhook_url IS NOT OLD.deploy_webhook_url
  OR NEW.is_default IS NOT OLD.is_default
BEGIN
  UPDATE sites SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;
