-- Each sign-in can have a private label independent of its IndieAuth client ID.
ALTER TABLE auth_codes ADD COLUMN connection_name TEXT;
ALTER TABLE access_tokens ADD COLUMN connection_name TEXT;
