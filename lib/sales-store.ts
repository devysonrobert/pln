import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { CATALOG_LIMITS, normalizeColorKey } from "./catalog-commercial";
import { getCatalog } from "./catalog-store";
import { assertSalesReady, calculateSalesTotals, salesToday, SalesMoneyError } from "./sales-money";
import { isSalesEditable, SALES_STATUS_TRANSITIONS, salesStatusLabel } from "./sales-types";
import type { CustomerInput, CustomerSnapshot, SalesCustomer, SalesDashboard, SalesDocument, SalesDocumentSummary, SalesEvent, SalesKind, SalesLine, SalesLinesPage, SalesPage, SalesStatus, SalesTotals, OrderStatus, DirectSalesLineInput } from "./sales-types";

const MAX_LINES = CATALOG_LIMITS.variations + CATALOG_LIMITS.references;
const CUSTOMER_FIELDS = { name: 200, document: 80, contactName: 200, email: 254, phone: 80, address: 1000, paymentTerms: 1000, notes: 4000 } as const;
const CUSTOMER_SQL: Record<keyof CustomerInput, string> = { name: "name", document: "document", contactName: "contact_name", email: "email", phone: "phone", address: "address", paymentTerms: "payment_terms", notes: "notes" };
const customerColumns = `id, name, document, contact_name AS contactName, email, phone, address, payment_terms AS paymentTerms, notes, archived, revision, created_at AS createdAt, updated_at AS updatedAt`;
const documentColumns = `id, code, kind, title, status, customer_id AS customerId, customer_name AS customerName, customer_snapshot AS customerSnapshotJson,
  source_catalog_id AS sourceCatalogId, source_catalog_name AS sourceCatalogName, source_catalog_revision AS sourceCatalogRevision,
  source_proposal_id AS sourceProposalId, converted_order_id AS convertedOrderId, valid_until AS validUntil, follow_up_on AS followUpOn,
  delivery_on AS deliveryOn, payment_terms AS paymentTerms, notes, discount_bps AS discountBps, shipping_cents AS shippingCents,
  totals_json AS totalsJson, revision, created_at AS createdAt, updated_at AS updatedAt`;
const lineColumns = `id, position, product_id AS productId, reference, name, fabric, sizes, color, quantity, unit_price_cents AS unitPriceCents, notes`;
const activeSql = `((kind = 'proposal' AND status IN ('draft', 'negotiating', 'approved') AND converted_order_id IS NULL) OR (kind = 'order' AND status IN ('confirmed', 'in_production', 'ready')))`;
type CustomerRow = Omit<SalesCustomer, "archived"> & { archived: number };
type DocumentRow = Omit<SalesDocument, "customerSnapshot" | "totals" | "events"> & { customerSnapshotJson: string; totalsJson: string };
type RequestRow = { payloadHash: string; documentId: string };
type FinancialLine = Pick<SalesLine, "id" | "reference" | "color" | "quantity" | "unitPriceCents"> & { notes?: string; productId?: string | null; position?: number };
type ProductSnapshot = Pick<SalesLine, "reference" | "name" | "fabric" | "sizes"> & { id: string; updatedAt: string; notes: string };
type SqlGate = { sql: string; args: (string | number | null)[] };

function db(): D1Database {
  if (!env.DB) throw new CatalogError("O espaço comercial está sendo preparado. Tente novamente em instantes.", 503);
  return env.DB;
}
const timestamp = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const conflict = () => new CatalogError("Este registro mudou durante a edição. Suas alterações não foram gravadas; carregue a versão atual antes de continuar.", 409);
function object(raw: unknown, label = "os dados"): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CatalogError(`Revise ${label}: envie um objeto válido.`);
  return raw as Record<string, unknown>;
}
function text(raw: unknown, label: string, max: number, required = false): string {
  if (raw === undefined || raw === null) {
    if (required) throw new CatalogError(`Informe ${label}.`);
    return "";
  }
  if (typeof raw !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const clean = raw.trim();
  if (required && !clean) throw new CatalogError(`Informe ${label}.`);
  if (clean.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(clean)) throw new CatalogError(`Revise ${label}: use até ${max} caracteres válidos.`);
  return clean;
}
function identifier(raw: unknown): string { return text(raw, "o identificador", 128, true); }
function integer(raw: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < min || raw > max) throw new CatalogError(`Revise ${label}: informe um número inteiro de ${min} a ${max}.`);
  return raw;
}
function revision(raw: unknown): number { return integer(raw, "a revisão do registro", 1, Number.MAX_SAFE_INTEGER - 1); }
function date(raw: unknown, label: string): string {
  const value = text(raw, label, 10);
  if (!value) return "";
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new CatalogError(`Revise ${label}: informe uma data válida no formato AAAA-MM-DD.`);
  return value;
}
function pages(query: { page?: unknown; pageSize?: unknown }, defaultSize = 25) {
  const read = (value: unknown, fallback: number, maximum: number) => {
    if (value === undefined || value === null || value === "") return fallback;
    const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return integer(number, "a paginação", 1, maximum);
  };
  return { page: read(query.page, 1, 100_000), pageSize: read(query.pageSize, defaultSize, 100) };
}
function money<T>(run: () => T): T {
  try { return run(); } catch (error) { if (error instanceof SalesMoneyError) throw new CatalogError(error.message); throw error; }
}
function totals(lines: readonly FinancialLine[], discount = 0, shipping = 0): SalesTotals { return money(() => calculateSalesTotals(lines, discount, shipping)); }
function ready(value: SalesTotals): void { money(() => assertSalesReady(value)); }
function asCustomer(row: CustomerRow): SalesCustomer { return { ...row, archived: !!row.archived }; }
function snapshot(customer: SalesCustomer): CustomerSnapshot {
  return Object.fromEntries(Object.keys(CUSTOMER_FIELDS).map(key => [key, customer[key as keyof CustomerInput]])) as unknown as CustomerSnapshot;
}
function asSummary(row: DocumentRow): SalesDocumentSummary {
  const { customerSnapshotJson: _snapshot, totalsJson, paymentTerms: _payment, notes: _notes, discountBps: _discount, shippingCents: _shipping, ...summary } = row;
  return { ...summary, totals: JSON.parse(totalsJson) as SalesTotals };
}
function asDocument(row: DocumentRow, events: SalesEvent[]): SalesDocument {
  return { ...asSummary(row), customerSnapshot: JSON.parse(row.customerSnapshotJson) as CustomerSnapshot, paymentTerms: row.paymentTerms,
    notes: row.notes, discountBps: row.discountBps, shippingCents: row.shippingCents, events };
}
async function commit(statements: D1PreparedStatement[]): Promise<void> {
  try { await db().batch(statements); }
  catch (error) {
    if (error instanceof Error && /sales_(customer_revision_valid|document_revision_valid|request_commit_valid)|UNIQUE constraint failed: sales_(events|requests|documents)/i.test(error.message)) throw conflict();
    throw error;
  }
}

