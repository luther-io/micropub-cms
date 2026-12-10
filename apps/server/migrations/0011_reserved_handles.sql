-- Reserved handles are managed by the Super Admin in Settings without a deployment.
CREATE TABLE IF NOT EXISTS reserved_handles (
  handle TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO reserved_handles (handle, created_at) VALUES
  ('admin', '2026-12-09T00:00:00.000Z'),
  ('api', '2026-12-09T00:00:00.000Z'),
  ('auth', '2026-12-09T00:00:00.000Z'),
  ('health', '2026-12-09T00:00:00.000Z'),
  ('login', '2026-12-09T00:00:00.000Z'),
  ('media', '2026-12-09T00:00:00.000Z'),
  ('media-files', '2026-12-09T00:00:00.000Z'),
  ('micropub', '2026-12-09T00:00:00.000Z'),
  ('openapi', '2026-12-09T00:00:00.000Z'),
  ('token', '2026-12-09T00:00:00.000Z'),
  ('www', '2026-12-09T00:00:00.000Z');
