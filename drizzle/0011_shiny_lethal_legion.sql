CREATE TABLE `fiscal_companies` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`cnpj` text NOT NULL,
	`legal_name` text NOT NULL,
	`trade_name` text DEFAULT '' NOT NULL,
	`state` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "fiscal_company_active_valid" CHECK("fiscal_companies"."active" IN (0,1)),
	CONSTRAINT "fiscal_company_revision_valid" CHECK(typeof("fiscal_companies"."revision")='integer' AND "fiscal_companies"."revision" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "fiscal_company_cnpj_length_valid" CHECK(length("fiscal_companies"."cnpj")=14),
	CONSTRAINT "fiscal_company_state_valid" CHECK("fiscal_companies"."state" IN ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_companies_owner_id` ON `fiscal_companies` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_companies_owner_cnpj` ON `fiscal_companies` (`owner_id`,`cnpj`);--> statement-breakpoint
CREATE INDEX `fiscal_companies_owner_active` ON `fiscal_companies` (`owner_id`,`active`,`legal_name`);--> statement-breakpoint
CREATE TABLE `fiscal_company_events` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`revision` integer NOT NULL,
	`action` text NOT NULL,
	`details_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`owner_id`,`company_id`) REFERENCES `fiscal_companies`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fiscal_company_event_details_valid" CHECK(json_valid("fiscal_company_events"."details_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_company_events_revision` ON `fiscal_company_events` (`owner_id`,`company_id`,`revision`);--> statement-breakpoint
CREATE TABLE `fiscal_requests` (
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`action` text NOT NULL,
	`payload_hash` text NOT NULL,
	`company_id` text NOT NULL,
	`write_token` text NOT NULL,
	`valid` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `request_id`),
	CONSTRAINT "fiscal_request_valid" CHECK("fiscal_requests"."valid"=1)
);
--> statement-breakpoint
DROP INDEX `finance_documents_owner_nf`;--> statement-breakpoint
CREATE UNIQUE INDEX `finance_documents_owner_company_direction_nf` ON `finance_documents` (`owner_id`,`company_cnpj`,`direction`,`nf_key`);--> statement-breakpoint
CREATE INDEX `finance_documents_owner_company_date` ON `finance_documents` (`owner_id`,`company_cnpj`,`direction`,`issued_on`);--> statement-breakpoint
CREATE INDEX `finance_titles_owner_company_due` ON `finance_titles` (`owner_id`,`company_cnpj`,`direction`,`due_on`,`status`);