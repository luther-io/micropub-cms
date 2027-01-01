-- Existing rows remain pinned by site_id. Multi-Site grants leave it NULL so
-- older Workers cannot route them to a single Site during a rolling deploy.
ALTER TABLE auth_codes ADD COLUMN site_grant TEXT CHECK (json_valid(site_grant) OR site_grant IS NULL);
ALTER TABLE auth_codes ADD COLUMN consent_id TEXT;
CREATE UNIQUE INDEX auth_codes_consent ON auth_codes(consent_id);
ALTER TABLE access_tokens ADD COLUMN site_grant TEXT DEFAULT NULL CHECK (
  site_grant IS NULL OR (site_id IS NULL AND client_id IS NOT NULL AND json_valid(site_grant))
);

-- A later Site must never reactivate a connection that lost its last Site.
CREATE TRIGGER revoke_empty_site_grants AFTER DELETE ON sites
BEGIN
  UPDATE access_tokens SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE user_id = OLD.user_id AND site_grant IS NOT NULL AND revoked_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM sites WHERE user_id = OLD.user_id AND (
        json_extract(site_grant, '$.mode') = 'all' OR
        id IN (SELECT json_extract(value, '$.id') FROM json_each(site_grant, '$.sites'))
      )
    );
END;
