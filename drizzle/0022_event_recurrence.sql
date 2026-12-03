-- Events can repeat: a rule stored once on its start date expands into
-- virtual occurrences on the client (see displayEventsOnDay). repeat_until
-- is a YYYY-MM-DD date key, or NULL for forever. Existing events keep
-- 'none' — nothing about them changes.
ALTER TABLE `events` ADD COLUMN `repeat_pattern` text NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE `events` ADD COLUMN `repeat_until` text;
