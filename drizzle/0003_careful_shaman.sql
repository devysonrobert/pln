CREATE TABLE `portfolio_chunks` (
	`owner_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`content_hash` text NOT NULL,
	`row_count` integer NOT NULL,
	`byte_count` integer NOT NULL,
	`write_token` text NOT NULL,
	PRIMARY KEY(`owner_id`, `snapshot_id`, `chunk_index`),
	FOREIGN KEY (`owner_id`,`snapshot_id`) REFERENCES `portfolio_snapshots`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_chunk_rows_valid" CHECK(typeof("portfolio_chunks"."row_count") = 'integer' AND "portfolio_chunks"."row_count" BETWEEN 1 AND 250),
	CONSTRAINT "portfolio_chunk_index_valid" CHECK(typeof("portfolio_chunks"."chunk_index") = 'integer' AND "portfolio_chunks"."chunk_index" BETWEEN 0 AND 1999)
);
--> statement-breakpoint
CREATE TABLE `portfolio_rows` (
	`owner_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`source_row` integer NOT NULL,
	`chunk_index` integer NOT NULL,
	`company_code` text NOT NULL,
	`company_name` text NOT NULL,
	`order_code` text NOT NULL,
	`economic_group` text NOT NULL,
	`economic_group_key` text NOT NULL,
	`article_code` text NOT NULL,
	`article` text NOT NULL,
	`reference` text NOT NULL,
	`color_code` text NOT NULL,
	`color` text NOT NULL,
	`collection` text NOT NULL,
	`is_saldos` integer NOT NULL,
	`delivery_date` text NOT NULL,
	`delivery_year` integer NOT NULL,
	`delivery_month` integer NOT NULL,
	`sold_quantity` integer NOT NULL,
	`invoiced_quantity` integer NOT NULL,
	`balance_quantity` integer NOT NULL,
	`canceled_quantity` integer NOT NULL,
	`reserved_quantity` integer NOT NULL,
	`sold_value_cents` integer NOT NULL,
	`invoiced_value_cents` integer NOT NULL,
	`balance_value_cents` integer NOT NULL,
	`canceled_value_cents` integer NOT NULL,
	`search_text` text NOT NULL,
	`row_json` text NOT NULL,
	PRIMARY KEY(`owner_id`, `snapshot_id`, `source_row`),
	FOREIGN KEY (`owner_id`,`snapshot_id`,`chunk_index`) REFERENCES `portfolio_chunks`(`owner_id`,`snapshot_id`,`chunk_index`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_row_saldos_valid" CHECK("portfolio_rows"."is_saldos" IN (0, 1)),
	CONSTRAINT "portfolio_row_month_valid" CHECK("portfolio_rows"."delivery_month" BETWEEN 1 AND 12),
	CONSTRAINT "portfolio_row_json_valid" CHECK(json_valid("portfolio_rows"."row_json"))
);
--> statement-breakpoint
CREATE INDEX `portfolio_rows_owner_period` ON `portfolio_rows` (`owner_id`,`snapshot_id`,`delivery_year`,`is_saldos`,`delivery_month`);--> statement-breakpoint
CREATE INDEX `portfolio_rows_owner_reference` ON `portfolio_rows` (`owner_id`,`snapshot_id`,`reference`);--> statement-breakpoint
CREATE TABLE `portfolio_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`file_name` text NOT NULL,
	`file_hash` text NOT NULL,
	`as_of_date` text NOT NULL,
	`encoding` text NOT NULL,
	`headers_json` text NOT NULL,
	`total_rows` integer NOT NULL,
	`chunk_count` integer NOT NULL,
	`status` text DEFAULT 'staging' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`committed_at` text,
	CONSTRAINT "portfolio_snapshot_status_valid" CHECK("portfolio_snapshots"."status" IN ('staging', 'complete')),
	CONSTRAINT "portfolio_snapshot_rows_valid" CHECK(typeof("portfolio_snapshots"."total_rows") = 'integer' AND "portfolio_snapshots"."total_rows" BETWEEN 1 AND 100000),
	CONSTRAINT "portfolio_snapshot_chunks_valid" CHECK(typeof("portfolio_snapshots"."chunk_count") = 'integer' AND "portfolio_snapshots"."chunk_count" BETWEEN 1 AND 2000),
	CONSTRAINT "portfolio_snapshot_headers_valid" CHECK(json_valid("portfolio_snapshots"."headers_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_snapshots_owner_id` ON `portfolio_snapshots` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_snapshots_owner_hash` ON `portfolio_snapshots` (`owner_id`,`file_hash`);--> statement-breakpoint
CREATE INDEX `portfolio_snapshots_owner_position` ON `portfolio_snapshots` (`owner_id`,`status`,`as_of_date`,`committed_at`);