export async function getSalesCustomer(ownerId: string, rawId: unknown): Promise<SalesCustomer> {
  const row = await db().prepare(`SELECT ${customerColumns} FROM sales_customers WHERE owner_id = ? AND id = ?`).bind(ownerId, identifier(rawId)).first<CustomerRow>();
  if (!row) throw new CatalogError("Cliente não encontrado.", 404);
  return asCustomer(row);
}
export async function listSalesCustomers(ownerId: string, query: { q?: unknown; archived?: unknown; page?: unknown; pageSize?: unknown } = {}): Promise<SalesPage<SalesCustomer>> {
  const { page, pageSize } = pages(query);
  const q = text(query.q, "a busca", 250);
  if (query.archived !== undefined && !["all", "true", "false", ""].includes(String(query.archived))) throw new CatalogError("Filtro de clientes inválido.");
  const where = ["owner_id = ?"], args: (string | number)[] = [ownerId];
  if (query.archived !== "all") { where.push("archived = ?"); args.push(query.archived === "true" ? 1 : 0); }
  if (q) { where.push("(instr(lower(name), lower(?)) > 0 OR instr(lower(document), lower(?)) > 0 OR instr(lower(contact_name), lower(?)) > 0)"); args.push(q, q, q); }
  const condition = where.join(" AND ");
  const count = await db().prepare(`SELECT COUNT(*) AS total FROM sales_customers WHERE ${condition}`).bind(...args).first<{ total: number }>();
  const result = await db().prepare(`SELECT ${customerColumns} FROM sales_customers WHERE ${condition} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, (page - 1) * pageSize).all<CustomerRow>();
  return { items: result.results.map(asCustomer), total: Number(count?.total || 0), page, pageSize };
}
function cleanCustomer(input: Record<string, unknown>, partial = false): Partial<CustomerSnapshot> {
  const clean: Partial<CustomerSnapshot> = {};
  for (const key of Object.keys(CUSTOMER_FIELDS) as (keyof CustomerInput)[]) {
    if (!partial || input[key] !== undefined) clean[key] = text(input[key], key === "name" ? "o nome do cliente" : key, CUSTOMER_FIELDS[key], key === "name");
  }
  if (clean.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email) || /[\r\n]/.test(clean.email))) throw new CatalogError("Informe um e-mail válido ou deixe o campo vazio.");
  return clean;
}
export async function createSalesCustomer(ownerId: string, raw: unknown): Promise<SalesCustomer> {
  const clean = cleanCustomer(object(raw)) as CustomerSnapshot;
  const id = uuid(), now = timestamp();
  await db().prepare(`INSERT INTO sales_customers (id, owner_id, name, document, contact_name, email, phone, address, payment_terms, notes, archived, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`).bind(id, ownerId, clean.name, clean.document, clean.contactName, clean.email, clean.phone, clean.address, clean.paymentTerms, clean.notes, now, now).run();
  return getSalesCustomer(ownerId, id);
}
export async function updateSalesCustomer(ownerId: string, rawId: unknown, raw: unknown): Promise<SalesCustomer> {
  const id = identifier(rawId), input = object(raw), expected = revision(input.expectedRevision);
  const current = await getSalesCustomer(ownerId, id);
  if (current.revision !== expected) throw conflict();
  const clean = cleanCustomer(input, true);
  const fields = Object.entries(clean).map(([key]) => `${CUSTOMER_SQL[key as keyof CustomerInput]} = ?`);
  const values: (string | number)[] = Object.values(clean);
  if (input.archived !== undefined) {
    if (typeof input.archived !== "boolean") throw new CatalogError("Informe se o cliente deve ser arquivado.");
    fields.push("archived = ?"); values.push(input.archived ? 1 : 0);
  }
  if (!fields.length) throw new CatalogError("Informe pelo menos um campo para atualizar.");
  await commit([db().prepare(`UPDATE sales_customers SET ${fields.join(", ")}, revision = CASE WHEN revision = ? THEN revision + 1 ELSE -1 END, updated_at = ? WHERE owner_id = ? AND id = ?`)
    .bind(...values, expected, timestamp(), ownerId, id)]);
  return getSalesCustomer(ownerId, id);
}

async function documentRow(ownerId: string, rawId: unknown): Promise<DocumentRow> {
  const row = await db().prepare(`SELECT ${documentColumns} FROM sales_documents WHERE owner_id = ? AND id = ?`).bind(ownerId, identifier(rawId)).first<DocumentRow>();
  if (!row) throw new CatalogError("Documento comercial não encontrado.", 404);
  return row;
}
export async function getSalesDocument(ownerId: string, rawId: unknown, attempt = 0): Promise<SalesDocument> {
  const row = await documentRow(ownerId, rawId);
  const events = await db().prepare(`SELECT id, action, label, from_status AS fromStatus, to_status AS toStatus, revision, created_at AS createdAt FROM sales_events WHERE owner_id = ? AND document_id = ? ORDER BY revision DESC`).bind(ownerId, row.id).all<SalesEvent>();
  const current = await db().prepare("SELECT revision FROM sales_documents WHERE owner_id = ? AND id = ?").bind(ownerId, row.id).first<{ revision: number }>();
  if (!current || current.revision !== row.revision) {
    if (attempt < 2) return getSalesDocument(ownerId, rawId, attempt + 1);
    throw conflict();
  }
  return asDocument(row, events.results);
}
export async function listSalesDocuments(ownerId: string, query: { kind?: unknown; q?: unknown; status?: unknown; followUp?: unknown; page?: unknown; pageSize?: unknown } = {}): Promise<SalesPage<SalesDocumentSummary>> {
  const { page, pageSize } = pages(query);
  const where = ["owner_id = ?"], args: (string | number)[] = [ownerId];
  if (query.kind !== undefined && query.kind !== "") {
    if (!["proposal", "order"].includes(String(query.kind))) throw new CatalogError("Tipo de documento inválido.");
    where.push("kind = ?"); args.push(String(query.kind));
  }
  const status = text(query.status, "o status", 30);
  if (status) {
    const allowed = [...Object.keys(SALES_STATUS_TRANSITIONS.proposal), ...Object.keys(SALES_STATUS_TRANSITIONS.order)];
    if (!allowed.includes(status)) throw new CatalogError("Status comercial inválido.");
    where.push("status = ?"); args.push(status);
  }
  const q = text(query.q, "a busca", 250);
  if (q) { where.push("(instr(lower(title), lower(?)) > 0 OR instr(lower(code), lower(?)) > 0 OR instr(lower(customer_name), lower(?)) > 0)"); args.push(q, q, q); }
  if (query.followUp !== undefined && query.followUp !== "") {
    if (query.followUp !== "due") throw new CatalogError("Filtro de acompanhamento inválido.");
    where.push(`follow_up_on <> '' AND follow_up_on <= ? AND ${activeSql}`); args.push(salesToday());
  }
  const condition = where.join(" AND ");
  const count = await db().prepare(`SELECT COUNT(*) AS total FROM sales_documents WHERE ${condition}`).bind(...args).first<{ total: number }>();
  const result = await db().prepare(`SELECT ${documentColumns} FROM sales_documents WHERE ${condition} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, (page - 1) * pageSize).all<DocumentRow>();
  return { items: result.results.map(asSummary), total: Number(count?.total || 0), page, pageSize };
}
/** Financial actions never load up to 10,000 long descriptions/notes into the worker. */
async function allLines(ownerId: string, documentId: string): Promise<FinancialLine[]> {
  const rows = await db().prepare(`SELECT id, product_id AS productId, position, reference, color, quantity, unit_price_cents AS unitPriceCents FROM sales_lines WHERE owner_id = ? AND document_id = ? ORDER BY position LIMIT ?`).bind(ownerId, documentId, MAX_LINES + 1).all<FinancialLine>();
  if (rows.results.length > MAX_LINES) throw new CatalogError("O documento excede a capacidade comercial. Revise a seleção antes de continuar.", 409);
  return rows.results;
}
export async function getSalesLines(ownerId: string, rawId: unknown, query: { page?: unknown; pageSize?: unknown; revision?: unknown; q?: unknown; pending?: unknown } = {}): Promise<SalesLinesPage> {
  const doc = await documentRow(ownerId, rawId), { page, pageSize } = pages(query, 50);
  if (query.revision !== undefined && query.revision !== "") {
    const expected = typeof query.revision === "string" && /^\d+$/.test(query.revision) ? Number(query.revision) : query.revision;
    if (revision(expected) !== doc.revision) throw conflict();
  }
  const where = ["owner_id = ?", "document_id = ?"], args: (string | number)[] = [ownerId, doc.id];
  const q = text(query.q, "a busca de itens", 250);
  if (q) { where.push("(instr(lower(reference), lower(?)) > 0 OR instr(lower(name), lower(?)) > 0 OR instr(lower(color), lower(?)) > 0)"); args.push(q, q, q); }
  if (query.pending !== undefined && query.pending !== "") {
    if (!["true", "false"].includes(String(query.pending))) throw new CatalogError("Filtro de pendências inválido.");
    if (query.pending === "true") where.push("(trim(color) = '' OR quantity IS NULL OR unit_price_cents IS NULL)");
  }
  const condition = where.join(" AND ");
  const count = await db().prepare(`SELECT COUNT(*) AS total FROM sales_lines WHERE ${condition}`).bind(...args).first<{ total: number }>();
  const result = await db().prepare(`SELECT ${lineColumns} FROM sales_lines WHERE ${condition} ORDER BY position LIMIT ? OFFSET ?`).bind(...args, pageSize, (page - 1) * pageSize).all<SalesLine>();
  const productIds = [...new Set(result.results.flatMap(line => line.productId ? [line.productId] : []))];
  const media = productIds.length ? await db().prepare(`SELECT p.id, p.reference, p.name, p.colors AS availableColors,
    (SELECT ph.id FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id
      ORDER BY CASE ph.view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, ph.created_at, ph.id LIMIT 1) AS coverId
    FROM products p WHERE p.owner_id = ? AND p.id IN (SELECT value FROM json_each(?))`).bind(ownerId, JSON.stringify(productIds)).all<{ id: string; reference: string; name: string; availableColors: string; coverId: string | null }>() : { results: [] };
  const byProduct = new Map(media.results.map(product => [product.id, product]));
  const items = result.results.map(line => {
    const currentProduct = line.productId ? byProduct.get(line.productId) : undefined;
    const product = currentProduct?.reference === line.reference && currentProduct?.name === line.name ? currentProduct : undefined;
    return { ...line, coverUrl: product?.coverId ? `/api/photos/${encodeURIComponent(product.coverId)}` : null, availableColors: product?.availableColors || "" };
  });
  const current = await documentRow(ownerId, doc.id);
  if (current.revision !== doc.revision) throw conflict();
  return { items, total: Number(count?.total || 0), page, pageSize, revision: doc.revision };
}
async function requestRecord(ownerId: string, requestId: string): Promise<RequestRow | null> {
  return db().prepare("SELECT payload_hash AS payloadHash, document_id AS documentId FROM sales_requests WHERE owner_id = ? AND request_id = ?").bind(ownerId, requestId).first<RequestRow>();
}
async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}
function documentCode(kind: SalesKind, id: string): string { return `${kind === "proposal" ? "PR" : "PD"}-${id.replace(/-/g, "").slice(0, 16).toUpperCase()}`; }
function eventStatement(ownerId: string, docId: string, action: string, label: string, from: string, to: string, rev: number, now: string, gate: string, args: (string | number | null)[]) {
  return db().prepare(`INSERT INTO sales_events (id, owner_id, document_id, action, label, from_status, to_status, revision, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${gate}`)
    .bind(uuid(), ownerId, docId, action, label, from, to, rev, now, ...args);
}
function lineInsertStatements(ownerId: string, docId: string, lines: SalesLine[], gate: string, args: (string | number | null)[]): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  let bytes = 0;
  for (let start = 0; start < lines.length; start += 64) {
    const content = JSON.stringify(lines.slice(start, start + 64));
    bytes += new TextEncoder().encode(content).byteLength;
    if (bytes > 16 * 1024 * 1024) throw new CatalogError("A seleção comercial excede 16 MiB de informações. Divida o catálogo ou reduza as observações antes de salvar o documento; nenhuma linha foi gravada.", 413);
    statements.push(db().prepare(`INSERT INTO sales_lines (id, owner_id, document_id, position, product_id, reference, name, fabric, sizes, color, quantity, unit_price_cents, notes)
      SELECT json_extract(value, '$.id'), ?, ?, json_extract(value, '$.position'), json_extract(value, '$.productId'), json_extract(value, '$.reference'),
        json_extract(value, '$.name'), json_extract(value, '$.fabric'), json_extract(value, '$.sizes'), json_extract(value, '$.color'),
        json_extract(value, '$.quantity'), json_extract(value, '$.unitPriceCents'), json_extract(value, '$.notes') FROM json_each(?) WHERE ${gate}`)
      .bind(ownerId, docId, content, ...args));
  }
  return statements;
}
function cleanDirectLines(raw: unknown, maximum = MAX_LINES): DirectSalesLineInput[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > maximum) throw new CatalogError(`Selecione de 1 a ${maximum.toLocaleString("pt-BR")} linhas de referências para salvar o documento.`);
  return raw.map(value => {
    const row = object(value, "o item comercial"), color = text(row.color, "a cor", 200);
    if (/[\r\n\t]/.test(color)) throw new CatalogError("Informe uma única cor por linha.");
    return { productId: identifier(row.productId),
      ...(row.expectedReference !== undefined ? { expectedReference: text(row.expectedReference, "a referência esperada", 80, true) } : {}),
      ...(row.expectedProductUpdatedAt !== undefined ? { expectedProductUpdatedAt: text(row.expectedProductUpdatedAt, "a versão da referência", 64, true) } : {}),
      color, quantity: row.quantity == null ? null : integer(row.quantity, "a quantidade", 1),
      unitPriceCents: row.unitPriceCents == null ? null : integer(row.unitPriceCents, "o preço em centavos"), notes: text(row.notes, "as observações do item", 4000) };
  });
}
function validateLineSelection(lines: readonly FinancialLine[]): void {
  if (!lines.length || lines.length > MAX_LINES) throw new CatalogError("A seleção deve conter pelo menos uma linha e até 10.200 linhas comerciais.");
  const references = new Set<string>(), colors = new Set<string>();
  let colored = 0;
  for (const line of lines) {
    references.add(line.reference);
    const color = normalizeColorKey(line.color), key = `${line.reference}\u0000${color}`;
    if (colors.has(key)) throw new CatalogError(color ? `A cor ${line.color} está repetida na referência ${line.reference}. Preserve uma linha por cor.` : `A referência ${line.reference} já tem uma linha sem cor. Preencha a cor antes de adicionar outra.`);
    colors.add(key); if (color) colored++;
  }
  if (references.size > CATALOG_LIMITS.references) throw new CatalogError("Cada documento aceita até 200 referências distintas.");
  if (colored > CATALOG_LIMITS.variations) throw new CatalogError("A seleção excede 10.000 variações de cor. Nenhuma linha foi gravada.");
}
function productGate(ownerId: string, products: ProductSnapshot[]): SqlGate {
  const unique = [...new Map(products.map(product => [product.id, product])).values()];
  if (!unique.length) return { sql: "1 = 1", args: [] };
  const metadata = JSON.stringify(unique.map(product => ({ id: product.id, reference: product.reference, updatedAt: product.updatedAt, name: product.name, fabric: product.fabric, sizes: product.sizes, notes: product.notes })));
  return { sql: `(SELECT COUNT(*) FROM json_each(?) item JOIN products p ON p.id = json_extract(item.value, '$.id') AND p.owner_id = ?
    WHERE p.reference = json_extract(item.value, '$.reference') AND p.updated_at = json_extract(item.value, '$.updatedAt')
      AND p.name = json_extract(item.value, '$.name') AND p.fabric = json_extract(item.value, '$.fabric')
      AND p.sizes = json_extract(item.value, '$.sizes') AND p.notes = json_extract(item.value, '$.notes')) = ?`, args: [metadata, ownerId, unique.length] };
}
async function directLines(ownerId: string, input: DirectSalesLineInput[], startPosition = 0): Promise<{ lines: SalesLine[]; gate: SqlGate }> {
  const ids = [...new Set(input.map(line => line.productId))];
  if (ids.length > CATALOG_LIMITS.references) throw new CatalogError("Cada documento aceita até 200 referências distintas.");
  const products = await db().prepare(`SELECT id, reference, name, fabric, sizes, notes, updated_at AS updatedAt FROM products WHERE owner_id = ? AND id IN (SELECT value FROM json_each(?))`)
    .bind(ownerId, JSON.stringify(ids)).all<ProductSnapshot>();
  const byId = new Map(products.results.map(product => [product.id, product]));
  const lines = input.map((line, index) => {
    const product = byId.get(line.productId);
    if (!product) throw new CatalogError("Uma referência selecionada não está mais disponível no seu acervo. Revise a seleção.", 404);
    if ((line.expectedReference !== undefined && product.reference !== line.expectedReference) || (line.expectedProductUpdatedAt !== undefined && product.updatedAt !== line.expectedProductUpdatedAt)) throw conflict();
    return { id: uuid(), position: startPosition + index, productId: product.id, reference: product.reference, name: product.name, fabric: product.fabric, sizes: product.sizes,
      color: line.color || "", quantity: line.quantity ?? null, unitPriceCents: line.unitPriceCents ?? null, notes: line.notes || "" };
  });
  return { lines, gate: productGate(ownerId, products.results) };
}
function freeCustomer(name: string): CustomerSnapshot {
  return { name, document: "", contactName: "", email: "", phone: "", address: "", paymentTerms: "", notes: "" };
}
export async function createSalesProposal(ownerId: string, raw: unknown): Promise<SalesDocument> {
  const input = object(raw);
  if (input.kind !== undefined && input.kind !== "proposal") throw new CatalogError("Use a criação de pedido para este tipo de documento.");
  return createSalesDocument(ownerId, input);
}

