CREATE TABLE `sales_customers` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`document` text DEFAULT '' NOT NULL,
	`contact_name` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`payment_terms` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "sales_customer_revision_valid" CHECK(typeof("sales_customers"."revision") = 'integer' AND "sales_customers"."revision" >= 1 AND "sales_customers"."revision" <= 9007199254740991),
	CONSTRAINT "sales_customer_archive_valid" CHECK("sales_customers"."archived" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_customers_owner_id` ON `sales_customers` (`owner_id`,`id`);--> statement-breakpoint
CREATE INDEX `sales_customers_owner_updated` ON `sales_customers` (`owner_id`,`archived`,`updated_at`);--> statement-breakpoint
CREATE TABLE `sales_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_snapshot` text NOT NULL,
	`source_catalog_id` text,
	`source_catalog_name` text DEFAULT '' NOT NULL,
	`source_catalog_revision` integer,
	`source_proposal_id` text,
	`converted_order_id` text,
	`valid_until` text DEFAULT '' NOT NULL,
	`follow_up_on` text DEFAULT '' NOT NULL,
	`delivery_on` text DEFAULT '' NOT NULL,
	`payment_terms` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`discount_bps` integer DEFAULT 0 NOT NULL,
	`shipping_cents` integer DEFAULT 0 NOT NULL,
	`totals_json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "sales_document_revision_valid" CHECK(typeof("sales_documents"."revision") = 'integer' AND "sales_documents"."revision" >= 1 AND "sales_documents"."revision" <= 9007199254740991),
	CONSTRAINT "sales_document_status_valid" CHECK(("sales_documents"."kind" = 'proposal' AND "sales_documents"."status" IN ('draft', 'negotiating', 'approved', 'declined', 'canceled')) OR ("sales_documents"."kind" = 'order' AND "sales_documents"."status" IN ('confirmed', 'in_production', 'ready', 'delivered', 'canceled'))),
	CONSTRAINT "sales_document_discount_valid" CHECK(typeof("sales_documents"."discount_bps") = 'integer' AND "sales_documents"."discount_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "sales_document_shipping_valid" CHECK(typeof("sales_documents"."shipping_cents") = 'integer' AND "sales_documents"."shipping_cents" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "sales_document_json_valid" CHECK(json_valid("sales_documents"."customer_snapshot") AND json_valid("sales_documents"."totals_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_documents_owner_id` ON `sales_documents` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_documents_owner_source_proposal` ON `sales_documents` (`owner_id`,`source_proposal_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_documents_owner_code` ON `sales_documents` (`owner_id`,`code`);--> statement-breakpoint
CREATE INDEX `sales_documents_owner_kind_updated` ON `sales_documents` (`owner_id`,`kind`,`updated_at`);--> statement-breakpoint
CREATE INDEX `sales_documents_owner_follow_up` ON `sales_documents` (`owner_id`,`follow_up_on`);--> statement-breakpoint
CREATE TABLE `sales_events` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`document_id` text NOT NULL,
	`action` text NOT NULL,
	`label` text NOT NULL,
	`from_status` text DEFAULT '' NOT NULL,
	`to_status` text DEFAULT '' NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`owner_id`,`document_id`) REFERENCES `sales_documents`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_events_document_revision` ON `sales_events` (`owner_id`,`document_id`,`revision`);--> statement-breakpoint
CREATE TABLE `sales_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`document_id` text NOT NULL,
	`position` integer NOT NULL,
	`product_id` text,
	`reference` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`fabric` text DEFAULT '' NOT NULL,
	`sizes` text DEFAULT '' NOT NULL,
	`color` text DEFAULT '' NOT NULL,
	`quantity` integer,
	`unit_price_cents` integer,
	`notes` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`owner_id`,`document_id`) REFERENCES `sales_documents`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sales_line_quantity_valid" CHECK("sales_lines"."quantity" IS NULL OR (typeof("sales_lines"."quantity") = 'integer' AND "sales_lines"."quantity" BETWEEN 1 AND 9007199254740991)),
	CONSTRAINT "sales_line_price_valid" CHECK("sales_lines"."unit_price_cents" IS NULL OR (typeof("sales_lines"."unit_price_cents") = 'integer' AND "sales_lines"."unit_price_cents" BETWEEN 0 AND 9007199254740991))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_lines_document_position` ON `sales_lines` (`owner_id`,`document_id`,`position`);--> statement-breakpoint
CREATE INDEX `sales_lines_document_reference` ON `sales_lines` (`owner_id`,`document_id`,`reference`);--> statement-breakpoint
CREATE TABLE `sales_requests` (
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`document_id` text NOT NULL,
	`valid` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `request_id`),
	CONSTRAINT "sales_request_commit_valid" CHECK("sales_requests"."valid" = 1)
);
