CREATE TABLE `fiscal_dfe_cursors` (
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`environment` text NOT NULL,
	`last_nsu` text NOT NULL,
	`max_nsu` text DEFAULT '' NOT NULL,
	`next_allowed_at` integer DEFAULT 0 NOT NULL,
	`last_status` text DEFAULT '' NOT NULL,
	`last_message` text DEFAULT '' NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `company_id`, `environment`),
	CONSTRAINT "fiscal_dfe_cursor_environment_valid" CHECK("fiscal_dfe_cursors"."environment" IN ('homologation','production')),
	CONSTRAINT "fiscal_dfe_cursor_nsu_valid" CHECK(length("fiscal_dfe_cursors"."last_nsu")=15 AND "fiscal_dfe_cursors"."last_nsu" NOT GLOB '*[^0-9]*')
);
--> statement-breakpoint
CREATE TABLE `fiscal_dfe_documents` (
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`environment` text NOT NULL,
	`nsu` text NOT NULL,
	`schema` text NOT NULL,
	`nf_key` text DEFAULT '' NOT NULL,
	`issuer_cnpj` text DEFAULT '' NOT NULL,
	`issuer_name` text DEFAULT '' NOT NULL,
	`issued_at` text DEFAULT '' NOT NULL,
	`operation_type` text DEFAULT '' NOT NULL,
	`total_cents` integer,
	`situation` text DEFAULT '' NOT NULL,
	`complete` integer DEFAULT 0 NOT NULL,
	`object_key` text NOT NULL,
	`xml_sha256` text NOT NULL,
	`request_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `company_id`, `environment`, `nsu`),
	CONSTRAINT "fiscal_dfe_document_schema_valid" CHECK("fiscal_dfe_documents"."schema" IN ('resNFe','procNFe','resEvento','procEventoNFe')),
	CONSTRAINT "fiscal_dfe_document_total_valid" CHECK("fiscal_dfe_documents"."total_cents" IS NULL OR (typeof("fiscal_dfe_documents"."total_cents")='integer' AND "fiscal_dfe_documents"."total_cents">=0))
);
--> statement-breakpoint
CREATE INDEX `fiscal_dfe_documents_key` ON `fiscal_dfe_documents` (`owner_id`,`company_id`,`nf_key`);--> statement-breakpoint
CREATE INDEX `fiscal_dfe_documents_issued` ON `fiscal_dfe_documents` (`owner_id`,`company_id`,`environment`,`issued_at`);--> statement-breakpoint
CREATE TABLE `fiscal_dfe_requests` (
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`company_id` text NOT NULL,
	`environment` text NOT NULL,
	`from_nsu` text NOT NULL,
	`state` text NOT NULL,
	`outcome` text,
	`status` text,
	`message` text,
	`documents` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	PRIMARY KEY(`owner_id`, `request_id`),
	CONSTRAINT "fiscal_dfe_request_state_valid" CHECK("fiscal_dfe_requests"."state" IN ('processing','completed','unconfirmed','not_sent'))
);
--> statement-breakpoint
CREATE INDEX `fiscal_dfe_requests_company_date` ON `fiscal_dfe_requests` (`owner_id`,`company_id`,`created_at`);