/** Creates an independent order or a draft proposal; never creates a receivable. */
export async function createSalesDocument(ownerId: string, raw: unknown): Promise<SalesDocument> {
  const input = object(raw), requestId = identifier(input.requestId), direct = input.lines !== undefined;
  const kind = input.kind === undefined ? "proposal" : input.kind;
  if (kind !== "proposal" && kind !== "order") throw new CatalogError("Informe um tipo de documento comercial válido.");
  const isOrder = kind === "order", status = isOrder ? "confirmed" : "draft";
  if (isOrder && !direct) throw new CatalogError("Selecione os itens do pedido ou importe a planilha preenchida.");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) throw new CatalogError("A identidade da tentativa é inválida. Inicie um novo atendimento.");
  if (direct && (input.catalogId !== undefined || input.catalogRevision !== undefined)) throw new CatalogError("Selecione os itens diretamente ou use o catálogo de origem; não envie os dois modos juntos.");
  const clean = { requestId, catalogId: direct ? null : identifier(input.catalogId), catalogRevision: direct ? null : integer(input.catalogRevision, "a revisão do catálogo"),
    customerId: input.customerId === undefined || input.customerId === null || input.customerId === "" ? "" : identifier(input.customerId), customerName: text(input.customerName, "o nome do cliente", 200),
    title: text(input.title, "o título", 200), validUntil: isOrder ? "" : date(input.validUntil, "a validade"),
    followUpOn: date(input.followUpOn, "o próximo contato"), deliveryOn: date(input.deliveryOn, "a entrega"),
    paymentTerms: input.paymentTerms === undefined ? undefined : text(input.paymentTerms, "as condições de pagamento", 1000), notes: text(input.notes, "as observações", 4000),
    discountBps: input.discountBps === undefined ? 0 : integer(input.discountBps, "o desconto", 0, 10_000), shippingCents: input.shippingCents === undefined ? 0 : integer(input.shippingCents, "o frete"),
    lines: direct ? cleanDirectLines(input.lines) : undefined };
  if (!clean.customerId && !clean.customerName) throw new CatalogError("Informe o nome do cliente.");
  // Preserve idempotency identities issued by older catalog-based clients.
  const legacyIdentity = !direct && !clean.customerName && clean.customerId && clean.title && input.discountBps === undefined && input.shippingCents === undefined;
  const hash = await digest(JSON.stringify(legacyIdentity ? { requestId, catalogId: clean.catalogId, catalogRevision: clean.catalogRevision, customerId: clean.customerId,
    title: clean.title, validUntil: clean.validUntil, followUpOn: clean.followUpOn, deliveryOn: clean.deliveryOn, paymentTerms: clean.paymentTerms, notes: clean.notes } : isOrder ? { kind, ...clean } : clean));
  const previous = await requestRecord(ownerId, requestId);
  if (previous) {
    if (previous.payloadHash !== hash) throw new CatalogError("Esta tentativa já corresponde a outros dados. Abra o documento criado ou inicie uma nova tentativa.", 409);
    return getSalesDocument(ownerId, previous.documentId);
  }
  const customer = clean.customerId ? await getSalesCustomer(ownerId, clean.customerId) : null;
  if (customer?.archived) throw new CatalogError("Reative o cliente antes de criar um novo documento.", 409);
  if (customer && clean.customerName && clean.customerName !== customer.name) throw new CatalogError("O nome informado difere do cliente selecionado. Use apenas o nome para um atendimento avulso.");
  const customerSnapshot = customer ? snapshot(customer) : freeCustomer(clean.customerName);
  const sourceClauses: string[] = [], sourceArgs: (string | number | null)[] = [];
  if (customer) { sourceClauses.push("EXISTS (SELECT 1 FROM sales_customers WHERE owner_id = ? AND id = ? AND revision = ? AND archived = 0)"); sourceArgs.push(ownerId, customer.id, customer.revision); }
  let lines: SalesLine[], catalogName = "";
  if (direct) {
    const prepared = await directLines(ownerId, clean.lines!); lines = prepared.lines;
    sourceClauses.push(prepared.gate.sql); sourceArgs.push(...prepared.gate.args);
  } else {
    const catalog = await getCatalog(ownerId, clean.catalogId!);
    if ((catalog.revision ?? 0) !== clean.catalogRevision) throw conflict();
    if (!catalog.items.length || catalog.items.length > CATALOG_LIMITS.references || catalog.items.length !== catalog.itemCount) throw new CatalogError("Revise o catálogo: selecione de 1 a 200 referências para criar a proposta.");
    const variationCount = catalog.items.reduce((sum, item) => sum + (item.variations?.length || 0), 0);
    if (variationCount > CATALOG_LIMITS.variations) throw new CatalogError("O catálogo excede 10.000 variações. Nenhuma linha foi importada.");
    lines = [];
    for (const product of catalog.items) {
      const variations = product.variations?.length ? product.variations : [{ color: "", quantity: null, notes: "" }];
      for (const variation of variations) lines.push({ id: uuid(), position: lines.length, productId: product.id, reference: product.reference, name: product.name,
        fabric: product.fabric, sizes: product.sizes, color: variation.color, quantity: variation.quantity, unitPriceCents: null, notes: variation.notes });
    }
    catalogName = catalog.name;
    const masters = productGate(ownerId, catalog.items);
    sourceClauses.push("EXISTS (SELECT 1 FROM catalogs WHERE owner_id = ? AND id = ? AND revision = ?)", masters.sql);
    sourceArgs.push(ownerId, catalog.id, clean.catalogRevision, ...masters.args);
  }
  validateLineSelection(lines);
  const calculated = totals(lines, clean.discountBps, clean.shippingCents), id = uuid(), now = timestamp(), token = uuid();
  if (isOrder && (calculated.missingColorCount || calculated.missingQuantityCount || calculated.missingPriceCount || calculated.totalCents === null)) {
    throw new CatalogError("Informe a cor, a quantidade e o preço de todos os itens antes de confirmar o pedido.");
  }
  const sourceGate = sourceClauses.length ? sourceClauses.join(" AND ") : "1 = 1";
  const gate = "EXISTS (SELECT 1 FROM sales_requests WHERE owner_id = ? AND request_id = ? AND document_id = ? AND payload_hash = ?)";
  const gateArgs = [ownerId, requestId, id, hash];
  const statements = [
    db().prepare("INSERT INTO sales_requests (owner_id, request_id, payload_hash, document_id, valid, created_at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(owner_id, request_id) DO NOTHING").bind(ownerId, requestId, hash, id, now),
    db().prepare(`UPDATE sales_requests SET valid = CASE WHEN payload_hash = ? AND (document_id <> ? OR (${sourceGate})) THEN 1 ELSE 0 END WHERE owner_id = ? AND request_id = ?`)
      .bind(hash, id, ...sourceArgs, ownerId, requestId),
    db().prepare(`INSERT INTO sales_documents (id, owner_id, code, kind, title, status, customer_id, customer_name, customer_snapshot,
      source_catalog_id, source_catalog_name, source_catalog_revision, payment_terms, notes, valid_until, follow_up_on, delivery_on, discount_bps, shipping_cents, totals_json, revision, write_token, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ? WHERE ${gate}`)
      .bind(id, ownerId, documentCode(kind, id), kind, clean.title || `${isOrder ? "Pedido" : "Atendimento"} · ${customerSnapshot.name}`.slice(0, 200), status, customer?.id || "", customerSnapshot.name, JSON.stringify(customerSnapshot), clean.catalogId, catalogName, clean.catalogRevision,
        clean.paymentTerms ?? customerSnapshot.paymentTerms, clean.notes, clean.validUntil, clean.followUpOn, clean.deliveryOn, clean.discountBps, clean.shippingCents, JSON.stringify(calculated), token, now, now, ...gateArgs),
    ...lineInsertStatements(ownerId, id, lines, gate, gateArgs),
    eventStatement(ownerId, id, "created", isOrder ? "Pedido criado diretamente após revisão dos itens." : direct ? "Proposta criada diretamente no atendimento." : `Proposta criada a partir de ${catalogName}.`, "", status, 1, now, gate, gateArgs),
  ];
  await commit(statements);
  const result = await requestRecord(ownerId, requestId);
  if (!result || result.payloadHash !== hash) throw conflict();
  return getSalesDocument(ownerId, result.documentId);
}

