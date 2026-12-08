CREATE TABLE `fiscal_vault_documents` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`doc_type` text NOT NULL,
	`doc_key` text NOT NULL,
	`number` text NOT NULL,
	`series` text DEFAULT '' NOT NULL,
	`issued_at` text NOT NULL,
	`issued_on` text NOT NULL,
	`environment` text NOT NULL,
	`flow` text NOT NULL,
	`issuer_doc` text NOT NULL,
	`issuer_name` text DEFAULT '' NOT NULL,
	`recipient_doc` text DEFAULT '' NOT NULL,
	`recipient_name` text DEFAULT '' NOT NULL,
	`taker_doc` text DEFAULT '' NOT NULL,
	`taker_name` text DEFAULT '' NOT NULL,
	`total_cents` integer,
	`operation_type` text,
	`status` text DEFAULT 'authorized' NOT NULL,
	`cancelled_at` text,
	`source` text NOT NULL,
	`object_key` text NOT NULL,
	`xml_sha256` text NOT NULL,
	`xml_bytes` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "fiscal_vault_document_type_valid" CHECK("fiscal_vault_documents"."doc_type" IN ('nfe','nfce','cte','nfse')),
	CONSTRAINT "fiscal_vault_document_flow_valid" CHECK("fiscal_vault_documents"."flow" IN ('entrada','saida','terceiro')),
	CONSTRAINT "fiscal_vault_document_status_valid" CHECK("fiscal_vault_documents"."status" IN ('authorized','cancelled')),
	CONSTRAINT "fiscal_vault_document_env_valid" CHECK("fiscal_vault_documents"."environment" IN ('production','homologation')),
	CONSTRAINT "fiscal_vault_document_source_valid" CHECK("fiscal_vault_documents"."source" IN ('sieg','upload','dfe')),
	CONSTRAINT "fiscal_vault_document_total_valid" CHECK("fiscal_vault_documents"."total_cents" IS NULL OR (typeof("fiscal_vault_documents"."total_cents")='integer' AND "fiscal_vault_documents"."total_cents">=0)),
	CONSTRAINT "fiscal_vault_document_day_valid" CHECK("fiscal_vault_documents"."issued_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_vault_documents_unique` ON `fiscal_vault_documents` (`owner_id`,`company_cnpj`,`doc_type`,`doc_key`);--> statement-breakpoint
CREATE INDEX `fiscal_vault_documents_period` ON `fiscal_vault_documents` (`owner_id`,`company_cnpj`,`issued_on`);--> statement-breakpoint
CREATE INDEX `fiscal_vault_documents_type_period` ON `fiscal_vault_documents` (`owner_id`,`company_cnpj`,`doc_type`,`issued_on`);--> statement-breakpoint
CREATE INDEX `fiscal_vault_documents_key` ON `fiscal_vault_documents` (`owner_id`,`doc_key`);--> statement-breakpoint
CREATE TABLE `fiscal_vault_events` (
	`owner_id` text NOT NULL,
	`doc_type` text NOT NULL,
	`doc_key` text NOT NULL,
	`event_type` text NOT NULL,
	`protocol` text NOT NULL,
	`event_at` text NOT NULL,
	`source` text NOT NULL,
	`object_key` text NOT NULL,
	`xml_sha256` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `doc_type`, `doc_key`, `event_type`, `protocol`),
	CONSTRAINT "fiscal_vault_event_type_valid" CHECK("fiscal_vault_events"."doc_type" IN ('nfe','cte'))
);
--> statement-breakpoint
CREATE TABLE `fiscal_vault_runs` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`source` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`state` text NOT NULL,
	`received` integer DEFAULT 0 NOT NULL,
	`stored` integer DEFAULT 0 NOT NULL,
	`duplicates` integer DEFAULT 0 NOT NULL,
	`rejected` integer DEFAULT 0 NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "fiscal_vault_run_state_valid" CHECK("fiscal_vault_runs"."state" IN ('running','ok','partial','error'))
);
--> statement-breakpoint
CREATE INDEX `fiscal_vault_runs_company_date` ON `fiscal_vault_runs` (`owner_id`,`company_cnpj`,`started_at`);--> statement-breakpoint
CREATE TABLE `fiscal_vault_sync` (
	`owner_id` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`source` text NOT NULL,
	`doc_type` text NOT NULL,
	`next_day` text NOT NULL,
	`skip` integer DEFAULT 0 NOT NULL,
	`last_run_at` text,
	`last_state` text DEFAULT 'idle' NOT NULL,
	`last_message` text DEFAULT '' NOT NULL,
	`stored` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `company_cnpj`, `source`, `doc_type`),
	CONSTRAINT "fiscal_vault_sync_state_valid" CHECK("fiscal_vault_sync"."last_state" IN ('idle','ok','partial','error')),
	CONSTRAINT "fiscal_vault_sync_day_valid" CHECK("fiscal_vault_sync"."next_day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
