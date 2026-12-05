-- Kid Safe View: a login can be flagged as a Kid and linked to one of
-- the household's family members, so the kid only ever sees their own
-- day and their own chores. New logins are adults by default.
ALTER TABLE `accounts` ADD COLUMN `is_kid` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `member_id` integer;
