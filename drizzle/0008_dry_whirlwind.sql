CREATE TABLE `color_fabric_revisions` (
	`owner_id` text NOT NULL,
	`fabric_key` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `fabric_key`),
	CONSTRAINT "color_fabric_revisions_valid" CHECK("color_fabric_revisions"."revision" >= 1)
);
