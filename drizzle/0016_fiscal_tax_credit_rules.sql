CREATE TABLE `fiscal_tax_credit_rules` (
	`owner_id` text NOT NULL,
	`company_cnpj` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`category` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner_id`, `company_cnpj`, `kind`, `value`),
	CONSTRAINT "fiscal_tax_credit_rule_kind_valid" CHECK("fiscal_tax_credit_rules"."kind" IN ('supplier','cfop','ncm')),
	CONSTRAINT "fiscal_tax_credit_rule_category_valid" CHECK("fiscal_tax_credit_rules"."category" IN ('tecido','aviamento','faccao','nao_insumo')),
	CONSTRAINT "fiscal_tax_credit_rule_value_valid" CHECK(length("fiscal_tax_credit_rules"."value") BETWEEN 2 AND 14)
);
