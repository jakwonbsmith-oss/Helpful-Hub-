-- Promote the HelpfulHub support login to owner of household 1 (Jakwon's
-- hub), so Jakwon can change owner-only settings (tip jar link, contact
-- email) from either of his two logins. No other account is touched.
UPDATE `accounts` SET `role` = 'owner' WHERE `email` = 'helpfulhub.support@gmail.com' AND `household_id` = 1;
--> statement-breakpoint
