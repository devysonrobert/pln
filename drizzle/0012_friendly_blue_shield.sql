CREATE TABLE `fiscal_certificate_rate_limits` (
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`window` integer NOT NULL,
	`attempts` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `company_id`),
	CONSTRAINT "fiscal_certificate_rate_valid" CHECK("fiscal_certificate_rate_limits"."attempts" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE `fiscal_certificate_requests` (
	`owner_id` text NOT NULL,
	`request_id` text NOT NULL,
	`action` text NOT NULL,
	`company_id` text NOT NULL,
	`certificate_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`write_token` text NOT NULL,
	`state` text DEFAULT 'processing' NOT NULL,
	`valid` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `request_id`),
	CONSTRAINT "fiscal_certificate_request_state_valid" CHECK("fiscal_certificate_requests"."state" IN ('processing','completed','failed')),
	CONSTRAINT "fiscal_certificate_request_valid" CHECK("fiscal_certificate_requests"."valid"=1)
);
--> statement-breakpoint
CREATE TABLE `fiscal_certificates` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`metadata_json` text NOT NULL,
	`object_key` text NOT NULL,
	`pfx_sha256` text NOT NULL,
	`cipher_sha256` text NOT NULL,
	`key_version` text DEFAULT 'v1' NOT NULL,
	`expected_revision` integer NOT NULL,
	`storage_status` text DEFAULT 'pending' NOT NULL,
	`consent_version` text NOT NULL,
	`consent_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`unlinked_at` text,
	FOREIGN KEY (`owner_id`,`company_id`) REFERENCES `fiscal_companies`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fiscal_certificate_status_valid" CHECK("fiscal_certificates"."status" IN ('pending','active','replaced','unlinked','failed')),
	CONSTRAINT "fiscal_certificate_storage_valid" CHECK("fiscal_certificates"."storage_status" IN ('pending','stored','delete_pending','deleted')),
	CONSTRAINT "fiscal_certificate_metadata_valid" CHECK(json_valid("fiscal_certificates"."metadata_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_certificates_owner_id` ON `fiscal_certificates` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_certificates_object_key` ON `fiscal_certificates` (`object_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_certificates_one_active` ON `fiscal_certificates` (`owner_id`,`company_id`) WHERE "fiscal_certificates"."status"='active';--> statement-breakpoint
CREATE INDEX `fiscal_certificates_owner_company` ON `fiscal_certificates` (`owner_id`,`company_id`,`status`,`created_at`);