function editable(doc: Pick<SalesDocumentSummary, "kind" | "status" | "revision">, expected: number): void {
  if (doc.revision !== expected) throw conflict();
  if (!isSalesEditable(doc)) throw new CatalogError("Somente propostas em rascunho ou negociação podem ter seus dados comerciais editados.", 409);
}
function writeGate(ownerId: string, docId: string, token: string) {
  return { sql: "EXISTS (SELECT 1 FROM sales_documents WHERE owner_id = ? AND id = ? AND write_token = ?)", args: [ownerId, docId, token] };
}
function updateStatement(ownerId: string, doc: DocumentRow, expected: number, token: string, now: string, fields: string[], values: (string | number | null)[], source: SqlGate = { sql: "1 = 1", args: [] }) {
  return db().prepare(`UPDATE sales_documents SET ${fields.length ? fields.join(", ") + ", " : ""}
    revision = CASE WHEN revision = ? AND status = ? AND kind = ? AND converted_order_id IS ? AND (${source.sql}) THEN revision + 1 ELSE -1 END,
    write_token = ?, updated_at = ? WHERE owner_id = ? AND id = ?`)
    .bind(...values, expected, doc.status, doc.kind, doc.convertedOrderId, ...source.args, token, now, ownerId, doc.id);
}
export async function updateSalesDocument(ownerId: string, rawId: unknown, raw: unknown): Promise<SalesDocument> {
  const input = object(raw), expected = revision(input.expectedRevision), doc = await documentRow(ownerId, rawId);
  if (doc.revision !== expected) throw conflict();
  const scheduleOnly = doc.kind === "order";
  if (scheduleOnly) {
    if (!["confirmed", "in_production", "ready"].includes(doc.status)) throw new CatalogError("A agenda de pedidos concluídos ou cancelados não pode ser alterada.", 409);
    if (Object.keys(input).some(key => !["expectedRevision", "followUpOn", "deliveryOn"].includes(key))) throw new CatalogError("Pedidos permitem atualizar apenas o próximo contato e a previsão de entrega. Os dados comerciais permanecem registrados.", 409);
  } else editable(doc, expected);
  const fields: string[] = [], values: (string | number | null)[] = [];
  const add = (column: string, value: string | number) => { fields.push(`${column} = ?`); values.push(value); };
  if (input.title !== undefined) add("title", text(input.title, "o título", 200, true));
  if (input.customerName !== undefined) {
    const name = text(input.customerName, "o nome do cliente", 200, true);
    if (name !== doc.customerName) {
      add("customer_name", name); add("customer_id", ""); add("customer_snapshot", JSON.stringify(freeCustomer(name)));
    } else add("customer_name", name);
  }
  for (const [key, column, label] of [["validUntil", "valid_until", "a validade"], ["followUpOn", "follow_up_on", "o próximo contato"], ["deliveryOn", "delivery_on", "a entrega"]]) {
    if (input[key] !== undefined) add(column, date(input[key], label));
  }
  if (input.paymentTerms !== undefined) add("payment_terms", text(input.paymentTerms, "as condições de pagamento", 1000));
  if (input.notes !== undefined) add("notes", text(input.notes, "as observações", 4000));
  const discount = input.discountBps === undefined ? doc.discountBps : integer(input.discountBps, "o desconto", 0, 10_000);
  const shipping = input.shippingCents === undefined ? doc.shippingCents : integer(input.shippingCents, "o frete");
  if (input.discountBps !== undefined) add("discount_bps", discount);
  if (input.shippingCents !== undefined) add("shipping_cents", shipping);
  if (!fields.length) throw new CatalogError("Informe pelo menos um campo para atualizar.");
  if (!scheduleOnly) {
    const calculated = totals(await allLines(ownerId, doc.id), discount, shipping);
    if (doc.status === "negotiating") ready(calculated);
    add("totals_json", JSON.stringify(calculated));
  }
  const token = uuid(), now = timestamp(), gate = writeGate(ownerId, doc.id, token);
  await commit([updateStatement(ownerId, doc, expected, token, now, fields, values), eventStatement(ownerId, doc.id, scheduleOnly ? "schedule_updated" : "updated", scheduleOnly ? "Agenda do pedido atualizada." : "Condições comerciais atualizadas.", doc.status, doc.status, expected + 1, now, gate.sql, gate.args)]);
  return getSalesDocument(ownerId, doc.id);
}
export async function updateSalesLines(ownerId: string, rawId: unknown, raw: unknown): Promise<SalesDocument> {
  const input = object(raw), expected = revision(input.expectedRevision), doc = await documentRow(ownerId, rawId);
  editable(doc, expected);
  const explicit = ["lines", "addLines", "removeIds"].some(key => input[key] !== undefined);
  if (explicit === (input.priceScope !== undefined)) throw new CatalogError("Escolha editar os itens ou aplicar um preço em lote.");
  const original = await allLines(ownerId, doc.id), byId = new Map(original.map(line => [line.id, line])), changed = new Set<string>(), removed = new Set<string>();
  let lines = original, added: SalesLine[] = [], source: SqlGate = { sql: "1 = 1", args: [] };
  let bulkPrice: { reference: string; all: boolean; price: number | null } | undefined;
  if (explicit) {
    for (const key of ["lines", "addLines", "removeIds"]) if (input[key] !== undefined && !Array.isArray(input[key])) throw new CatalogError("Envie listas válidas de itens para editar, incluir ou remover.");
    const patches = (input.lines || []) as unknown[], additions = (input.addLines || []) as unknown[], removals = (input.removeIds || []) as unknown[];
    const count = patches.length + additions.length + removals.length;
    if (!count || count > 100) throw new CatalogError("Edite, inclua ou remova de 1 a 100 linhas por envio.");
    for (const value of removals) {
      const id = identifier(value);
      if (!byId.has(id)) throw new CatalogError("Uma linha não pertence a este documento.", 404);
      if (removed.has(id)) throw new CatalogError("Uma linha está repetida neste envio.");
      removed.add(id);
    }
    for (const value of patches) {
      const patch = object(value, "a linha"), id = identifier(patch.id), line = byId.get(id);
      if (!line) throw new CatalogError("Uma linha não pertence a este documento.", 404);
      if (changed.has(id) || removed.has(id)) throw new CatalogError("Uma linha está repetida ou também foi marcada para remoção neste envio.");
      if (["quantity", "unitPriceCents", "notes", "color"].every(key => patch[key] === undefined)) throw new CatalogError("Informe o dado a alterar em cada linha.");
      if (patch.quantity !== undefined) line.quantity = patch.quantity === null ? null : integer(patch.quantity, "a quantidade", 1);
      if (patch.unitPriceCents !== undefined) line.unitPriceCents = patch.unitPriceCents === null ? null : integer(patch.unitPriceCents, "o preço em centavos");
      if (patch.notes !== undefined) line.notes = text(patch.notes, "as observações do item", 4000);
      if (patch.color !== undefined) {
        line.color = text(patch.color, "a cor", 200);
        if (/[\r\n\t]/.test(line.color)) throw new CatalogError("Informe uma única cor por linha.");
      }
      changed.add(id);
    }
    if (additions.length) {
      const position = original.reduce((max, line) => Math.max(max, line.position ?? 0), -1) + 1;
      integer(position, "a posição dos novos itens", 0, Number.MAX_SAFE_INTEGER - 100);
      const prepared = await directLines(ownerId, cleanDirectLines(additions, 100), position);
      added = prepared.lines; source = prepared.gate;
      const oldReferences = new Map(original.filter(line => !removed.has(line.id) && line.productId).map(line => [line.productId, line.reference]));
      for (const line of added) if (line.productId && oldReferences.has(line.productId) && oldReferences.get(line.productId) !== line.reference) throw new CatalogError("Uma referência foi renomeada no acervo depois deste atendimento. Remova seus itens anteriores antes de selecionar a nova referência.", 409);
    }
    lines = [...original.filter(line => !removed.has(line.id)), ...added];
  } else {
    const scope = object(input.priceScope, "o preço em lote");
    const reference = scope.reference === undefined ? "" : text(scope.reference, "a referência", 80, true);
    if ((scope.all === true) === !!reference || (scope.all !== undefined && typeof scope.all !== "boolean")) throw new CatalogError("Aplique o preço a uma referência ou a todas as linhas.");
    const price = scope.unitPriceCents === null ? null : integer(scope.unitPriceCents, "o preço em centavos");
    bulkPrice = { reference, all: scope.all === true, price };
    for (const line of lines) if (scope.all === true || line.reference === reference) { line.unitPriceCents = price; changed.add(line.id); }
    if (!changed.size) throw new CatalogError("A referência não pertence a esta proposta.", 404);
  }
  validateLineSelection(lines);
  const calculated = totals(lines, doc.discountBps, doc.shippingCents);
  if (doc.status === "negotiating") ready(calculated);
  const token = uuid(), now = timestamp(), gate = writeGate(ownerId, doc.id, token);
  const statements = [updateStatement(ownerId, doc, expected, token, now, ["totals_json = ?"], [JSON.stringify(calculated)], source)];
  const changedLines = lines.filter(line => changed.has(line.id));
  if (bulkPrice) {
    statements.push(db().prepare(`UPDATE sales_lines SET unit_price_cents = ? WHERE owner_id = ? AND document_id = ? ${bulkPrice.all ? "" : "AND reference = ?"} AND ${gate.sql}`)
      .bind(bulkPrice.price, ownerId, doc.id, ...(bulkPrice.all ? [] : [bulkPrice.reference]), ...gate.args));
  }
  for (let start = 0; !bulkPrice && start < changedLines.length; start += 64) {
    const payload = JSON.stringify(changedLines.slice(start, start + 64).map(line => ({ id: line.id, color: line.color, quantity: line.quantity, unitPriceCents: line.unitPriceCents, notes: line.notes })));
    statements.push(db().prepare(`UPDATE sales_lines SET
      color = json_extract(patch.value, '$.color'), quantity = json_extract(patch.value, '$.quantity'),
      unit_price_cents = json_extract(patch.value, '$.unitPriceCents'),
      notes = CASE WHEN json_type(patch.value, '$.notes') IS NULL THEN sales_lines.notes ELSE json_extract(patch.value, '$.notes') END
      FROM json_each(?) patch WHERE sales_lines.id = json_extract(patch.value, '$.id') AND sales_lines.owner_id = ? AND sales_lines.document_id = ? AND ${gate.sql}`)
      .bind(payload, ownerId, doc.id, ...gate.args));
  }
  if (removed.size) statements.push(db().prepare(`DELETE FROM sales_lines WHERE owner_id = ? AND document_id = ? AND id IN (SELECT value FROM json_each(?)) AND ${gate.sql}`)
    .bind(ownerId, doc.id, JSON.stringify([...removed]), ...gate.args));
  statements.push(...lineInsertStatements(ownerId, doc.id, added, gate.sql, gate.args));
  const label = added.length || removed.size ? `Itens revisados: ${changed.size} editado(s), ${added.length} incluído(s), ${removed.size} removido(s).` : `${changed.size.toLocaleString("pt-BR")} linha(s) comerciais atualizada(s).`;
  statements.push(eventStatement(ownerId, doc.id, "items_updated", label, doc.status, doc.status, expected + 1, now, gate.sql, gate.args));
  await commit(statements);
  return getSalesDocument(ownerId, doc.id);
}

