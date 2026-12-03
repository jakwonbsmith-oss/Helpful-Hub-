-- Hub News: the last things changed in the hub, and who changed them.
-- One row per change (added / edited / deleted / checked off) for events,
-- bills, chores, meals, lists, and auto services. Only the last ~50 rows
-- per household are kept (the app prunes older ones when it writes).
CREATE TABLE `hub_activity` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `household_id` integer NOT NULL,
  `account_id` integer,
  `actor_name` text NOT NULL,
  `verb` text NOT NULL,
  `item_type` text NOT NULL,
  `item_title` text NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `hub_activity_household_created_idx` ON `hub_activity` (`household_id`, `created_at`);
