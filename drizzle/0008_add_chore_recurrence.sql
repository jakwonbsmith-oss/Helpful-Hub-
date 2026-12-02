ALTER TABLE `chores` ADD COLUMN `recurrence` text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE `chores` ADD COLUMN `recurrence_days` text;
--> statement-breakpoint
ALTER TABLE `chores` ADD COLUMN `recurrence_interval_days` integer;
