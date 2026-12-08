CREATE TABLE `fiscal_dfe_manifestations` (
	`owner_id` text NOT NULL,
	`company_id` text NOT NULL,
	`environment` text NOT NULL,
	`nf_key` text NOT NULL,
	`event_type` text NOT NULL,
	`state` text NOT NULL,
	`status` text,
	`message` text,
	`protocol` text,
	`registered_at` text,
	`request_id` text NOT NULL,
	`attempts` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `company_id`, `environment`, `nf_key`, `event_type`),
	CONSTRAINT "fiscal_dfe_manifestation_state_valid" CHECK("fiscal_dfe_manifestations"."state" IN ('sending','registered','rejected','unknown')),
	CONSTRAINT "fiscal_dfe_manifestation_event_valid" CHECK("fiscal_dfe_manifestations"."event_type" IN ('210210'))
);
--> statement-breakpoint
CREATE INDEX `fiscal_dfe_manifestations_state` ON `fiscal_dfe_manifestations` (`owner_id`,`company_id`,`environment`,`state`);