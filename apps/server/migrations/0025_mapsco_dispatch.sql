-- Only the current request may dispatch or release the shared Maps.co slot.
ALTER TABLE mapsco_usage ADD COLUMN active_site_id TEXT;
ALTER TABLE mapsco_usage ADD COLUMN dispatch_until_ms INTEGER NOT NULL DEFAULT 0;
