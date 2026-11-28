-- The shared demo account is gone: people try Hati with their own account.
-- Demo users only ever belonged to demo groups, so deleting those groups (members, expenses,
-- payments and activity cascade) leaves nothing else pointing at them.
DELETE FROM `groups` WHERE created_by IN (SELECT id FROM users WHERE is_demo = TRUE);

DELETE FROM users WHERE is_demo = TRUE;

ALTER TABLE users DROP COLUMN is_demo;
