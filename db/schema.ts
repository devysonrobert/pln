import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** Independently versioned financial source and inclusion list; no cross-module writes. */
export const receivablesSnapshots = sqliteTable("receivables_snapshots", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), kind: text("kind").notNull(),
  fileName: text("file_name").notNull(), fileHash: text("file_hash").notNull(), asOfDate: text("as_of_date").notNull(),
  encoding: text("encoding").notNull(), headersJson: text("headers_json").notNull(), mode: text("mode").notNull().default("replace"),
  companyMappingsJson: text("company_mappings_json").notNull().default("[]"),
  parentId: text("parent_id"), status: text("status").notNull().default("staging"), totalRows: integer("total_rows").notNull(),
  chunkCount: integer("chunk_count").notNull(), rowCount: integer("row_count").notNull().default(0), balanceCents: integer("balance_cents").notNull().default(0),
  createdAt: text("created_at").notNull(), committedAt: text("committed_at"), commitToken: text("commit_token"),
}, (table) => [
  uniqueIndex("receivables_snapshot_owner_hash").on(table.ownerId, table.kind, table.fileHash, table.companyMappingsJson),
  uniqueIndex("receivables_snapshot_owner_id").on(table.ownerId, table.id),
  index("receivables_snapshot_history").on(table.ownerId, table.status, table.createdAt),
  check("receivables_snapshot_kind", sql`${table.kind} IN ('base','selection')`),
  check("receivables_snapshot_status", sql`${table.status} IN ('staging','complete')`),
]);

export const receivablesState = sqliteTable("receivables_state", {
  ownerId: text("owner_id").primaryKey(), baseId: text("base_id"), selectionId: text("selection_id"),
  revision: integer("revision").notNull().default(0), updatedAt: text("updated_at").notNull(),
});

export const receivablesChunks = sqliteTable("receivables_chunks", {
  ownerId: text("owner_id").notNull(), snapshotId: text("snapshot_id").notNull(), chunkIndex: integer("chunk_index").notNull(),
  contentHash: text("content_hash").notNull(), rowCount: integer("row_count").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.snapshotId, table.chunkIndex] }),
  foreignKey({ columns: [table.ownerId, table.snapshotId], foreignColumns: [receivablesSnapshots.ownerId, receivablesSnapshots.id] }).onDelete("cascade"),
]);

export const receivablesTitles = sqliteTable("receivables_titles", {
  ownerId: text("owner_id").notNull(), baseId: text("base_id").notNull(), sourceRow: integer("source_row").notNull(), titleKey: text("title_key").notNull(),
  companyCode: text("company_code").notNull(), companyName: text("company_name").notNull(), companyAlias: text("company_alias").notNull(), companyAliasKey: text("company_alias_key").notNull(),
  note: text("note").notNull(), noteKey: text("note_key").notNull(), duplicata: text("duplicata").notNull(), duplicataKey: text("duplicata_key").notNull(), titleType: text("title_type").notNull(), titleTypeKey: text("title_type_key").notNull(),
  clientDocument: text("client_document").notNull(), clientName: text("client_name").notNull(), economicGroupCode: text("economic_group_code").notNull(), economicGroup: text("economic_group").notNull(), economicGroupKey: text("economic_group_key").notNull(), groupIsClient: integer("group_is_client").notNull(),
  representative: text("representative").notNull(), order: text("order_code").notNull(), customerOrder: text("customer_order").notNull(), carrier: text("carrier").notNull(), position: text("position").notNull(),
  issuedOn: text("issued_on").notNull(), dueOn: text("due_on").notNull(), extendedDueOn: text("extended_due_on").notNull(), effectiveDueOn: text("effective_due_on").notNull(),
  originalCents: integer("original_cents").notNull(), balanceCents: integer("balance_cents").notNull(), cancellationCode: text("cancellation_code").notNull(), cancellationReason: text("cancellation_reason").notNull(), canceled: integer("canceled").notNull(), searchText: text("search_text").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.baseId, table.sourceRow] }),
  uniqueIndex("receivables_title_identity").on(table.ownerId, table.baseId, table.titleKey),
  index("receivables_title_due").on(table.ownerId, table.baseId, table.effectiveDueOn),
  index("receivables_title_company_note").on(table.ownerId, table.baseId, table.companyCode, table.noteKey),
  index("receivables_title_note_match").on(table.ownerId, table.baseId, table.noteKey, table.duplicataKey),
  index("receivables_title_group_due").on(table.ownerId, table.baseId, table.economicGroupKey, table.effectiveDueOn),
  index("receivables_title_alias_note").on(table.ownerId, table.baseId, table.companyAliasKey, table.noteKey, table.duplicataKey),
  foreignKey({ columns: [table.ownerId, table.baseId], foreignColumns: [receivablesSnapshots.ownerId, receivablesSnapshots.id] }).onDelete("cascade"),
  check("receivables_title_money", sql`${table.originalCents} >= 0 AND ${table.balanceCents} >= 0`),
]);

export const receivablesCompanies = sqliteTable("receivables_companies", {
  ownerId: text("owner_id").notNull(), baseId: text("base_id").notNull(), companyCode: text("company_code").notNull(), companyAliasKey: text("company_alias_key").notNull(), companyAlias: text("company_alias").notNull(), companyName: text("company_name").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.baseId, table.companyCode, table.companyAliasKey] }),
  index("receivables_company_alias").on(table.ownerId, table.baseId, table.companyAliasKey, table.companyCode),
  foreignKey({ columns: [table.ownerId, table.baseId], foreignColumns: [receivablesSnapshots.ownerId, receivablesSnapshots.id] }).onDelete("cascade"),
]);

export const receivablesSelectionItems = sqliteTable("receivables_selection_items", {
  ownerId: text("owner_id").notNull(), selectionId: text("selection_id").notNull(), entryKey: text("entry_key").notNull(), sourceRow: integer("source_row").notNull(), inputRow: integer("input_row").notNull().default(1),
  companyCode: text("company_code").notNull().default(""), companyAlias: text("company_alias").notNull(), companyAliasKey: text("company_alias_key").notNull(),
  note: text("note").notNull(), noteKey: text("note_key").notNull(), duplicata: text("duplicata").notNull(), duplicataKey: text("duplicata_key").notNull(), titleTypeKey: text("title_type_key").notNull().default(""), action: text("action").notNull().default("include"),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.selectionId, table.entryKey] }),
  index("receivables_selection_note").on(table.ownerId, table.selectionId, table.noteKey),
  foreignKey({ columns: [table.ownerId, table.selectionId], foreignColumns: [receivablesSnapshots.ownerId, receivablesSnapshots.id] }).onDelete("cascade"),
  check("receivables_selection_action", sql`${table.action} IN ('include','exclude')`),
]);

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  reference: text("reference").notNull(),
  name: text("name").notNull().default(""),
  category: text("category").notNull().default(""),
  fabric: text("fabric").notNull().default(""),
  colors: text("colors").notNull().default(""),
  sizes: text("sizes").notNull().default(""),
  collection: text("collection").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("products_owner_reference").on(table.ownerId, table.reference),
  index("products_owner_updated").on(table.ownerId, table.updatedAt),
]);

