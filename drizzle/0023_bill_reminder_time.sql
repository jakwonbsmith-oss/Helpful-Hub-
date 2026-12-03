-- Bills can ring their reminder at a chosen time instead of the fixed
-- 09:00. reminder_time is "HH:MM"; NULL means the old default (09:00),
-- so existing bills keep ringing at 9 AM until edited.
ALTER TABLE `bills` ADD COLUMN `reminder_time` text;
