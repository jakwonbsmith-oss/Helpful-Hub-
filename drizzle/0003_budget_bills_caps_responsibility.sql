ALTER TABLE `expenses` ADD COLUMN `member_id` integer;
--> statement-breakpoint
ALTER TABLE `expenses` ADD COLUMN `is_shared` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `category_caps` (
	`category` text PRIMARY KEY NOT NULL,
	`cap_cents` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `bills` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`category` text DEFAULT 'Bills' NOT NULL,
	`member_id` integer,
	`is_shared` integer DEFAULT 1 NOT NULL,
	`due_day` integer,
	`created_at` integer NOT NULL
);