export const photos = sqliteTable("photos", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  productId: text("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  view: text("view").notNull().default("outro"),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  objectKey: text("object_key").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("photos_owner_product_hash").on(table.ownerId, table.productId, table.sha256),
  index("photos_product_view").on(table.productId, table.view),
]);

export const catalogs = sqliteTable("catalogs", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  client: text("client").notNull().default(""),
  notes: text("notes").notNull().default(""),
  revision: integer("revision").notNull().default(0),
  presentationJson: text("presentation_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("catalogs_owner_updated").on(table.ownerId, table.updatedAt)]);

export const catalogItems = sqliteTable("catalog_items", {
  catalogId: text("catalog_id").notNull().references(() => catalogs.id, { onDelete: "cascade" }),
  productId: text("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  addedAt: text("added_at").notNull(),
  selectedPhotoIds: text("selected_photo_ids"),
}, (table) => [primaryKey({ columns: [table.catalogId, table.productId] })]);

/** Commercial information belongs to a catalog, never to the master product. */
export const catalogVariations = sqliteTable("catalog_variations", {
  catalogId: text("catalog_id").notNull(),
  productId: text("product_id").notNull(),
  colorKey: text("color_key").notNull(),
  color: text("color").notNull(),
  quantity: integer("quantity"),
  notes: text("notes").notNull().default(""),
  position: integer("position").notNull(),
  colorSnapshotJson: text("color_snapshot_json"),
}, (table) => [
  primaryKey({ columns: [table.catalogId, table.productId, table.colorKey] }),
  foreignKey({ columns: [table.catalogId, table.productId], foreignColumns: [catalogItems.catalogId, catalogItems.productId] }).onDelete("cascade"),
  check("catalog_variations_quantity_valid", sql`${table.quantity} IS NULL OR (typeof(${table.quantity}) = 'integer' AND ${table.quantity} >= 1 AND ${table.quantity} <= 9007199254740991)`),
]);

/** Durable operation identity survives a response lost after an atomic commit. */
export const catalogSaveOperations = sqliteTable("catalog_save_operations", {
  ownerId: text("owner_id").notNull(),
  operationKey: text("operation_key").notNull(),
  payloadHash: text("payload_hash").notNull(),
  totalChunks: integer("total_chunks").notNull(),
  totalBytes: integer("total_bytes").notNull(),
  status: text("status").notNull().default("staging"),
  catalogId: text("catalog_id"),
  resultRevision: integer("result_revision"),
  commitToken: text("commit_token"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.operationKey] }),
  index("catalog_operations_owner_updated").on(table.ownerId, table.updatedAt),
  check("catalog_operation_status_valid", sql`${table.status} IN ('staging', 'committing', 'complete')`),
]);

export const catalogSaveChunks = sqliteTable("catalog_save_chunks", {
  ownerId: text("owner_id").notNull(),
  operationKey: text("operation_key").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  contentHash: text("content_hash").notNull(),
  content: text("content").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.operationKey, table.chunkIndex] }),
  foreignKey({ columns: [table.ownerId, table.operationKey], foreignColumns: [catalogSaveOperations.ownerId, catalogSaveOperations.operationKey] }).onDelete("cascade"),
]);

/** Historical commercial snapshots never cascade from the acervo or customer master. */
export const salesCustomers = sqliteTable("sales_customers", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), name: text("name").notNull(),
  document: text("document").notNull().default(""), contactName: text("contact_name").notNull().default(""),
  email: text("email").notNull().default(""), phone: text("phone").notNull().default(""),
  address: text("address").notNull().default(""), paymentTerms: text("payment_terms").notNull().default(""),
  notes: text("notes").notNull().default(""), archived: integer("archived").notNull().default(0),
  revision: integer("revision").notNull().default(1), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("sales_customers_owner_id").on(table.ownerId, table.id),
  index("sales_customers_owner_updated").on(table.ownerId, table.archived, table.updatedAt),
  check("sales_customer_revision_valid", sql`typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND ${table.revision} <= 9007199254740991`),
  check("sales_customer_archive_valid", sql`${table.archived} IN (0, 1)`),
]);

export const salesDocuments = sqliteTable("sales_documents", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), code: text("code").notNull(),
  kind: text("kind").notNull(), title: text("title").notNull(), status: text("status").notNull(),
  customerId: text("customer_id").notNull(), customerName: text("customer_name").notNull(),
  customerSnapshot: text("customer_snapshot").notNull(), sourceCatalogId: text("source_catalog_id"),
  sourceCatalogName: text("source_catalog_name").notNull().default(""), sourceCatalogRevision: integer("source_catalog_revision"),
  sourceProposalId: text("source_proposal_id"), convertedOrderId: text("converted_order_id"),
  validUntil: text("valid_until").notNull().default(""), followUpOn: text("follow_up_on").notNull().default(""),
  deliveryOn: text("delivery_on").notNull().default(""), paymentTerms: text("payment_terms").notNull().default(""),
  notes: text("notes").notNull().default(""), discountBps: integer("discount_bps").notNull().default(0),
  shippingCents: integer("shipping_cents").notNull().default(0), totalsJson: text("totals_json").notNull(),
  revision: integer("revision").notNull().default(1), writeToken: text("write_token").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("sales_documents_owner_id").on(table.ownerId, table.id),
  uniqueIndex("sales_documents_owner_source_proposal").on(table.ownerId, table.sourceProposalId),
  uniqueIndex("sales_documents_owner_code").on(table.ownerId, table.code),
  index("sales_documents_owner_kind_updated").on(table.ownerId, table.kind, table.updatedAt),
  index("sales_documents_owner_follow_up").on(table.ownerId, table.followUpOn),
  check("sales_document_revision_valid", sql`typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND ${table.revision} <= 9007199254740991`),
  check("sales_document_status_valid", sql`(${table.kind} = 'proposal' AND ${table.status} IN ('draft', 'negotiating', 'approved', 'declined', 'canceled')) OR (${table.kind} = 'order' AND ${table.status} IN ('confirmed', 'in_production', 'ready', 'delivered', 'canceled'))`),
  check("sales_document_discount_valid", sql`typeof(${table.discountBps}) = 'integer' AND ${table.discountBps} BETWEEN 0 AND 10000`),
  check("sales_document_shipping_valid", sql`typeof(${table.shippingCents}) = 'integer' AND ${table.shippingCents} BETWEEN 0 AND 9007199254740991`),
  check("sales_document_json_valid", sql`json_valid(${table.customerSnapshot}) AND json_valid(${table.totalsJson})`),
]);

