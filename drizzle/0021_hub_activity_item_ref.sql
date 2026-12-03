-- Hub News entries now remember what they point at, so tapping an entry
-- can open the item: the item's id, plus its date for date-based items
-- (events, meals). Old rows keep NULLs and stay tappable-to-nothing;
-- nothing is backfilled or rewritten.
ALTER TABLE `hub_activity` ADD COLUMN `item_id` integer;
--> statement-breakpoint
ALTER TABLE `hub_activity` ADD COLUMN `item_date` text;
