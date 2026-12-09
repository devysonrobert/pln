CREATE TABLE `read_cache` (
	`owner_id` text NOT NULL,
	`cache_key` text NOT NULL,
	`namespace` text NOT NULL,
	`value_json` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `cache_key`)
);
--> statement-breakpoint
DROP INDEX `portfolio_rows_owner_period`;