export const salesLines = sqliteTable("sales_lines", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), documentId: text("document_id").notNull(),
  position: integer("position").notNull(), productId: text("product_id"), reference: text("reference").notNull(),
  name: text("name").notNull().default(""), fabric: text("fabric").notNull().default(""), sizes: text("sizes").notNull().default(""),
  color: text("color").notNull().default(""), quantity: integer("quantity"), unitPriceCents: integer("unit_price_cents"),
  notes: text("notes").notNull().default(""),
}, (table) => [
  uniqueIndex("sales_lines_document_position").on(table.ownerId, table.documentId, table.position),
  index("sales_lines_document_reference").on(table.ownerId, table.documentId, table.reference),
  foreignKey({ columns: [table.ownerId, table.documentId], foreignColumns: [salesDocuments.ownerId, salesDocuments.id] }).onDelete("cascade"),
  check("sales_line_quantity_valid", sql`${table.quantity} IS NULL OR (typeof(${table.quantity}) = 'integer' AND ${table.quantity} BETWEEN 1 AND 9007199254740991)`),
  check("sales_line_price_valid", sql`${table.unitPriceCents} IS NULL OR (typeof(${table.unitPriceCents}) = 'integer' AND ${table.unitPriceCents} BETWEEN 0 AND 9007199254740991)`),
]);

export const salesEvents = sqliteTable("sales_events", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), documentId: text("document_id").notNull(),
  action: text("action").notNull(), label: text("label").notNull(), fromStatus: text("from_status").notNull().default(""),
  toStatus: text("to_status").notNull().default(""), revision: integer("revision").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("sales_events_document_revision").on(table.ownerId, table.documentId, table.revision),
  foreignKey({ columns: [table.ownerId, table.documentId], foreignColumns: [salesDocuments.ownerId, salesDocuments.id] }).onDelete("cascade"),
]);

/** Committed identities are retained so retries cannot create another proposal. */
export const salesRequests = sqliteTable("sales_requests", {
  ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(), payloadHash: text("payload_hash").notNull(),
  documentId: text("document_id").notNull(), valid: integer("valid").notNull().default(1), createdAt: text("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.requestId] }),
  check("sales_request_commit_valid", sql`${table.valid} = 1`),
]);

/** ERP files are immutable dated positions. Incomplete uploads are never queried as a portfolio. */
export const portfolioSnapshots = sqliteTable("portfolio_snapshots", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(),
  fileName: text("file_name").notNull(), fileHash: text("file_hash").notNull(),
  asOfDate: text("as_of_date").notNull(), encoding: text("encoding").notNull(),
  headersJson: text("headers_json").notNull(), totalRows: integer("total_rows").notNull(),
  chunkCount: integer("chunk_count").notNull(), status: text("status").notNull().default("staging"),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), committedAt: text("committed_at"),
}, (table) => [
  uniqueIndex("portfolio_snapshots_owner_id").on(table.ownerId, table.id),
  uniqueIndex("portfolio_snapshots_owner_hash").on(table.ownerId, table.fileHash),
  index("portfolio_snapshots_owner_position").on(table.ownerId, table.status, table.asOfDate, table.committedAt),
  check("portfolio_snapshot_status_valid", sql`${table.status} IN ('staging', 'complete')`),
  check("portfolio_snapshot_rows_valid", sql`typeof(${table.totalRows}) = 'integer' AND ${table.totalRows} BETWEEN 1 AND 100000`),
  check("portfolio_snapshot_chunks_valid", sql`typeof(${table.chunkCount}) = 'integer' AND ${table.chunkCount} BETWEEN 1 AND 2000`),
  check("portfolio_snapshot_headers_valid", sql`json_valid(${table.headersJson})`),
]);

export const portfolioChunks = sqliteTable("portfolio_chunks", {
  ownerId: text("owner_id").notNull(), snapshotId: text("snapshot_id").notNull(),
  chunkIndex: integer("chunk_index").notNull(), contentHash: text("content_hash").notNull(),
  rowCount: integer("row_count").notNull(), byteCount: integer("byte_count").notNull(), writeToken: text("write_token").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.snapshotId, table.chunkIndex] }),
  foreignKey({ columns: [table.ownerId, table.snapshotId], foreignColumns: [portfolioSnapshots.ownerId, portfolioSnapshots.id] }).onDelete("cascade"),
  check("portfolio_chunk_rows_valid", sql`typeof(${table.rowCount}) = 'integer' AND ${table.rowCount} BETWEEN 1 AND 250`),
  check("portfolio_chunk_index_valid", sql`typeof(${table.chunkIndex}) = 'integer' AND ${table.chunkIndex} BETWEEN 0 AND 1999`),
]);

