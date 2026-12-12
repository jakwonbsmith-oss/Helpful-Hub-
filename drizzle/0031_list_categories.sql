-- List sections (FOOD / NON FOOD on a grocery list). Items carry an
-- optional category; removing a category uncategories its items.
CREATE TABLE `list_categories` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `household_id` integer NOT NULL,
  `list_id` integer NOT NULL,
  `name` text NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `list_items` ADD COLUMN `category_id` integer;
