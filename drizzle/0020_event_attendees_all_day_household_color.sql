-- Event color now comes from the attendees: one color per person, same
-- every time, plus one color for the whole household. Events get a real
-- attendee list (checkboxes in the form) and an all-day option, and the
-- household gets its own color.
--
-- The old events.color / events.memberId columns stay for one release
-- (nothing reads them anymore; the server keeps them filled with the
-- derived values so an older bundle or a rollback still sees the right
-- color). They are dropped in a follow-up migration.

-- Household color: the first palette color no member of that household
-- already uses, so whole-household events never look like one person's.
ALTER TABLE `households` ADD COLUMN `color` text NOT NULL DEFAULT '#38BDF8';
--> statement-breakpoint
UPDATE `households` SET `color` = (
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#F97316') THEN '#F97316'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#2DD4BF') THEN '#2DD4BF'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#A78BFA') THEN '#A78BFA'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#38BDF8') THEN '#38BDF8'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#FB7185') THEN '#FB7185'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#A3E635') THEN '#A3E635'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#FBBF24') THEN '#FBBF24'
    WHEN NOT EXISTS (SELECT 1 FROM `family_members` fm WHERE fm.`household_id` = `households`.`id` AND fm.`color` = '#F472B6') THEN '#F472B6'
    ELSE '#38BDF8'
  END
);
--> statement-breakpoint
CREATE TABLE `event_attendees` (
  `event_id` integer NOT NULL,
  `member_id` integer NOT NULL,
  PRIMARY KEY (`event_id`, `member_id`)
);
--> statement-breakpoint
INSERT INTO `event_attendees` (`event_id`, `member_id`)
SELECT `id`, `member_id` FROM `events` WHERE `member_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `events_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `household_id` integer NOT NULL,
  `title` text NOT NULL,
  `date` text NOT NULL,
  `time` text,
  `all_day` integer NOT NULL DEFAULT 0,
  `color` text NOT NULL,
  `member_id` integer,
  `notes` text NOT NULL DEFAULT '',
  `google_event_id` text,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `events_new` (`id`, `household_id`, `title`, `date`, `time`, `all_day`, `color`, `member_id`, `notes`, `google_event_id`, `created_at`)
SELECT `id`, `household_id`, `title`, `date`, `time`, 0, `color`, `member_id`, `notes`, `google_event_id`, `created_at` FROM `events`;
--> statement-breakpoint
DROP TABLE `events`;
--> statement-breakpoint
ALTER TABLE `events_new` RENAME TO `events`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `events_household_id` ON `events` (`household_id`);