export const portfolioRows = sqliteTable("portfolio_rows", {
  ownerId: text("owner_id").notNull(), snapshotId: text("snapshot_id").notNull(), sourceRow: integer("source_row").notNull(),
  chunkIndex: integer("chunk_index").notNull(), companyCode: text("company_code").notNull(), companyName: text("company_name").notNull(),
  orderCode: text("order_code").notNull(), economicGroup: text("economic_group").notNull(), economicGroupKey: text("economic_group_key").notNull(),
  articleCode: text("article_code").notNull(), article: text("article").notNull(), reference: text("reference").notNull(),
  colorCode: text("color_code").notNull(), color: text("color").notNull(), collection: text("collection").notNull(),
  isSaldos: integer("is_saldos").notNull(), deliveryDate: text("delivery_date").notNull(),
  deliveryYear: integer("delivery_year").notNull(), deliveryMonth: integer("delivery_month").notNull(),
  soldQuantity: integer("sold_quantity").notNull(), invoicedQuantity: integer("invoiced_quantity").notNull(),
  balanceQuantity: integer("balance_quantity").notNull(), canceledQuantity: integer("canceled_quantity").notNull(),
  reservedQuantity: integer("reserved_quantity").notNull(), soldValueCents: integer("sold_value_cents").notNull(),
  invoicedValueCents: integer("invoiced_value_cents").notNull(), balanceValueCents: integer("balance_value_cents").notNull(),
  canceledValueCents: integer("canceled_value_cents").notNull(), searchText: text("search_text").notNull(), rowJson: text("row_json").notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.snapshotId, table.sourceRow] }),
  foreignKey({ columns: [table.ownerId, table.snapshotId, table.chunkIndex], foreignColumns: [portfolioChunks.ownerId, portfolioChunks.snapshotId, portfolioChunks.chunkIndex] }).onDelete("cascade"),
  // portfolio_rows_owner_period removido (0020): era prefixo exato de portfolio_rows_analytics_cover e custava 1 escrita por linha importada.
  index("portfolio_rows_owner_reference").on(table.ownerId, table.snapshotId, table.reference),
  index("portfolio_rows_page_order").on(table.ownerId, table.snapshotId, table.deliveryYear, table.isSaldos, sql`${table.deliveryDate} DESC`, table.companyCode, table.orderCode, table.sourceRow),
  index("portfolio_rows_analytics_cover").on(table.ownerId, table.snapshotId, table.deliveryYear, table.isSaldos, table.deliveryMonth,
    table.companyCode, table.orderCode, table.reference, table.soldQuantity, table.invoicedQuantity, table.balanceQuantity,
    table.canceledQuantity, table.reservedQuantity, table.soldValueCents, table.invoicedValueCents, table.balanceValueCents, table.canceledValueCents),
  index("portfolio_rows_facets_cover").on(table.ownerId, table.snapshotId, table.deliveryYear, table.isSaldos,
    table.companyCode, table.companyName, table.economicGroupKey, table.economicGroup, table.articleCode, table.article, table.colorCode, table.color, table.reference),
  check("portfolio_row_saldos_valid", sql`${table.isSaldos} IN (0, 1)`),
  check("portfolio_row_month_valid", sql`${table.deliveryMonth} BETWEEN 1 AND 12`),
  check("portfolio_row_json_valid", sql`json_valid(${table.rowJson})`),
]);

/** Owner-scoped commercial colors; immutable source declarations live in dataJson. */
export const colorLibrary = sqliteTable("color_library", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(),
  sourceKey: text("source_key"), dataJson: text("data_json").notNull(),
  archived: integer("archived").notNull().default(0), revision: integer("revision").notNull().default(1),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("color_library_owner_id").on(table.ownerId, table.id),
  uniqueIndex("color_library_owner_source").on(table.ownerId, table.sourceKey),
  index("color_library_owner_updated").on(table.ownerId, table.updatedAt),
  check("color_library_revision_valid", sql`${table.revision} >= 1`),
  check("color_library_data_valid", sql`json_valid(${table.dataJson})`),
]);

export const colorVersions = sqliteTable("color_versions", {
  ownerId: text("owner_id").notNull(), colorId: text("color_id").notNull(),
  revision: integer("revision").notNull(), dataJson: text("data_json").notNull(), createdAt: text("created_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.colorId, table.revision] }),
  foreignKey({ columns: [table.ownerId, table.colorId], foreignColumns: [colorLibrary.ownerId, colorLibrary.id] }).onDelete("cascade"),
  check("color_versions_data_valid", sql`json_valid(${table.dataJson})`),
]);

export const colorFabricLinks = sqliteTable("color_fabric_links", {
  ownerId: text("owner_id").notNull(), fabricKey: text("fabric_key").notNull(),
  fabric: text("fabric").notNull(), colorId: text("color_id").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.fabricKey, table.colorId] }),
  foreignKey({ columns: [table.ownerId, table.colorId], foreignColumns: [colorLibrary.ownerId, colorLibrary.id] }).onDelete("cascade"),
]);

/** Revision of each fabric's complete set, including an intentionally empty set. */
export const colorFabricRevisions = sqliteTable("color_fabric_revisions", {
  ownerId: text("owner_id").notNull(), fabricKey: text("fabric_key").notNull(),
  revision: integer("revision").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.fabricKey] }),
  check("color_fabric_revisions_valid", sql`${table.revision} >= 1`),
]);

export const colorTables = sqliteTable("color_tables", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(),
  name: text("name").notNull(), client: text("client").notNull().default(""), notes: text("notes").notNull().default(""),
  itemsJson: text("items_json").notNull(), archived: integer("archived").notNull().default(0),
  revision: integer("revision").notNull().default(1), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  index("color_tables_owner_updated").on(table.ownerId, table.updatedAt),
  check("color_tables_revision_valid", sql`${table.revision} >= 1`),
  check("color_tables_items_valid", sql`json_valid(${table.itemsJson})`),
]);

export const colorImportBatches = sqliteTable("color_import_batches", {
  ownerId: text("owner_id").notNull(), batchHash: text("batch_hash").notNull(),
  resultJson: text("result_json").notNull(), createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.batchHash] })]);

