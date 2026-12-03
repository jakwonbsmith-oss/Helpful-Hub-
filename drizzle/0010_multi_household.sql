-- Multi-household rebuild: every hub becomes a household.
-- Creating an account starts a NEW household; joining with an invite
-- code joins the INVITER's household. All rows that exist today belong
-- to the one original household (id 1) — Jakwon's hub — so nothing is
-- lost: his accounts stay its owners and his invite codes keep working
-- for it.
CREATE TABLE IF NOT EXISTS `households` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`account_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sessions_account_id` ON `sessions` (`account_id`);
--> statement-breakpoint
INSERT INTO `households` (`id`, `name`, `created_at`)
VALUES (1, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
--> statement-breakpoint
ALTER TABLE `family_members` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `events` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `meal_plans` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `chores` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `lists` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `list_items` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `expenses` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `bills` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `bill_payments` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `reminders` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `reminder_dismissals` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `vehicles` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `auto_tasks` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `household_id` integer;
--> statement-breakpoint
ALTER TABLE `invites` ADD COLUMN `household_id` integer;
--> statement-breakpoint
UPDATE `accounts` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `invites` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `family_members` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `events` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `meal_plans` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `chores` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `lists` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `expenses` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `bills` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `reminders` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `vehicles` SET `household_id` = 1;
--> statement-breakpoint
UPDATE `list_items` SET `household_id` = (SELECT `household_id` FROM `lists` WHERE `lists`.`id` = `list_items`.`list_id`);
--> statement-breakpoint
UPDATE `bill_payments` SET `household_id` = (SELECT `household_id` FROM `bills` WHERE `bills`.`id` = `bill_payments`.`bill_id`);
--> statement-breakpoint
UPDATE `reminder_dismissals` SET `household_id` = (SELECT `household_id` FROM `reminders` WHERE `reminders`.`id` = `reminder_dismissals`.`reminder_id`);
--> statement-breakpoint
UPDATE `auto_tasks` SET `household_id` = (SELECT `household_id` FROM `vehicles` WHERE `vehicles`.`id` = `auto_tasks`.`vehicle_id`);
--> statement-breakpoint
CREATE TABLE `settings_new` (
	`household_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY (`household_id`, `key`)
);
--> statement-breakpoint
INSERT INTO `settings_new` (`household_id`, `key`, `value`) SELECT 1, `key`, `value` FROM `settings`;
--> statement-breakpoint
DROP TABLE `settings`;
--> statement-breakpoint
ALTER TABLE `settings_new` RENAME TO `settings`;
--> statement-breakpoint
CREATE TABLE `category_caps_new` (
	`household_id` integer NOT NULL,
	`category` text NOT NULL,
	`cap_cents` integer NOT NULL,
	PRIMARY KEY (`household_id`, `category`)
);
--> statement-breakpoint
INSERT INTO `category_caps_new` (`household_id`, `category`, `cap_cents`) SELECT 1, `category`, `cap_cents` FROM `category_caps`;
--> statement-breakpoint
DROP TABLE `category_caps`;
--> statement-breakpoint
ALTER TABLE `category_caps_new` RENAME TO `category_caps`;
--> statement-breakpoint
DROP INDEX IF EXISTS `meal_plans_date_slot`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `meal_plans_household_date_slot` ON `meal_plans` (`household_id`, `date`, `slot`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `family_members_household_id` ON `family_members` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `events_household_id` ON `events` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `meal_plans_household_id` ON `meal_plans` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `chores_household_id` ON `chores` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `lists_household_id` ON `lists` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `list_items_household_id` ON `list_items` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `expenses_household_id` ON `expenses` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `bills_household_id` ON `bills` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `bill_payments_household_id` ON `bill_payments` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reminders_household_id` ON `reminders` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reminder_dismissals_household_id` ON `reminder_dismissals` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `vehicles_household_id` ON `vehicles` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `auto_tasks_household_id` ON `auto_tasks` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `accounts_household_id` ON `accounts` (`household_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invites_household_id` ON `invites` (`household_id`);
