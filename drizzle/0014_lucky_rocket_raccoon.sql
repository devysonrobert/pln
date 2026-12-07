CREATE TABLE `fiscal_connector_activations` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`revision` integer NOT NULL,
	`envelope_json` text NOT NULL,
	`envelope_sha256` text NOT NULL,
	`public_key_fingerprint_sha256` text NOT NULL,
	`secret_version` text NOT NULL,
	`envelope_created_at` text NOT NULL,
	`write_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`,`company_id`) REFERENCES `fiscal_companies`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fiscal_connector_activation_revision_valid" CHECK(typeof("fiscal_connector_activations"."revision")='integer' AND "fiscal_connector_activations"."revision" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "fiscal_connector_activation_envelope_valid" CHECK(json_valid("fiscal_connector_activations"."envelope_json") AND length(CAST("fiscal_connector_activations"."envelope_json" AS BLOB))<=8192),
	CONSTRAINT "fiscal_connector_activation_hashes_valid" CHECK(length("fiscal_connector_activations"."envelope_sha256")=64 AND length("fiscal_connector_activations"."public_key_fingerprint_sha256")=64)
);