export async function changeSalesStatus(ownerId: string, rawId: unknown, raw: unknown): Promise<SalesDocument> {
  const input = object(raw), expected = revision(input.expectedRevision), doc = await documentRow(ownerId, rawId);
  if (doc.revision !== expected) throw conflict();
  const next = text(input.status, "o status", 30, true) as SalesStatus;
  if (next === doc.status) return getSalesDocument(ownerId, doc.id);
  if (!(SALES_STATUS_TRANSITIONS[doc.kind][doc.status] ?? []).includes(next)) throw new CatalogError("Esta mudança de etapa não está disponível para o documento.", 409);
  if (doc.kind === "proposal" && doc.convertedOrderId) throw new CatalogError("Esta proposta já gerou um pedido. Acompanhe ou cancele o pedido correspondente.", 409);
  const calculated = totals(await allLines(ownerId, doc.id), doc.discountBps, doc.shippingCents);
  if (next === "negotiating" || next === "approved") ready(calculated);
  if (next === "approved" && doc.validUntil && doc.validUntil < salesToday()) throw new CatalogError("A validade desta proposta venceu. Atualize a validade antes de aprovar.", 409);
  const token = uuid(), now = timestamp(), gate = writeGate(ownerId, doc.id, token);
  await commit([updateStatement(ownerId, doc, expected, token, now, ["status = ?", "totals_json = ?"], [next, JSON.stringify(calculated)]),
    eventStatement(ownerId, doc.id, "status_changed", `Etapa alterada para ${salesStatusLabel(doc.kind, next)}.`, doc.status, next, expected + 1, now, gate.sql, gate.args)]);
  return getSalesDocument(ownerId, doc.id);
}
export async function convertSalesProposal(ownerId: string, rawId: unknown, raw: unknown): Promise<SalesDocument> {
  const input = object(raw), expected = revision(input.expectedRevision), id = identifier(rawId);
  const existing = await db().prepare("SELECT id FROM sales_documents WHERE owner_id = ? AND source_proposal_id = ? AND kind = 'order'").bind(ownerId, id).first<{ id: string }>();
  if (existing) return getSalesDocument(ownerId, existing.id);
  const doc = await documentRow(ownerId, id);
  if (doc.revision !== expected) throw conflict();
  if (doc.kind !== "proposal" || doc.status !== "approved" || doc.convertedOrderId) throw new CatalogError("Aprove a proposta antes de gerar o pedido.", 409);
  const calculated = totals(await allLines(ownerId, id), doc.discountBps, doc.shippingCents); ready(calculated);
  const orderId = uuid(), token = uuid(), now = timestamp(), gate = writeGate(ownerId, id, token);
  const statements = [
    updateStatement(ownerId, doc, expected, token, now, ["converted_order_id = ?", "totals_json = ?"], [orderId, JSON.stringify(calculated)]),
    db().prepare(`INSERT INTO sales_documents (id, owner_id, code, kind, title, status, customer_id, customer_name, customer_snapshot,
      source_catalog_id, source_catalog_name, source_catalog_revision, source_proposal_id, valid_until, follow_up_on, delivery_on,
      payment_terms, notes, discount_bps, shipping_cents, totals_json, revision, write_token, created_at, updated_at)
      SELECT ?, owner_id, ?, 'order', title, 'confirmed', customer_id, customer_name, customer_snapshot,
        source_catalog_id, source_catalog_name, source_catalog_revision, id, '', follow_up_on, delivery_on,
        payment_terms, notes, discount_bps, shipping_cents, totals_json, 1, ?, ?, ?
      FROM sales_documents WHERE owner_id = ? AND id = ? AND ${gate.sql}`)
      .bind(orderId, documentCode("order", orderId), token, now, now, ownerId, id, ...gate.args),
    db().prepare(`INSERT INTO sales_lines (id, owner_id, document_id, position, product_id, reference, name, fabric, sizes, color, quantity, unit_price_cents, notes)
      SELECT lower(hex(randomblob(16))), owner_id, ?, position, product_id, reference, name, fabric, sizes, color, quantity, unit_price_cents, notes
      FROM sales_lines WHERE owner_id = ? AND document_id = ? AND ${gate.sql}`).bind(orderId, ownerId, id, ...gate.args),
    eventStatement(ownerId, id, "converted", `Pedido ${documentCode("order", orderId)} gerado.`, doc.status, doc.status, expected + 1, now, gate.sql, gate.args),
    eventStatement(ownerId, orderId, "created_from_proposal", `Pedido criado a partir de ${doc.code}.`, "", "confirmed", 1, now, gate.sql, gate.args),
  ];
  try { await commit(statements); }
  catch (error) {
    if (error instanceof CatalogError && error.status === 409) {
      const committed = await db().prepare("SELECT id FROM sales_documents WHERE owner_id = ? AND source_proposal_id = ? AND kind = 'order'").bind(ownerId, id).first<{ id: string }>();
      if (committed) return getSalesDocument(ownerId, committed.id);
    }
    throw error;
  }
  return getSalesDocument(ownerId, orderId);
}

