-- Record who created each hub, so only the hub creator can delete it.
-- The creator is the hub's earliest-created owner account — that is the
-- account that started the hub (registerAccount / first Google sign-in).
-- Household 1 (Jakwon's hub) backfills to his account, the lowest owner id.
ALTER TABLE `households` ADD COLUMN `created_by_account_id` integer;
--> statement-breakpoint
UPDATE `households` SET `created_by_account_id` = (
  SELECT MIN(`id`) FROM `accounts`
  WHERE `accounts`.`household_id` = `households`.`id`
    AND `accounts`.`role` = 'owner'
);
--> statement-breakpoint
