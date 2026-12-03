-- Web push subscriptions (see push_subscriptions in schema): one row per
-- browser/device subscription, so due reminders can reach a person even
-- when the hub isn't open. endpoint is unique — re-subscribing the same
-- browser replaces its old row instead of piling up duplicates.
CREATE TABLE `push_subscriptions` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer NOT NULL,
  `endpoint` text NOT NULL,
  `p256dh` text NOT NULL,
  `auth` text NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_idx` ON `push_subscriptions` (`endpoint`);
--> statement-breakpoint
CREATE INDEX `push_subscriptions_account_idx` ON `push_subscriptions` (`account_id`);
--> statement-breakpoint
-- One row per push already sent for a due item, so the periodic checker
-- never pushes the same item twice. item_key is the stable due-item key
-- (reminder-<reminderId>-<occurrenceKey> for reminders, and
-- pastdue-<itemKey>-<YYYY-MM-DD> for past-due items, once per day).
CREATE TABLE `push_deliveries` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `household_id` integer NOT NULL,
  `item_key` text NOT NULL,
  `sent_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_deliveries_household_item_idx` ON `push_deliveries` (`household_id`, `item_key`);
