CREATE TABLE bluesky_accounts (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  handle TEXT NOT NULL,
  did TEXT NOT NULL,
  encrypted_password TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE bluesky_deliveries (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('skipped','pending','sending','published','failed')),
  attempt INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  url TEXT,
  error TEXT
);

-- Remember earlier publications so a later draft → published transition cannot backfill them.
INSERT INTO bluesky_deliveries (post_id, status, updated_at)
SELECT id, 'skipped', updated_at FROM posts WHERE status = 'published';
