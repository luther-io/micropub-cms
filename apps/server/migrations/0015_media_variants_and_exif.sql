ALTER TABLE media_assets ADD COLUMN original_r2_key TEXT;
ALTER TABLE media_assets ADD COLUMN original_content_type TEXT;
ALTER TABLE media_assets ADD COLUMN original_size_bytes INTEGER;
ALTER TABLE media_assets ADD COLUMN width INTEGER;
ALTER TABLE media_assets ADD COLUMN height INTEGER;
ALTER TABLE media_assets ADD COLUMN variants_json TEXT;
ALTER TABLE media_assets ADD COLUMN exif_json TEXT;
