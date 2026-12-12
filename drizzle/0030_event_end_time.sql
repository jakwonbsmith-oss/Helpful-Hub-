-- Optional event end time (HH:MM, same day). Null when unset or all day.
ALTER TABLE `events` ADD COLUMN `end_time` text;