/** Operational AP/AR ledger. Never rewrites the legacy ERP snapshots. */
export const financeDocuments = sqliteTable("finance_documents", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), nfKey: text("nf_key").notNull(),
  number: text("number").notNull(), series: text("series").notNull(), direction: text("direction").notNull(),
  companyCnpj: text("company_cnpj").notNull(), companyName: text("company_name").notNull(),
  counterpartyCnpj: text("counterparty_cnpj").notNull(), counterpartyName: text("counterparty_name").notNull(),
  economicGroup: text("economic_group").notNull(), issuedOn: text("issued_on").notNull(), totalCents: integer("total_cents").notNull(),
  status: text("status").notNull().default("draft"), source: text("source").notNull().default("imported_xml"),
  xmlSha256: text("xml_sha256").notNull(), originalXml: text("original_xml").notNull(), draftJson: text("draft_json").notNull(),
  notes: text("notes").notNull().default(""), autoCreatedTitles: integer("auto_created_titles").notNull().default(0),
  searchText: text("search_text").notNull(), revision: integer("revision").notNull().default(1), writeToken: text("write_token").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("finance_documents_owner_id").on(table.ownerId, table.id),
  uniqueIndex("finance_documents_owner_company_direction_nf").on(table.ownerId, table.companyCnpj, table.direction, table.nfKey),
  index("finance_documents_owner_company_date").on(table.ownerId, table.companyCnpj, table.direction, table.issuedOn),
  index("finance_documents_owner_date").on(table.ownerId, table.direction, table.issuedOn),
  check("finance_document_direction_valid", sql`${table.direction} IN ('payable','receivable')`),
  check("finance_document_status_valid", sql`${table.status} IN ('draft','confirmed')`),
  check("finance_document_revision_valid", sql`typeof(${table.revision})='integer' AND ${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("finance_document_amount_valid", sql`typeof(${table.totalCents})='integer' AND ${table.totalCents} BETWEEN 1 AND 9007199254740991`),
  check("finance_document_source_valid", sql`${table.source}='imported_xml' AND json_valid(${table.draftJson})`),
]);

export const financeTitles = sqliteTable("finance_titles", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), direction: text("direction").notNull(),
  counterpartyName: text("counterparty_name").notNull(), counterpartyCnpj: text("counterparty_cnpj").notNull().default(""),
  companyCnpj: text("company_cnpj").notNull().default(""), economicGroup: text("economic_group").notNull(),
  dueOn: text("due_on").notNull(), amountCents: integer("amount_cents").notNull(),
  settledCents: integer("settled_cents").notNull().default(0), balanceCents: integer("balance_cents").notNull(),
  status: text("status").notNull().default("open"), source: text("source").notNull(), documentId: text("document_id"),
  installmentNumber: text("installment_number").notNull().default(""), notes: text("notes").notNull().default(""), searchText: text("search_text").notNull(),
  revision: integer("revision").notNull().default(1), writeToken: text("write_token").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("finance_titles_owner_id").on(table.ownerId, table.id),
  uniqueIndex("finance_titles_document_installment").on(table.ownerId, table.documentId, table.installmentNumber),
  index("finance_titles_owner_due").on(table.ownerId, table.direction, table.dueOn, table.status),
  index("finance_titles_owner_company_due").on(table.ownerId, table.companyCnpj, table.direction, table.dueOn, table.status),
  foreignKey({ columns: [table.ownerId, table.documentId], foreignColumns: [financeDocuments.ownerId, financeDocuments.id] }),
  check("finance_title_direction_valid", sql`${table.direction} IN ('payable','receivable')`),
  check("finance_title_source_valid", sql`${table.source} IN ('manual','imported_xml')`),
  check("finance_title_revision_valid", sql`typeof(${table.revision})='integer' AND ${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("finance_title_money_valid", sql`typeof(${table.amountCents})='integer' AND typeof(${table.settledCents})='integer' AND typeof(${table.balanceCents})='integer' AND ${table.amountCents} BETWEEN 1 AND 9007199254740991 AND ${table.settledCents} BETWEEN 0 AND ${table.amountCents} AND ${table.balanceCents}=${table.amountCents}-${table.settledCents}`),
  check("finance_title_status_valid", sql`(${table.status}='open' AND ${table.settledCents}=0) OR (${table.status}='partial' AND ${table.settledCents}>0 AND ${table.balanceCents}>0) OR (${table.status}='settled' AND ${table.balanceCents}=0) OR ${table.status}='canceled'`),
]);

export const financeEvents = sqliteTable("finance_events", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), entityType: text("entity_type").notNull(), entityId: text("entity_id").notNull(),
  revision: integer("revision").notNull(), action: text("action").notNull(), amountCents: integer("amount_cents").notNull().default(0),
  occurredOn: text("occurred_on").notNull(), detailsJson: text("details_json").notNull(), createdAt: text("created_at").notNull(),
}, table => [
  uniqueIndex("finance_events_entity_revision").on(table.ownerId, table.entityType, table.entityId, table.revision),
  check("finance_event_type_valid", sql`${table.entityType} IN ('title','document')`),
  check("finance_event_details_valid", sql`json_valid(${table.detailsJson})`),
  check("finance_event_money_valid", sql`typeof(${table.amountCents})='integer' AND ${table.amountCents} BETWEEN 0 AND 9007199254740991`),
]);

export const financeRequests = sqliteTable("finance_requests", {
  ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(), action: text("action").notNull(), payloadHash: text("payload_hash").notNull(),
  entityType: text("entity_type").notNull(), entityId: text("entity_id").notNull(), writeToken: text("write_token").notNull(),
  valid: integer("valid").notNull().default(1), createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.requestId] }), check("finance_request_valid", sql`${table.valid}=1`)]);

/** Configuration only: no certificate payload, password, token or connector secret. */
export const fiscalCompanies = sqliteTable("fiscal_companies", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), cnpj: text("cnpj").notNull(),
  legalName: text("legal_name").notNull(), tradeName: text("trade_name").notNull().default(""), state: text("state").notNull(),
  active: integer("active").notNull().default(1), revision: integer("revision").notNull().default(1),
  writeToken: text("write_token").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("fiscal_companies_owner_id").on(table.ownerId, table.id),
  uniqueIndex("fiscal_companies_owner_cnpj").on(table.ownerId, table.cnpj),
  index("fiscal_companies_owner_active").on(table.ownerId, table.active, table.legalName),
  check("fiscal_company_active_valid", sql`${table.active} IN (0,1)`),
  check("fiscal_company_revision_valid", sql`typeof(${table.revision})='integer' AND ${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("fiscal_company_cnpj_length_valid", sql`length(${table.cnpj})=14`),
  check("fiscal_company_state_valid", sql`${table.state} IN ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')`),
]);
export const fiscalCompanyEvents = sqliteTable("fiscal_company_events", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(),
  revision: integer("revision").notNull(), action: text("action").notNull(), detailsJson: text("details_json").notNull(), createdAt: text("created_at").notNull(),
}, table => [
  uniqueIndex("fiscal_company_events_revision").on(table.ownerId, table.companyId, table.revision),
  foreignKey({ columns: [table.ownerId, table.companyId], foreignColumns: [fiscalCompanies.ownerId, fiscalCompanies.id] }),
  check("fiscal_company_event_details_valid", sql`json_valid(${table.detailsJson})`),
]);
export const fiscalRequests = sqliteTable("fiscal_requests", {
  ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(), action: text("action").notNull(), payloadHash: text("payload_hash").notNull(),
  companyId: text("company_id").notNull(), writeToken: text("write_token").notNull(), valid: integer("valid").notNull().default(1), createdAt: text("created_at").notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.requestId] }), check("fiscal_request_valid", sql`${table.valid}=1`)]);

