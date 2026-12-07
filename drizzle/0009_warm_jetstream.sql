DROP INDEX `receivables_snapshot_owner_hash`;--> statement-breakpoint
ALTER TABLE `receivables_snapshots` ADD `company_mappings_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `receivables_snapshot_owner_hash` ON `receivables_snapshots` (`owner_id`,`kind`,`file_hash`,`company_mappings_json`);