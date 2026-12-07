CREATE TABLE `catalog_items` (
	`catalog_id` text NOT NULL,
	`product_id` text NOT NULL,
	`position` integer NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`catalog_id`, `product_id`),
	FOREIGN KEY (`catalog_id`) REFERENCES `catalogs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `catalogs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`client` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `catalogs_owner_updated` ON `catalogs` (`owner_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`product_id` text NOT NULL,
	`filename` text NOT NULL,
	`view` text DEFAULT 'outro' NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`object_key` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photos_owner_product_hash` ON `photos` (`owner_id`,`product_id`,`sha256`);--> statement-breakpoint
CREATE INDEX `photos_product_view` ON `photos` (`product_id`,`view`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`reference` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`fabric` text DEFAULT '' NOT NULL,
	`colors` text DEFAULT '' NOT NULL,
	`sizes` text DEFAULT '' NOT NULL,
	`collection` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_owner_reference` ON `products` (`owner_id`,`reference`);--> statement-breakpoint
CREATE INDEX `products_owner_updated` ON `products` (`owner_id`,`updated_at`);