/** PFX, password and private key never enter D1; object_key addresses ciphertext only. */
export const fiscalCertificates = sqliteTable("fiscal_certificates", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(), companyCnpj: text("company_cnpj").notNull(),
  status: text("status").notNull().default("pending"), metadataJson: text("metadata_json").notNull(), objectKey: text("object_key").notNull(),
  pfxSha256: text("pfx_sha256").notNull(), cipherSha256: text("cipher_sha256").notNull(), keyVersion: text("key_version").notNull().default("v1"),
  expectedRevision: integer("expected_revision").notNull(), storageStatus: text("storage_status").notNull().default("pending"),
  consentVersion: text("consent_version").notNull(), consentAt: text("consent_at").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), unlinkedAt: text("unlinked_at"),
}, table => [
  uniqueIndex("fiscal_certificates_owner_id").on(table.ownerId, table.id),
  uniqueIndex("fiscal_certificates_object_key").on(table.objectKey),
  uniqueIndex("fiscal_certificates_one_active").on(table.ownerId, table.companyId).where(sql`${table.status}='active'`),
  index("fiscal_certificates_owner_company").on(table.ownerId, table.companyId, table.status, table.createdAt),
  foreignKey({ columns: [table.ownerId, table.companyId], foreignColumns: [fiscalCompanies.ownerId, fiscalCompanies.id] }),
  check("fiscal_certificate_status_valid", sql`${table.status} IN ('pending','active','replaced','unlinked','failed')`),
  check("fiscal_certificate_storage_valid", sql`${table.storageStatus} IN ('pending','stored','delete_pending','deleted')`),
  check("fiscal_certificate_metadata_valid", sql`json_valid(${table.metadataJson})`),
]);
export const fiscalCertificateRequests = sqliteTable("fiscal_certificate_requests", {
  ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(), action: text("action").notNull(),
  companyId: text("company_id").notNull(), certificateId: text("certificate_id").notNull(), payloadHash: text("payload_hash").notNull(),
  writeToken: text("write_token").notNull(), state: text("state").notNull().default("processing"), valid: integer("valid").notNull().default(1),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.requestId] }),
  check("fiscal_certificate_request_state_valid", sql`${table.state} IN ('processing','completed','failed')`),
  check("fiscal_certificate_request_valid", sql`${table.valid}=1`),
]);
export const fiscalCertificateRateLimits = sqliteTable("fiscal_certificate_rate_limits", {
  ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(), window: integer("window").notNull(), attempts: integer("attempts").notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.companyId] }), check("fiscal_certificate_rate_valid", sql`${table.attempts} BETWEEN 1 AND 5`)]);

/** Connection evidence only. No PFX, password, PEM or encrypted transport payload. */
export const fiscalSefazChecks = sqliteTable("fiscal_sefaz_checks", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(),
  companyId: text("company_id").notNull(), companyRevision: integer("company_revision").notNull(),
  certificateId: text("certificate_id").notNull(), certificateFingerprint: text("certificate_fingerprint").notNull(),
  connectorFingerprint: text("connector_fingerprint").notNull(), configurationVersion: text("configuration_version").notNull(),
  payloadHash: text("payload_hash").notNull(), writeToken: text("write_token").notNull(),
  state: text("state").notNull().default("processing"), resultJson: text("result_json"),
  consentVersion: text("consent_version").notNull(),
  createdAt: text("created_at").notNull(), deadlineAt: text("deadline_at").notNull(),
  nextCheckAt: text("next_check_at").notNull(), completedAt: text("completed_at"),
}, table => [
  uniqueIndex("fiscal_sefaz_checks_owner_request").on(table.ownerId, table.requestId),
  index("fiscal_sefaz_checks_owner_company_date").on(table.ownerId, table.companyId, table.createdAt),
  foreignKey({ columns: [table.ownerId, table.companyId], foreignColumns: [fiscalCompanies.ownerId, fiscalCompanies.id] }),
  foreignKey({ columns: [table.ownerId, table.certificateId], foreignColumns: [fiscalCertificates.ownerId, fiscalCertificates.id] }),
  check("fiscal_sefaz_check_state_valid", sql`${table.state} IN ('processing','completed')`),
  check("fiscal_sefaz_check_result_valid", sql`(${table.state}='processing' AND ${table.resultJson} IS NULL AND ${table.completedAt} IS NULL) OR (${table.state}='completed' AND ${table.resultJson} IS NOT NULL AND json_valid(${table.resultJson}) AND ${table.completedAt} IS NOT NULL)`),
  check("fiscal_sefaz_check_revision_valid", sql`typeof(${table.companyRevision})='integer' AND ${table.companyRevision}>=1`),
]);

