-- Google Calendar sync (see google_calendar_connections,
-- google_calendar_events, google_calendar_oauth_states in schema):
-- one connection per account holds that account's Google OAuth tokens
-- (access + refresh) for their own primary calendar; imported Google
-- events live in their own table so they are visible only to the
-- account that connected them, never to the rest of the household.
-- events.google_event_id links a hub event to its mirrored copy on
-- Google. OAuth states are short-lived CSRF tokens for the connect flow.
CREATE TABLE `google_calendar_connections` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer NOT NULL,
  `google_email` text NOT NULL,
  `access_token` text NOT NULL,
  `refresh_token` text NOT NULL,
  `token_expires_at` integer NOT NULL,
  `last_synced_at` integer,
  `last_error` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `google_calendar_connections_account_idx` ON `google_calendar_connections` (`account_id`);
--> statement-breakpoint
CREATE TABLE `google_calendar_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer NOT NULL,
  `google_event_id` text NOT NULL,
  `title` text NOT NULL,
  `date` text NOT NULL,
  `time` text,
  `all_day` integer NOT NULL DEFAULT 0,
  `end_date` text,
  `end_time` text,
  `notes` text NOT NULL DEFAULT '',
  `last_seen_at` integer NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `google_calendar_events_account_event_idx` ON `google_calendar_events` (`account_id`, `google_event_id`);
--> statement-breakpoint
CREATE INDEX `google_calendar_events_account_date_idx` ON `google_calendar_events` (`account_id`, `date`);
--> statement-breakpoint
CREATE TABLE `google_calendar_oauth_states` (
  `state` text PRIMARY KEY,
  `account_id` integer NOT NULL,
  `expires_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `events` ADD COLUMN `google_event_id` text;
