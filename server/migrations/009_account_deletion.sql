-- Deleting an account anonymizes the user row instead of removing it, because the group
-- records of other members (expenses, shares, payments) still point at it.
-- Safe to run twice: the ENUM and column changes are the same both times, and the runner skips
-- a missing constraint to drop and a constraint that already exists.
-- Appending an ENUM value is a metadata-only change.
ALTER TABLE users MODIFY COLUMN status ENUM('password_pending', 'active', 'username_pending', 'deleted') NOT NULL DEFAULT 'password_pending';
-- A deleted account keeps no email; NULLs never clash on the unique key.
ALTER TABLE users MODIFY COLUMN email VARCHAR(254) NULL;
-- A deleted account has no password either, so 002's rule gains the new status.
ALTER TABLE users DROP CONSTRAINT users_password_set;
ALTER TABLE users ADD CONSTRAINT users_password_set CHECK ((status IN ('password_pending', 'deleted')) = (password_hash IS NULL));
