CREATE TABLE threads_accounts (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  username TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE threads_authorizations (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  state_hash TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
