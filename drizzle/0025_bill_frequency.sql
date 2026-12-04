-- Bill frequency: how often a bill recurs — monthly (the old behavior),
-- weekly, every 2 weeks, or every N days (frequency_days). The anchor is
-- the bill's due date in its starting month; occurrences step forward from
-- there. Existing bills default to monthly and work exactly as before.
ALTER TABLE `bills` ADD COLUMN `frequency` text NOT NULL DEFAULT 'monthly';
--> statement-breakpoint
ALTER TABLE `bills` ADD COLUMN `frequency_days` integer;
--> statement-breakpoint
-- The occurrence (due date) a payment row is for. NULL on rows written
-- before this existed — those still count as paid for their monthKey.
ALTER TABLE `bill_payments` ADD COLUMN `due_key` text;
