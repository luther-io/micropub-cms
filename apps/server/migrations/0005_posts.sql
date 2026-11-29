CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  slug TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  title TEXT,
  summary TEXT,
  content TEXT NOT NULL DEFAULT '',
  content_format TEXT NOT NULL DEFAULT 'markdown',
  photos_json TEXT NOT NULL DEFAULT '[]',
  bookmark_of TEXT,
  in_reply_to TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(site_id, type, slug),
  UNIQUE(site_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_posts_site_feed
  ON posts(site_id, deleted_at, status, published_at DESC, created_at DESC);
