CREATE TABLE `catalog_save_chunks` (
	`owner_id` text NOT NULL,
	`operation_key` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`content_hash` text NOT NULL,
	`content` text NOT NULL,
	PRIMARY KEY(`owner_id`, `operation_key`, `chunk_index`),
	FOREIGN KEY (`owner_id`,`operation_key`) REFERENCES `catalog_save_operations`(`owner_id`,`operation_key`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `catalog_save_operations` (
	`owner_id` text NOT NULL,
	`operation_key` text NOT NULL,
	`payload_hash` text NOT NULL,
	`total_chunks` integer NOT NULL,
	`total_bytes` integer NOT NULL,
	`status` text DEFAULT 'staging' NOT NULL,
	`catalog_id` text,
	`result_revision` integer,
	`commit_token` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `operation_key`),
	CONSTRAINT "catalog_operation_status_valid" CHECK("catalog_save_operations"."status" IN ('staging', 'committing', 'complete'))
);
--> statement-breakpoint
CREATE INDEX `catalog_operations_owner_updated` ON `catalog_save_operations` (`owner_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `catalog_variations` (
	`catalog_id` text NOT NULL,
	`product_id` text NOT NULL,
	`color_key` text NOT NULL,
	`color` text NOT NULL,
	`quantity` integer,
	`notes` text DEFAULT '' NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`catalog_id`, `product_id`, `color_key`),
	FOREIGN KEY (`catalog_id`,`product_id`) REFERENCES `catalog_items`(`catalog_id`,`product_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "catalog_variations_quantity_valid" CHECK("catalog_variations"."quantity" IS NULL OR (typeof("catalog_variations"."quantity") = 'integer' AND "catalog_variations"."quantity" >= 1 AND "catalog_variations"."quantity" <= 9007199254740991))
);
--> statement-breakpoint
ALTER TABLE `catalog_items` ADD `selected_photo_ids` text;--> statement-breakpoint
ALTER TABLE `catalogs` ADD `revision` integer DEFAULT 0 NOT NULL;