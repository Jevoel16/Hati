-- A password is optional: an active account may have none and sign in with Google or GitHub only.
-- Accounts still in setup, and deleted ones, never have a password.
-- Safe to run twice: the runner skips a missing constraint to drop and one that already exists.
ALTER TABLE users DROP CONSTRAINT users_password_set;
ALTER TABLE users ADD CONSTRAINT users_password_set CHECK (password_hash IS NULL OR status NOT IN ('password_pending', 'deleted'));
