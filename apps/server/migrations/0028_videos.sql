ALTER TABLE posts ADD COLUMN videos_json TEXT NOT NULL DEFAULT '[]';

-- Images leave video_status empty. A video's r2_key is its public MP4, which exists once it is ready.
ALTER TABLE media_assets ADD COLUMN video_status TEXT
  CHECK (video_status IN ('processing','ready','failed'));
ALTER TABLE media_assets ADD COLUMN video_error TEXT;
ALTER TABLE media_assets ADD COLUMN video_attempt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media_assets ADD COLUMN video_updated_at TEXT;
ALTER TABLE media_assets ADD COLUMN duration_seconds REAL;
CREATE INDEX media_videos ON media_assets(site_id, video_status) WHERE video_status IS NOT NULL;

-- The uploaded videos each post uses, matched by the storage key at the end of the URL.
CREATE VIEW post_videos AS
SELECT p.id AS post_id, a.id AS asset_id, a.video_status AS status
FROM posts p, json_each(p.videos_json) v
JOIN media_assets a ON a.site_id = p.site_id AND a.video_status IS NOT NULL
  AND substr(json_extract(v.value, '$.value'), -length(a.r2_key)) = a.r2_key;
