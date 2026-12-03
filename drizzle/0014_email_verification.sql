-- One row per emailed verification code (see email_verification_codes in
-- schema). Same shape as password_reset_codes: only the SHA-256 hash of
-- the 6-digit code is stored — the plain code is never saved. Codes expire
-- after 15 minutes, are single-use, and die after 5 wrong attempts.
CREATE TABLE `email_verification_codes` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `email` text NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` integer NOT NULL,
  `used` integer NOT NULL DEFAULT 0,
  `attempts` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `email_verification_codes_email_idx` ON `email_verification_codes` (`email`);
--> statement-breakpoint
-- One row per email that proved it owns the inbox recently (a verified
-- code within the last 30 minutes). Registration consumes the row.
CREATE TABLE `verified_emails` (
  `email` text PRIMARY KEY,
  `verified_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `email_verified` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Accounts created before verification existed are real, working
-- accounts — grandfather them in as verified.
UPDATE `accounts` SET `email_verified` = 1;
