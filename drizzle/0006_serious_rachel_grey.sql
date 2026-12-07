CREATE TABLE `receivables_chunks` (
	`owner_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`content_hash` text NOT NULL,
	`row_count` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `snapshot_id`, `chunk_index`),
	FOREIGN KEY (`owner_id`,`snapshot_id`) REFERENCES `receivables_snapshots`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `receivables_companies` (
	`owner_id` text NOT NULL,
	`base_id` text NOT NULL,
	`company_code` text NOT NULL,
	`company_alias_key` text NOT NULL,
	`company_alias` text NOT NULL,
	`company_name` text NOT NULL,
	PRIMARY KEY(`owner_id`, `base_id`, `company_code`, `company_alias_key`),
	FOREIGN KEY (`owner_id`,`base_id`) REFERENCES `receivables_snapshots`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `receivables_company_alias` ON `receivables_companies` (`owner_id`,`base_id`,`company_alias_key`,`company_code`);--> statement-breakpoint
CREATE TABLE `receivables_selection_items` (
	`owner_id` text NOT NULL,
	`selection_id` text NOT NULL,
	`entry_key` text NOT NULL,
	`source_row` integer NOT NULL,
	`input_row` integer DEFAULT 1 NOT NULL,
	`company_code` text DEFAULT '' NOT NULL,
	`company_alias` text NOT NULL,
	`company_alias_key` text NOT NULL,
	`note` text NOT NULL,
	`note_key` text NOT NULL,
	`duplicata` text NOT NULL,
	`duplicata_key` text NOT NULL,
	`title_type_key` text DEFAULT '' NOT NULL,
	`action` text DEFAULT 'include' NOT NULL,
	PRIMARY KEY(`owner_id`, `selection_id`, `entry_key`),
	FOREIGN KEY (`owner_id`,`selection_id`) REFERENCES `receivables_snapshots`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "receivables_selection_action" CHECK("receivables_selection_items"."action" IN ('include','exclude'))
);
--> statement-breakpoint
CREATE INDEX `receivables_selection_note` ON `receivables_selection_items` (`owner_id`,`selection_id`,`note_key`);--> statement-breakpoint
CREATE TABLE `receivables_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`file_name` text NOT NULL,
	`file_hash` text NOT NULL,
	`as_of_date` text NOT NULL,
	`encoding` text NOT NULL,
	`headers_json` text NOT NULL,
	`mode` text DEFAULT 'replace' NOT NULL,
	`parent_id` text,
	`status` text DEFAULT 'staging' NOT NULL,
	`total_rows` integer NOT NULL,
	`chunk_count` integer NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`balance_cents` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`committed_at` text,
	`commit_token` text,
	CONSTRAINT "receivables_snapshot_kind" CHECK("receivables_snapshots"."kind" IN ('base','selection')),
	CONSTRAINT "receivables_snapshot_status" CHECK("receivables_snapshots"."status" IN ('staging','complete'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `receivables_snapshot_owner_hash` ON `receivables_snapshots` (`owner_id`,`kind`,`file_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `receivables_snapshot_owner_id` ON `receivables_snapshots` (`owner_id`,`id`);--> statement-breakpoint
CREATE INDEX `receivables_snapshot_history` ON `receivables_snapshots` (`owner_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `receivables_state` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`base_id` text,
	`selection_id` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `receivables_titles` (
	`owner_id` text NOT NULL,
	`base_id` text NOT NULL,
	`source_row` integer NOT NULL,
	`title_key` text NOT NULL,
	`company_code` text NOT NULL,
	`company_name` text NOT NULL,
	`company_alias` text NOT NULL,
	`company_alias_key` text NOT NULL,
	`note` text NOT NULL,
	`note_key` text NOT NULL,
	`duplicata` text NOT NULL,
	`duplicata_key` text NOT NULL,
	`title_type` text NOT NULL,
	`title_type_key` text NOT NULL,
	`client_document` text NOT NULL,
	`client_name` text NOT NULL,
	`economic_group_code` text NOT NULL,
	`economic_group` text NOT NULL,
	`economic_group_key` text NOT NULL,
	`group_is_client` integer NOT NULL,
	`representative` text NOT NULL,
	`order_code` text NOT NULL,
	`customer_order` text NOT NULL,
	`carrier` text NOT NULL,
	`position` text NOT NULL,
	`issued_on` text NOT NULL,
	`due_on` text NOT NULL,
	`extended_due_on` text NOT NULL,
	`effective_due_on` text NOT NULL,
	`original_cents` integer NOT NULL,
	`balance_cents` integer NOT NULL,
	`cancellation_code` text NOT NULL,
	`cancellation_reason` text NOT NULL,
	`canceled` integer NOT NULL,
	`search_text` text NOT NULL,
	PRIMARY KEY(`owner_id`, `base_id`, `source_row`),
	FOREIGN KEY (`owner_id`,`base_id`) REFERENCES `receivables_snapshots`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "receivables_title_money" CHECK("receivables_titles"."original_cents" >= 0 AND "receivables_titles"."balance_cents" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `receivables_title_identity` ON `receivables_titles` (`owner_id`,`base_id`,`title_key`);--> statement-breakpoint
CREATE INDEX `receivables_title_due` ON `receivables_titles` (`owner_id`,`base_id`,`effective_due_on`);--> statement-breakpoint
CREATE INDEX `receivables_title_company_note` ON `receivables_titles` (`owner_id`,`base_id`,`company_code`,`note_key`);--> statement-breakpoint
CREATE INDEX `receivables_title_group_due` ON `receivables_titles` (`owner_id`,`base_id`,`economic_group_key`,`effective_due_on`);--> statement-breakpoint
CREATE INDEX `receivables_title_alias_note` ON `receivables_titles` (`owner_id`,`base_id`,`company_alias_key`,`note_key`,`duplicata_key`);