export async function getSalesDashboard(ownerId: string): Promise<SalesDashboard> {
  const today = salesToday();
  const customerCount = await db().prepare("SELECT COUNT(*) AS total FROM sales_customers WHERE owner_id = ? AND archived = 0").bind(ownerId).first<{ total: number }>();
  // Only one row per kind/status leaves D1, regardless of the document history.
  // Validate cents before summing; never round an unsafe aggregate into money.
  type DashboardGroup = { kind: SalesKind; status: SalesStatus; count: number; followUpsDue: number; expiredProposals: number; invalidCents: number; totalCents: string };
  let rows: D1Result<DashboardGroup>;
  try {
    rows = await db().prepare(`WITH amounts AS (
      SELECT kind, status, valid_until, follow_up_on, converted_order_id,
        json_extract(totals_json, '$.totalCents') AS cents,
        json_type(totals_json, '$.totalCents') AS cents_type
      FROM sales_documents WHERE owner_id = ?
    ) SELECT kind, status, COUNT(*) AS count,
      SUM(CASE WHEN follow_up_on <> '' AND follow_up_on <= ? AND ${activeSql} THEN 1 ELSE 0 END) AS followUpsDue,
      SUM(CASE WHEN kind = 'proposal' AND status IN ('draft', 'negotiating') AND valid_until <> '' AND valid_until < ? THEN 1 ELSE 0 END) AS expiredProposals,
      SUM(CASE WHEN (kind = 'order' OR status = 'negotiating')
        AND (cents_type IS NULL OR cents_type NOT IN ('integer', 'null') OR cents < 0 OR cents > 9007199254740991) THEN 1 ELSE 0 END) AS invalidCents,
      CAST(COALESCE(SUM(CASE WHEN (kind = 'order' OR status = 'negotiating')
        AND cents_type = 'integer' AND cents BETWEEN 0 AND 9007199254740991 THEN cents ELSE 0 END), 0) AS TEXT) AS totalCents
      FROM amounts GROUP BY kind, status`).bind(ownerId, today, today).all<DashboardGroup>();
  } catch (error) {
    if (error instanceof Error && /integer overflow/i.test(error.message)) throw new CatalogError("O total do painel excede o limite de precisão. Consulte os documentos individualmente.", 409);
    throw error;
  }
  const result: SalesDashboard = { activeCustomers: Number(customerCount?.total || 0), draftProposals: 0, negotiatingProposals: 0, negotiatingCents: 0, approvedProposals: 0,
    expiredProposals: 0, followUpsDue: 0, openOrders: 0, openOrdersCents: 0, ordersByStatus: ["confirmed", "in_production", "ready", "delivered", "canceled"].map(status => ({ status: status as OrderStatus, count: 0, totalCents: 0 })), followUps: [], recentDocuments: [], today };
  const safeAdd = (left: number, right: number) => {
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || left < 0 || right < 0) throw new CatalogError("O painel encontrou um valor comercial inválido.", 409);
    const value = BigInt(left) + BigInt(right);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new CatalogError("O total do painel excede o limite de precisão. Consulte os documentos individualmente.", 409);
    return Number(value);
  };
  for (const row of rows.results) {
    if (Number(row.invalidCents) > 0) throw new CatalogError("O painel encontrou um valor comercial inválido.", 409);
    if (!/^\d+$/.test(row.totalCents)) throw new CatalogError("O painel encontrou um valor comercial inválido.", 409);
    const exactTotal = BigInt(row.totalCents);
    if (exactTotal > BigInt(Number.MAX_SAFE_INTEGER)) throw new CatalogError("O total do painel excede o limite de precisão. Consulte os documentos individualmente.", 409);
    const total = Number(exactTotal), count = Number(row.count);
    const orderOpen = row.kind === "order" && ["confirmed", "in_production", "ready"].includes(row.status);
    result.followUpsDue += Number(row.followUpsDue);
    result.expiredProposals += Number(row.expiredProposals);
    if (row.kind === "proposal") {
      if (row.status === "draft") result.draftProposals += count;
      if (row.status === "negotiating") { result.negotiatingProposals += count; result.negotiatingCents = safeAdd(result.negotiatingCents, total); }
      if (row.status === "approved") result.approvedProposals += count;
    } else {
      const group = result.ordersByStatus.find(item => item.status === row.status)!;
      group.count += count; group.totalCents = safeAdd(group.totalCents, total);
      if (orderOpen) { result.openOrders += count; result.openOrdersCents = safeAdd(result.openOrdersCents, total); }
    }
  }
  const followups = await db().prepare(`SELECT ${documentColumns} FROM sales_documents WHERE owner_id = ? AND follow_up_on <> '' AND follow_up_on <= ? AND ${activeSql} ORDER BY follow_up_on, updated_at DESC, id LIMIT 8`).bind(ownerId, today).all<DocumentRow>();
  result.followUps = followups.results.map(asSummary);
  result.recentDocuments = (await listSalesDocuments(ownerId, { pageSize: 8 })).items;
  return result;
}