/** Durable bootstrap ciphertext only. The recipient private key remains a Sites secret. */
export const fiscalConnectorActivations = sqliteTable("fiscal_connector_activations", {
  ownerId: text("owner_id").primaryKey(), companyId: text("company_id").notNull(), revision: integer("revision").notNull(),
  envelopeJson: text("envelope_json").notNull(), envelopeSha256: text("envelope_sha256").notNull(),
  publicKeyFingerprintSha256: text("public_key_fingerprint_sha256").notNull(), secretVersion: text("secret_version").notNull(),
  envelopeCreatedAt: text("envelope_created_at").notNull(), writeToken: text("write_token").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  foreignKey({ columns: [table.ownerId, table.companyId], foreignColumns: [fiscalCompanies.ownerId, fiscalCompanies.id] }),
  check("fiscal_connector_activation_revision_valid", sql`typeof(${table.revision})='integer' AND ${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("fiscal_connector_activation_envelope_valid", sql`json_valid(${table.envelopeJson}) AND length(CAST(${table.envelopeJson} AS BLOB))<=8192`),
  check("fiscal_connector_activation_hashes_valid", sql`length(${table.envelopeSha256})=64 AND length(${table.publicKeyFingerprintSha256})=64`),
]);

/**
 * Derived cache of the tax amounts stated in each imported NF-e XML (finance_documents.original_xml).
 * Rebuildable at any time: a row is valid only while xml_sha256 and extractor_version match the source.
 */
export const fiscalTaxDocuments = sqliteTable("fiscal_tax_documents", {
  ownerId: text("owner_id").notNull(), documentId: text("document_id").notNull(), companyCnpj: text("company_cnpj").notNull(),
  xmlSha256: text("xml_sha256").notNull(), extractorVersion: integer("extractor_version").notNull(), issuedOn: text("issued_on").notNull(),
  status: text("status").notNull(), errorCode: text("error_code"), flow: text("flow"), purpose: text("purpose"),
  productsCents: integer("products_cents").notNull().default(0), invoiceCents: integer("invoice_cents").notNull().default(0),
  icmsBaseCents: integer("icms_base_cents").notNull().default(0), icmsCents: integer("icms_cents").notNull().default(0),
  icmsStCents: integer("icms_st_cents").notNull().default(0), fcpCents: integer("fcp_cents").notNull().default(0),
  fcpStCents: integer("fcp_st_cents").notNull().default(0), ipiCents: integer("ipi_cents").notNull().default(0),
  ipiDevolCents: integer("ipi_devol_cents").notNull().default(0), pisCents: integer("pis_cents").notNull().default(0),
  cofinsCents: integer("cofins_cents").notNull().default(0), detailJson: text("detail_json").notNull(), extractedAt: text("extracted_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.documentId] }),
  index("fiscal_tax_documents_owner_company_date").on(table.ownerId, table.companyCnpj, table.issuedOn),
  check("fiscal_tax_document_status_valid", sql`(${table.status}='ok' AND ${table.errorCode} IS NULL AND ${table.flow} IN ('saida','entrada') AND ${table.purpose} IN ('1','2','3','4')) OR (${table.status}='error' AND ${table.errorCode} IS NOT NULL)`),
  check("fiscal_tax_document_money_valid", sql`typeof(${table.icmsCents})='integer' AND typeof(${table.icmsStCents})='integer' AND typeof(${table.ipiCents})='integer' AND typeof(${table.pisCents})='integer' AND typeof(${table.cofinsCents})='integer' AND ${table.icmsCents}>=0 AND ${table.icmsStCents}>=0 AND ${table.ipiCents}>=0 AND ${table.pisCents}>=0 AND ${table.cofinsCents}>=0`),
  check("fiscal_tax_document_detail_valid", sql`json_valid(${table.detailJson})`),
]);

/** The company's own criterion of which purchases are PIS/COFINS inputs (by supplier, supplier CFOP or NCM prefix). */
export const fiscalTaxCreditRules = sqliteTable("fiscal_tax_credit_rules", {
  ownerId: text("owner_id").notNull(), companyCnpj: text("company_cnpj").notNull(), kind: text("kind").notNull(), value: text("value").notNull(),
  category: text("category").notNull(), label: text("label").notNull().default(""), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.companyCnpj, table.kind, table.value] }),
  check("fiscal_tax_credit_rule_kind_valid", sql`${table.kind} IN ('supplier','cfop','ncm')`),
  check("fiscal_tax_credit_rule_category_valid", sql`${table.category} IN ('tecido','aviamento','faccao','nao_insumo')`),
  check("fiscal_tax_credit_rule_value_valid", sql`length(${table.value}) BETWEEN 2 AND 14`),
]);

/** Distribuição DF-e: NSU position per company and environment, kept by the ERP (the bridge only enforces the NT wait). */
export const fiscalDfeCursors = sqliteTable("fiscal_dfe_cursors", {
  ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(), environment: text("environment").notNull(),
  lastNsu: text("last_nsu").notNull(), maxNsu: text("max_nsu").notNull().default(""), nextAllowedAt: integer("next_allowed_at").notNull().default(0),
  lastStatus: text("last_status").notNull().default(""), lastMessage: text("last_message").notNull().default(""), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.companyId, table.environment] }),
  check("fiscal_dfe_cursor_environment_valid", sql`${table.environment} IN ('homologation','production')`),
  check("fiscal_dfe_cursor_nsu_valid", sql`length(${table.lastNsu})=15 AND ${table.lastNsu} NOT GLOB '*[^0-9]*'`),
]);
/** One row per consultation attempt: reserved before the bridge call, so a retry never sends twice. */
export const fiscalDfeRequests = sqliteTable("fiscal_dfe_requests", {
  ownerId: text("owner_id").notNull(), requestId: text("request_id").notNull(), companyId: text("company_id").notNull(), environment: text("environment").notNull(),
  fromNsu: text("from_nsu").notNull(), state: text("state").notNull(), outcome: text("outcome"), status: text("status"), message: text("message"),
  documents: integer("documents").notNull().default(0), createdAt: text("created_at").notNull(), completedAt: text("completed_at"),
}, table => [
  primaryKey({ columns: [table.ownerId, table.requestId] }),
  index("fiscal_dfe_requests_company_date").on(table.ownerId, table.companyId, table.createdAt),
  check("fiscal_dfe_request_state_valid", sql`${table.state} IN ('processing','completed','unconfirmed','not_sent')`),
]);
/**
 * Ciência da Operação (210210) sent for a note summarized by the distribution. One row per note and environment;
 * 'sending' is written before the bridge call, so a retry never doubles an event (SEFAZ answers 573 if it did).
 */
export const fiscalDfeManifestations = sqliteTable("fiscal_dfe_manifestations", {
  ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(), environment: text("environment").notNull(), nfKey: text("nf_key").notNull(),
  eventType: text("event_type").notNull(), state: text("state").notNull(), status: text("status"), message: text("message"), protocol: text("protocol"),
  registeredAt: text("registered_at"), requestId: text("request_id").notNull(), attempts: integer("attempts").notNull().default(1),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.companyId, table.environment, table.nfKey, table.eventType] }),
  index("fiscal_dfe_manifestations_state").on(table.ownerId, table.companyId, table.environment, table.state),
  check("fiscal_dfe_manifestation_state_valid", sql`${table.state} IN ('sending','registered','rejected','unknown')`),
  check("fiscal_dfe_manifestation_event_valid", sql`${table.eventType} IN ('210210')`),
]);
/** Documents received from the distribution. The XML itself is in R2 (object_key); only extracted facts live here. */
export const fiscalDfeDocuments = sqliteTable("fiscal_dfe_documents", {
  ownerId: text("owner_id").notNull(), companyId: text("company_id").notNull(), environment: text("environment").notNull(), nsu: text("nsu").notNull(),
  schema: text("schema").notNull(), nfKey: text("nf_key").notNull().default(""), issuerCnpj: text("issuer_cnpj").notNull().default(""),
  issuerName: text("issuer_name").notNull().default(""), issuedAt: text("issued_at").notNull().default(""), operationType: text("operation_type").notNull().default(""),
  totalCents: integer("total_cents"), situation: text("situation").notNull().default(""), complete: integer("complete").notNull().default(0),
  objectKey: text("object_key").notNull(), xmlSha256: text("xml_sha256").notNull(), requestId: text("request_id").notNull(), createdAt: text("created_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.companyId, table.environment, table.nsu] }),
  index("fiscal_dfe_documents_key").on(table.ownerId, table.companyId, table.nfKey),
  index("fiscal_dfe_documents_issued").on(table.ownerId, table.companyId, table.environment, table.issuedAt),
  check("fiscal_dfe_document_schema_valid", sql`${table.schema} IN ('resNFe','procNFe','resEvento','procEventoNFe')`),
  check("fiscal_dfe_document_total_valid", sql`${table.totalCents} IS NULL OR (typeof(${table.totalCents})='integer' AND ${table.totalCents}>=0)`),
]);

/**
 * Cofre de Notas: every fiscal document of a company (NF-e, NFC-e, CT-e, NFS-e), whatever the source (SIEG, upload, DF-e).
 * One row per company and document; the XML lives once in R2 (content-addressed by SHA-256). Values in integer cents.
 */
export const fiscalVaultDocuments = sqliteTable("fiscal_vault_documents", {
  ownerId: text("owner_id").notNull(), id: text("id").notNull(), companyCnpj: text("company_cnpj").notNull(),
  docType: text("doc_type").notNull(), docKey: text("doc_key").notNull(), number: text("number").notNull(), series: text("series").notNull().default(""),
  issuedAt: text("issued_at").notNull(), issuedOn: text("issued_on").notNull(), environment: text("environment").notNull(), flow: text("flow").notNull(),
  issuerDoc: text("issuer_doc").notNull(), issuerName: text("issuer_name").notNull().default(""),
  recipientDoc: text("recipient_doc").notNull().default(""), recipientName: text("recipient_name").notNull().default(""),
  takerDoc: text("taker_doc").notNull().default(""), takerName: text("taker_name").notNull().default(""),
  totalCents: integer("total_cents"), operationType: text("operation_type"), status: text("status").notNull().default("authorized"), cancelledAt: text("cancelled_at"),
  source: text("source").notNull(), objectKey: text("object_key").notNull(), xmlSha256: text("xml_sha256").notNull(), xmlBytes: integer("xml_bytes").notNull(),
  createdBy: text("created_by").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.id] }),
  uniqueIndex("fiscal_vault_documents_unique").on(table.ownerId, table.companyCnpj, table.docType, table.docKey),
  index("fiscal_vault_documents_period").on(table.ownerId, table.companyCnpj, table.issuedOn),
  index("fiscal_vault_documents_type_period").on(table.ownerId, table.companyCnpj, table.docType, table.issuedOn),
  index("fiscal_vault_documents_key").on(table.ownerId, table.docKey),
  check("fiscal_vault_document_type_valid", sql`${table.docType} IN ('nfe','nfce','cte','nfse')`),
  check("fiscal_vault_document_flow_valid", sql`${table.flow} IN ('entrada','saida','terceiro')`),
  check("fiscal_vault_document_status_valid", sql`${table.status} IN ('authorized','cancelled')`),
  check("fiscal_vault_document_env_valid", sql`${table.environment} IN ('production','homologation')`),
  check("fiscal_vault_document_source_valid", sql`${table.source} IN ('sieg','upload','dfe')`),
  check("fiscal_vault_document_total_valid", sql`${table.totalCents} IS NULL OR (typeof(${table.totalCents})='integer' AND ${table.totalCents}>=0)`),
  check("fiscal_vault_document_day_valid", sql`${table.issuedOn} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`),
]);
/** Registered events (cancellation etc.). Kept even when the document has not arrived yet; status is applied when it does. */
export const fiscalVaultEvents = sqliteTable("fiscal_vault_events", {
  ownerId: text("owner_id").notNull(), docType: text("doc_type").notNull(), docKey: text("doc_key").notNull(), eventType: text("event_type").notNull(),
  protocol: text("protocol").notNull(), eventAt: text("event_at").notNull(), source: text("source").notNull(), objectKey: text("object_key").notNull(),
  xmlSha256: text("xml_sha256").notNull(), createdAt: text("created_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.docType, table.docKey, table.eventType, table.protocol] }),
  check("fiscal_vault_event_type_valid", sql`${table.docType} IN ('nfe','cte')`),
]);
/** Capture position per company, source and document type (the "fila de captura"). */
export const fiscalVaultSync = sqliteTable("fiscal_vault_sync", {
  ownerId: text("owner_id").notNull(), companyCnpj: text("company_cnpj").notNull(), source: text("source").notNull(), docType: text("doc_type").notNull(),
  nextDay: text("next_day").notNull(), skip: integer("skip").notNull().default(0), lastRunAt: text("last_run_at"), lastState: text("last_state").notNull().default("idle"),
  lastMessage: text("last_message").notNull().default(""), stored: integer("stored").notNull().default(0), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.companyCnpj, table.source, table.docType] }),
  check("fiscal_vault_sync_state_valid", sql`${table.lastState} IN ('idle','ok','partial','error')`),
  check("fiscal_vault_sync_day_valid", sql`${table.nextDay} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`),
]);
/** History of capture runs and uploads: what arrived, what was new, what was refused and why. */
export const fiscalVaultRuns = sqliteTable("fiscal_vault_runs", {
  ownerId: text("owner_id").notNull(), id: text("id").notNull(), companyCnpj: text("company_cnpj").notNull(), source: text("source").notNull(),
  startedAt: text("started_at").notNull(), finishedAt: text("finished_at"), state: text("state").notNull(), received: integer("received").notNull().default(0),
  stored: integer("stored").notNull().default(0), duplicates: integer("duplicates").notNull().default(0), rejected: integer("rejected").notNull().default(0),
  message: text("message").notNull().default(""), createdBy: text("created_by").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.id] }),
  index("fiscal_vault_runs_company_date").on(table.ownerId, table.companyCnpj, table.startedAt),
  check("fiscal_vault_run_state_valid", sql`${table.state} IN ('running','ok','partial','error')`),
]);

/** Resultado de leitura já calculado para uma posição imutável (carteira concluída, base/seleção de títulos).
 * A chave é o SHA-256 da consulta + ids das posições + filtros + data de referência; o valor nunca fica velho,
 * expires_at só serve para limpeza. Pode ser apagado a qualquer momento: a leitura seguinte recalcula. */
export const readCache = sqliteTable("read_cache", {
  ownerId: text("owner_id").notNull(), cacheKey: text("cache_key").notNull(), namespace: text("namespace").notNull(),
  valueJson: text("value_json").notNull(), createdAt: text("created_at").notNull(), expiresAt: text("expires_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerId, table.cacheKey] }),
]);
