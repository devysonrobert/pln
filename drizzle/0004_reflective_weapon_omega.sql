CREATE TABLE `color_fabric_links` (
	`owner_id` text NOT NULL,
	`fabric_key` text NOT NULL,
	`fabric` text NOT NULL,
	`color_id` text NOT NULL,
	PRIMARY KEY(`owner_id`, `fabric_key`, `color_id`),
	FOREIGN KEY (`owner_id`,`color_id`) REFERENCES `color_library`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `color_import_batches` (
	`owner_id` text NOT NULL,
	`batch_hash` text NOT NULL,
	`result_json` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `batch_hash`)
);
--> statement-breakpoint
CREATE TABLE `color_library` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`source_key` text,
	`data_json` text NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "color_library_revision_valid" CHECK("color_library"."revision" >= 1),
	CONSTRAINT "color_library_data_valid" CHECK(json_valid("color_library"."data_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `color_library_owner_id` ON `color_library` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `color_library_owner_source` ON `color_library` (`owner_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `color_library_owner_updated` ON `color_library` (`owner_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `color_tables` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`client` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`items_json` text NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "color_tables_revision_valid" CHECK("color_tables"."revision" >= 1),
	CONSTRAINT "color_tables_items_valid" CHECK(json_valid("color_tables"."items_json"))
);
--> statement-breakpoint
CREATE INDEX `color_tables_owner_updated` ON `color_tables` (`owner_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `color_versions` (
	`owner_id` text NOT NULL,
	`color_id` text NOT NULL,
	`revision` integer NOT NULL,
	`data_json` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `color_id`, `revision`),
	FOREIGN KEY (`owner_id`,`color_id`) REFERENCES `color_library`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "color_versions_data_valid" CHECK(json_valid("color_versions"."data_json"))
);
--> statement-breakpoint
ALTER TABLE `catalog_variations` ADD `color_snapshot_json` text;--> statement-breakpoint
ALTER TABLE `catalogs` ADD `presentation_json` text;