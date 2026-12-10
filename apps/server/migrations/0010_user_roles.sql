-- Roles gate instance Settings. The first user created is the Super Admin; every
-- later user is a plain user. Additive column so the running Worker is unaffected.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';

UPDATE users
SET role = 'super_admin'
WHERE id = (SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1);
