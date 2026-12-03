-- One row per emailed password-reset code (see password_reset_codes in schema).
-- Only the SHA-256 hash of the 6-digit code is stored — the plain code is
-- never saved. Codes expire after 15 minutes, are single-use, and die after
-- 5 wrong attempts.
CREATE TABLE `password_reset_codes` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer NOT NULL,
  `email` text NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` integer NOT NULL,
  `used` integer NOT NULL DEFAULT 0,
  `attempts` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `password_reset_codes_email_idx` ON `password_reset_codes` (`email`);
