-- Per-bill split for shared bills: one row per member with their percent
-- share of that bill. No rows means the bill splits equally among all
-- members (the old behavior), so every existing shared bill keeps working
-- unchanged. A member with no row on a bill that has splits pays 0% of it.
CREATE TABLE `bill_splits` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `bill_id` integer NOT NULL,
  `member_id` integer NOT NULL,
  `percent` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `bill_splits_bill_id_idx` ON `bill_splits` (`bill_id`);
