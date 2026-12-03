-- Stocks: one picked ticker per account, plus up to 3 price reminders
-- (alerts) per account. Alerts fire once via the push sweep, then are
-- marked fired so they never repeat. Prices are stored as integer
-- cents so comparisons never fight floating point.
CREATE TABLE `stock_picks` (
  `account_id` integer PRIMARY KEY,
  `symbol` text NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stock_alerts` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `account_id` integer NOT NULL,
  `symbol` text NOT NULL,
  `target_price_cents` integer NOT NULL,
  `direction` text NOT NULL,
  `fired` integer NOT NULL DEFAULT 0,
  `fired_at` integer,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `stock_alerts_account_idx` ON `stock_alerts` (`account_id`);
--> statement-breakpoint
CREATE INDEX `stock_alerts_unfired_idx` ON `stock_alerts` (`fired`);
