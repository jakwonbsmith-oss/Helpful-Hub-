-- 30-day inactivity logout: a session also ends after 30 days without
-- any use, even though its absolute expiry is 90 days from sign-in.
-- last_active is refreshed whenever the session is validated (any
-- authenticated action call). Existing sessions get last_active set to
-- their creation time — the last activity the server knows for sure.
ALTER TABLE `sessions` ADD COLUMN `last_active` integer;
--> statement-breakpoint
UPDATE `sessions` SET `last_active` = `created_at` WHERE `last_active` IS NULL;
