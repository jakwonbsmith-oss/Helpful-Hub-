-- Per-member payments toward one occurrence of a shared bill: one row
-- when a member pays their share of that occurrence. The calendar
-- amount for the occurrence is the bill minus the shares paid so far,
-- so paying one share drops the amount shown to what is still owed.
-- Marking the whole occurrence unpaid clears these rows too, so the
-- amount goes back to the full bill.
CREATE TABLE `bill_share_payments` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `household_id` integer NOT NULL,
  `bill_id` integer NOT NULL,
  `month_key` text NOT NULL,
  `due_key` text,
  `member_id` integer NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `bill_share_payments_bill_id_idx` ON `bill_share_payments` (`bill_id`);
