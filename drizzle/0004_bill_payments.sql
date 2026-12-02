CREATE TABLE `bill_payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`bill_id` integer NOT NULL,
	`month_key` text NOT NULL,
	`created_at` integer NOT NULL
);
