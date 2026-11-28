-- A payment the payer records waits for the receiver to confirm it; only confirmed ones count.
-- Safe to run twice: the runner skips columns and keys that already exist, and the ENUM change is the same both times.
-- Payments recorded before this were trusted as they were, so they start out confirmed.
ALTER TABLE settlements ADD COLUMN status ENUM('pending', 'confirmed', 'rejected') NOT NULL DEFAULT 'confirmed';

-- NULL for cash, which only the receiver can record.
ALTER TABLE settlements ADD COLUMN reference_no VARCHAR(32) NULL;

ALTER TABLE settlements ADD COLUMN reviewed_at DATETIME(3) NULL;

-- One transfer can't be claimed twice in the same group. NULLs (cash) never clash.
ALTER TABLE settlements ADD UNIQUE KEY settlements_group_reference_key (group_id, reference_no);

-- Appending ENUM values is a metadata-only change.
ALTER TABLE activity_log MODIFY COLUMN action ENUM(
  'group_created', 'group_renamed', 'member_joined', 'member_left', 'member_removed',
  'role_changed', 'expense_added', 'expense_edited', 'expense_deleted',
  'settlement_added', 'settlement_deleted', 'currency_changed',
  'settlement_confirmed', 'settlement_rejected'
) NOT NULL;
