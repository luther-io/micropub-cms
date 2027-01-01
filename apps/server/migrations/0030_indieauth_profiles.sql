-- Assigned by the Worker on first use, including for accounts created before rollout.
ALTER TABLE users ADD COLUMN indieauth_profile_id TEXT;
CREATE UNIQUE INDEX users_indieauth_profile_id ON users (indieauth_profile_id);
