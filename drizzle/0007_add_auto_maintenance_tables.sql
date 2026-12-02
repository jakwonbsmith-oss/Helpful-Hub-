CREATE TABLE `vehicles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`year` integer,
	`make` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`mileage` integer,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `auto_tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`vehicle_id` integer NOT NULL,
	`title` text NOT NULL,
	`due_date` text NOT NULL,
	`due_mileage` integer,
	`cost_cents` integer,
	`notes` text DEFAULT '' NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`completed_date` text,
	`created_at` integer NOT NULL
);
