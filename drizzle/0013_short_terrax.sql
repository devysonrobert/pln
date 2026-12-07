CREATE TABLE `fiscal_sefaz_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`company_id` text NOT NULL,
	`company_revision` integer NOT NULL,
	`certificate_id` text NOT NULL,
	`certificate_fingerprint` text NOT NULL,
	`connector_fingerprint` text NOT NULL,
	`configuration_version` text NOT NULL,
	`payload_hash` text NOT NULL,
	`write_token` text NOT NULL,
	`state` text DEFAULT 'processing' NOT NULL,
	`result_json` text,
	`consent_version` text NOT NULL,
	`created_at` text NOT NULL,
	`deadline_at` text NOT NULL,
	`next_check_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`owner_id`,`company_id`) REFERENCES `fiscal_companies`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`,`certificate_id`) REFERENCES `fiscal_certificates`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fiscal_sefaz_check_state_valid" CHECK("fiscal_sefaz_checks"."state" IN ('processing','completed')),
	CONSTRAINT "fiscal_sefaz_check_result_valid" CHECK(("fiscal_sefaz_checks"."state"='processing' AND "fiscal_sefaz_checks"."result_json" IS NULL AND "fiscal_sefaz_checks"."completed_at" IS NULL) OR ("fiscal_sefaz_checks"."state"='completed' AND "fiscal_sefaz_checks"."result_json" IS NOT NULL AND json_valid("fiscal_sefaz_checks"."result_json") AND "fiscal_sefaz_checks"."completed_at" IS NOT NULL)),
	CONSTRAINT "fiscal_sefaz_check_revision_valid" CHECK(typeof("fiscal_sefaz_checks"."company_revision")='integer' AND "fiscal_sefaz_checks"."company_revision">=1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_sefaz_checks_owner_request` ON `fiscal_sefaz_checks` (`owner_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `fiscal_sefaz_checks_owner_company_date` ON `fiscal_sefaz_checks` (`owner_id`,`company_id`,`created_at`);