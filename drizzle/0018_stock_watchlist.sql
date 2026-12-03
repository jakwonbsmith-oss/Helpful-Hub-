-- Watchlist: up to 5 tickers per account instead of one.
-- SQLite can't change a primary key in place, so rebuild the table:
-- the old one-row-per-account picks carry over unchanged (a person
-- who already picked AAPL still sees AAPL after this migration).
CREATE TABLE `stock_picks_new` (
  `account_id` integer NOT NULL,
  `symbol` text NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY (`account_id`, `symbol`)
);
--> statement-breakpoint
INSERT INTO `stock_picks_new` (`account_id`, `symbol`, `updated_at`)
SELECT `account_id`, `symbol`, `updated_at` FROM `stock_picks`;
--> statement-breakpoint
DROP TABLE `stock_picks`;
--> statement-breakpoint
ALTER TABLE `stock_picks_new` RENAME TO `stock_picks`;
