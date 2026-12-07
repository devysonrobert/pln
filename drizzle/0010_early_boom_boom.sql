CREATE TABLE `finance_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`nf_key` text NOT NULL,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`direction` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`company_name` text NOT NULL,
	`counterparty_cnpj` text NOT NULL,
	`counterparty_name` text NOT NULL,
	`economic_group` text NOT NULL,
	`issued_on` text NOT NULL,
	`total_cents` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`source` text DEFAULT 'imported_xml' NOT NULL,
	`xml_sha256` text NOT NULL,
	`original_xml` text NOT NULL,
	`draft_json` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`auto_created_titles` integer DEFAULT 0 NOT NULL,
	`search_text` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "finance_document_direction_valid" CHECK("finance_documents"."direction" IN ('payable','receivable')),
	CONSTRAINT "finance_document_status_valid" CHECK("finance_documents"."status" IN ('draft','confirmed')),
	CONSTRAINT "finance_document_revision_valid" CHECK(typeof("finance_documents"."revision")='integer' AND "finance_documents"."revision" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "finance_document_amount_valid" CHECK(typeof("finance_documents"."total_cents")='integer' AND "finance_documents"."total_cents" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "finance_document_source_valid" CHECK("finance_documents"."source"='imported_xml' AND json_valid("finance_documents"."draft_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_documents_owner_id` ON `finance_documents` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `finance_documents_owner_nf` ON `finance_documents` (`owner_id`,`nf_key`);--> statement-breakpoint
CREATE INDEX `finance_documents_owner_date` ON `finance_documents` (`owner_id`,`direction`,`issued_on`);--> statement-breakpoint
CREATE TABLE `finance_events` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`revision` integer NOT NULL,
	`action` text NOT NULL,
	`amount_cents` integer DEFAULT 0 NOT NULL,
	`occurred_on` text NOT NULL,
	`details_json` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "finance_event_type_valid" CHECK("finance_events"."entity_type" IN ('title','document')),
	CONSTRAINT "finance_event_details_valid" CHECK(json_valid("finance_events"."details_json")),
	CONSTRAINT "finance_event_money_valid" CHECK(typeof("finance_events"."amount_cents")='integer' AND "finance_events"."amount_cents" BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_events_entity_revision` ON `finance_events` (`owner_id`,`entity_type`,`entity_id`,`revision`);--> statement-breakpoint
CREATE TABLE `finance_requests` (
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`action` text NOT NULL,
	`payload_hash` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`write_token` text NOT NULL,
	`valid` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `request_id`),
	CONSTRAINT "finance_request_valid" CHECK("finance_requests"."valid"=1)
);
--> statement-breakpoint
CREATE TABLE `finance_titles` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`direction` text NOT NULL,
	`counterparty_name` text NOT NULL,
	`counterparty_cnpj` text DEFAULT '' NOT NULL,
	`company_cnpj` text DEFAULT '' NOT NULL,
	`economic_group` text NOT NULL,
	`due_on` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`settled_cents` integer DEFAULT 0 NOT NULL,
	`balance_cents` integer NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`source` text NOT NULL,
	`document_id` text,
	`installment_number` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`search_text` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`,`document_id`) REFERENCES `finance_documents`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "finance_title_direction_valid" CHECK("finance_titles"."direction" IN ('payable','receivable')),
	CONSTRAINT "finance_title_source_valid" CHECK("finance_titles"."source" IN ('manual','imported_xml')),
	CONSTRAINT "finance_title_revision_valid" CHECK(typeof("finance_titles"."revision")='integer' AND "finance_titles"."revision" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "finance_title_money_valid" CHECK(typeof("finance_titles"."amount_cents")='integer' AND typeof("finance_titles"."settled_cents")='integer' AND typeof("finance_titles"."balance_cents")='integer' AND "finance_titles"."amount_cents" BETWEEN 1 AND 9007199254740991 AND "finance_titles"."settled_cents" BETWEEN 0 AND "finance_titles"."amount_cents" AND "finance_titles"."balance_cents"="finance_titles"."amount_cents"-"finance_titles"."settled_cents"),
	CONSTRAINT "finance_title_status_valid" CHECK(("finance_titles"."status"='open' AND "finance_titles"."settled_cents"=0) OR ("finance_titles"."status"='partial' AND "finance_titles"."settled_cents">0 AND "finance_titles"."balance_cents">0) OR ("finance_titles"."status"='settled' AND "finance_titles"."balance_cents"=0) OR "finance_titles"."status"='canceled')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_titles_owner_id` ON `finance_titles` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `finance_titles_document_installment` ON `finance_titles` (`owner_id`,`document_id`,`installment_number`);--> statement-breakpoint
CREATE INDEX `finance_titles_owner_due` ON `finance_titles` (`owner_id`,`direction`,`due_on`,`status`);