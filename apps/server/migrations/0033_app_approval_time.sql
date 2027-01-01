-- Consent can precede the token exchange. Older connections only have created_at.
ALTER TABLE access_tokens ADD COLUMN approved_at TEXT;
