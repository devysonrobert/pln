import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { PRODUCT_IMPORT_FIELD_LIMITS, PRODUCT_IMPORT_FIELD_LABELS, PRODUCT_IMPORT_REQUEST_MAX_ROWS } from "./catalog-import-limits";
import type { Catalog, CatalogDetail, CatalogProduct, CatalogVariation, CatalogStats, PhotoView, Product, ProductInput, ProductPhoto, ProductSearch } from "./catalog-types";
import { catalogColorResolver } from "./color-store";

const PRODUCT_FIELDS = ["name", "category", "fabric", "colors", "sizes", "collection", "notes"] as const;
const PHOTO_VIEWS = new Set<PhotoView>(["frente", "costas", "lateral", "detalhe", "outro"]);
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_CATALOG_ITEMS = 200;

function db(): D1Database {
  if (!env.DB) throw new CatalogError("O catálogo ainda está sendo preparado. Tente novamente em instantes.", 503);
  return env.DB;
}

function bucket(): R2Bucket {
  if (!env.BUCKET) throw new CatalogError("O armazenamento de fotos ainda não está disponível.", 503);
  return env.BUCKET;
}

function now(): string { return new Date().toISOString(); }
/** Advance the stored version in the write itself, including imports and photo changes. */
function nextProductTimestampSql(incoming: "?" | "excluded.updated_at" = "?"): string {
  return `CASE WHEN products.updated_at >= ${incoming}
    THEN strftime('%Y-%m-%dT%H:%M:%fZ', products.updated_at, '+0.001 seconds') ELSE ${incoming} END`;
}
function id(): string { return crypto.randomUUID(); }
function placeholders(count: number): string { return Array(count).fill("?").join(","); }
function chunks<T>(values: T[], size = 75): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
}

function textValue(value: unknown, label: string, max = 180, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new CatalogError(`Informe ${label}.`);
    return "";
  }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser um texto.`);
  const result = value.trim();
  if (required && !result) throw new CatalogError(`Informe ${label}.`);
  if (result.length > max) throw new CatalogError(`O campo ${label} aceita até ${max} caracteres.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(result)) throw new CatalogError(`O campo ${label} contém caracteres inválidos.`);
  return result;
}

export function normalizeReference(value: unknown): string {
  const reference = textValue(value, "a referência", PRODUCT_IMPORT_FIELD_LIMITS.reference, true).toUpperCase();
  if (reference.length > PRODUCT_IMPORT_FIELD_LIMITS.reference) throw new CatalogError(`A referência aceita até ${PRODUCT_IMPORT_FIELD_LIMITS.reference} caracteres.`);
  if (/[\r\n\t]/.test(reference)) throw new CatalogError("Informe uma referência por registro.");
  return reference;
}

function normalizeProduct(input: ProductInput | Partial<ProductInput>, requireReference = true): Partial<ProductInput> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CatalogError("Os dados da referência são inválidos.");
  const result: Partial<ProductInput> = {};
  if (requireReference || input.reference !== undefined) result.reference = normalizeReference(input.reference);
  for (const field of PRODUCT_FIELDS) {
    if (input[field] !== undefined) result[field] = textValue(input[field], PRODUCT_IMPORT_FIELD_LABELS[field], PRODUCT_IMPORT_FIELD_LIMITS[field]);
  }
  return result;
}

function cleanIds(value: unknown, maximum = MAX_CATALOG_ITEMS): string[] {
  if (!Array.isArray(value) || value.length > maximum) throw new CatalogError(`Envie uma lista com até ${maximum} referências.`);
  const result = value.map((v) => textValue(v, "identificador", 128, true));
  return [...new Set(result)];
}

const productColumns = `p.id, p.reference, p.name, p.category, p.fabric, p.colors, p.sizes, p.collection, p.notes,
  p.created_at AS createdAt, p.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id) AS photoCount,
  (SELECT ph.id FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id
    ORDER BY CASE ph.view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, ph.created_at, ph.id LIMIT 1) AS coverId`;

type ProductRow = Omit<Product, "coverUrl" | "photos"> & { coverId: string | null };
function asProduct(row: ProductRow): Product {
  const { coverId, ...rest } = row;
  return { ...rest, photoCount: Number(rest.photoCount), coverUrl: coverId ? `/api/photos/${encodeURIComponent(coverId)}` : null };
}

type PhotoRow = { id: string; productId: string; filename: string; view: PhotoView; size: number; mime?: string; objectKey?: string; sha256?: string };
function asPhoto(row: PhotoRow): ProductPhoto {
  return { id: row.id, productId: row.productId, filename: row.filename, view: row.view, size: Number(row.size), url: `/api/photos/${encodeURIComponent(row.id)}` };
}

async function requireProduct(ownerId: string, productId: string): Promise<void> {
  const row = await db().prepare("SELECT id FROM products WHERE owner_id = ? AND id = ?").bind(ownerId, productId).first();
  if (!row) throw new CatalogError("Referência não encontrada.", 404);
}

async function requireCatalog(ownerId: string, catalogId: string): Promise<void> {
  const row = await db().prepare("SELECT id FROM catalogs WHERE owner_id = ? AND id = ?").bind(ownerId, catalogId).first();
  if (!row) throw new CatalogError("Catálogo não encontrado.", 404);
}

export async function getStats(ownerId: string): Promise<CatalogStats> {
  const row = await db().prepare(`SELECT
    (SELECT COUNT(*) FROM products WHERE owner_id = ?) AS products,
    (SELECT COUNT(*) FROM photos WHERE owner_id = ?) AS photos,
    (SELECT COUNT(*) FROM catalogs WHERE owner_id = ?) AS catalogs,
    (SELECT COUNT(*) FROM products p WHERE p.owner_id = ? AND NOT EXISTS (SELECT 1 FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id)) AS withoutPhotos`
  ).bind(ownerId, ownerId, ownerId, ownerId).first<CatalogStats>();
  return row || { products: 0, photos: 0, catalogs: 0, withoutPhotos: 0 };
}

export interface SearchParams {
  q?: string;
  category?: string;
  fabric?: string;
  collection?: string;
  photo?: string;
  page?: number;
  pageSize?: number;
  references?: string[];
}

export async function searchProducts(ownerId: string, params: SearchParams = {}): Promise<ProductSearch> {
  const page = Math.max(1, Math.min(100000, Math.trunc(Number(params.page) || 1)));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(params.pageSize) || 48)));
  const where = ["p.owner_id = ?"];
  const bindings: (string | number)[] = [ownerId];
  const q = textValue(params.q, "busca", 250);
  if (q) {
    where.push("(instr(lower(p.reference), lower(?)) > 0 OR instr(lower(p.name), lower(?)) > 0 OR instr(lower(p.fabric), lower(?)) > 0 OR instr(lower(p.colors), lower(?)) > 0)");
    bindings.push(q, q, q, q);
  }
  for (const field of ["category", "fabric", "collection"] as const) {
    if (params[field]) {
      where.push(`p.${field} = ? COLLATE NOCASE`);
      bindings.push(textValue(params[field], field, 240));
    }
  }
  if (params.photo === "with") where.push("EXISTS (SELECT 1 FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id)");
  if (params.photo === "without") where.push("NOT EXISTS (SELECT 1 FROM photos ph WHERE ph.product_id = p.id AND ph.owner_id = p.owner_id)");

  if (params.references !== undefined) {
    if (!Array.isArray(params.references) || params.references.length > 500) throw new CatalogError("Busque até 500 referências por vez.");
    const references = [...new Set(params.references.map(normalizeReference))];
    if (!references.length) return { products: [], total: 0, page, pageSize, missing: [] };
    const all: ProductRow[] = [];
    for (const part of chunks(references)) {
      const result = await db().prepare(`SELECT ${productColumns} FROM products p WHERE ${where.join(" AND ")} AND p.reference IN (${placeholders(part.length)})`)
        .bind(...bindings, ...part).all<ProductRow>();
      all.push(...result.results);
    }
    const byRef = new Map(all.map((row) => [row.reference, asProduct(row)]));
    const ordered = references.flatMap((ref) => { const product = byRef.get(ref); return product ? [product] : []; });
    return { products: ordered.slice((page - 1) * pageSize, page * pageSize), total: ordered.length, page, pageSize, missing: references.filter((ref) => !byRef.has(ref)) };
  }

  const count = await db().prepare(`SELECT COUNT(*) AS total FROM products p WHERE ${where.join(" AND ")}`).bind(...bindings).first<{ total: number }>();
  const exactOrder = q ? "CASE WHEN p.reference = ? THEN 0 ELSE 1 END, " : "";
  const rows = await db().prepare(`SELECT ${productColumns} FROM products p WHERE ${where.join(" AND ")} ORDER BY ${exactOrder}p.updated_at DESC, p.reference ASC LIMIT ? OFFSET ?`)
    .bind(...bindings, ...(q ? [q.toUpperCase()] : []), pageSize, (page - 1) * pageSize).all<ProductRow>();
  return { products: rows.results.map(asProduct), total: Number(count?.total || 0), page, pageSize };
}

export async function getProduct(ownerId: string, productId: string): Promise<Product> {
  const row = await db().prepare(`SELECT ${productColumns} FROM products p WHERE p.owner_id = ? AND p.id = ?`).bind(ownerId, productId).first<ProductRow>();
  if (!row) throw new CatalogError("Referência não encontrada.", 404);
  const photos = await db().prepare(`SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id = ?
    ORDER BY CASE view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, created_at, id`).bind(ownerId, productId).all<PhotoRow>();
  return { ...asProduct(row), photos: photos.results.map(asPhoto) };
}

function upsertStatement(ownerId: string, input: Partial<ProductInput> & { reference: string }): D1PreparedStatement {
  const timestamp = now();
  const insertValues = PRODUCT_FIELDS.map((field) => input[field] ?? "");
  const updateValues = PRODUCT_FIELDS.map((field) => input[field] ?? null);
  return db().prepare(`INSERT INTO products (id, owner_id, reference, name, category, fabric, colors, sizes, collection, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_id, reference) DO UPDATE SET
    name = COALESCE(?, products.name), category = COALESCE(?, products.category), fabric = COALESCE(?, products.fabric),
    colors = COALESCE(?, products.colors), sizes = COALESCE(?, products.sizes), collection = COALESCE(?, products.collection),
    notes = COALESCE(?, products.notes), updated_at = ${nextProductTimestampSql("excluded.updated_at")}`
  ).bind(id(), ownerId, input.reference, ...insertValues, timestamp, timestamp, ...updateValues);
}

export async function upsertProduct(ownerId: string, input: ProductInput): Promise<Product> {
  const clean = normalizeProduct(input) as ProductInput;
  await upsertStatement(ownerId, clean).run();
  const row = await db().prepare("SELECT id FROM products WHERE owner_id = ? AND reference = ?").bind(ownerId, clean.reference).first<{ id: string }>();
  return getProduct(ownerId, row!.id);
}

export async function updateProduct(ownerId: string, productId: string, input: Partial<ProductInput> & { expectedUpdatedAt?: unknown }): Promise<Product> {
  const clean = normalizeProduct(input, false);
  if (typeof input.expectedUpdatedAt !== "string" || !input.expectedUpdatedAt) throw new CatalogError("Reabra a referência para carregar a versão atual antes de salvar.", 409);
  const expectedUpdatedAt = input.expectedUpdatedAt;
  const expectedTime = Date.parse(expectedUpdatedAt);
  if (!Number.isFinite(expectedTime) || new Date(expectedTime).toISOString() !== expectedUpdatedAt) throw new CatalogError("A versão da referência é inválida. Reabra o cadastro antes de salvar.", 409);
  const current = await db().prepare("SELECT updated_at AS updatedAt FROM products WHERE owner_id = ? AND id = ?").bind(ownerId, productId).first<{ updatedAt: string }>();
  if (!current) throw new CatalogError("Referência não encontrada.", 404);
  const conflict = () => new CatalogError("Esta referência mudou durante a edição. Suas alterações não foram gravadas; reabra o cadastro atualizado antes de continuar.", 409);
  if (current.updatedAt !== expectedUpdatedAt) throw conflict();
  const entries = Object.entries(clean);
  if (entries.length) {
    const timestamp = now();
    const result = await db().prepare(`UPDATE products SET ${entries.map(([key]) => `${key} = ?`).join(", ")}, updated_at = ${nextProductTimestampSql()} WHERE owner_id = ? AND id = ? AND updated_at = ?`)
      .bind(...entries.map(([, value]) => value), timestamp, timestamp, ownerId, productId, expectedUpdatedAt).run();
    if (!result.meta.changes) throw conflict();
  }
  return getProduct(ownerId, productId);
}

export async function importProducts(ownerId: string, inputs: ProductInput[]): Promise<{ created: number; updated: number; total: number }> {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > PRODUCT_IMPORT_REQUEST_MAX_ROWS) throw new CatalogError(`Cada envio aceita de 1 a ${PRODUCT_IMPORT_REQUEST_MAX_ROWS} referências. O painel divide a importação em envios menores automaticamente.`);
  const clean = inputs.map((input, index) => {
    try { return normalizeProduct(input) as ProductInput; }
    catch (error) { throw new CatalogError(`Linha ${index + 1}: ${error instanceof Error ? error.message : "dados inválidos"}`); }
  });
  const seen = new Set<string>();
  for (const product of clean) {
    if (seen.has(product.reference)) throw new CatalogError(`A referência ${product.reference} está repetida no arquivo. Junte seus dados em uma única linha.`);
    seen.add(product.reference);
  }
  let updated = 0;
  for (const part of chunks(clean.map((p) => p.reference))) {
    const count = await db().prepare(`SELECT COUNT(*) AS count FROM products WHERE owner_id = ? AND reference IN (${placeholders(part.length)})`).bind(ownerId, ...part).first<{ count: number }>();
    updated += Number(count?.count || 0);
  }
  // Each batch is transactional; all rows are validated before the first write.
  for (const part of chunks(clean, 50)) await db().batch(part.map((input) => upsertStatement(ownerId, input)));
  return { created: clean.length - updated, updated, total: clean.length };
}

const catalogColumns = `c.id, c.name, c.client, c.notes, c.revision, c.presentation_json AS presentationJson, c.created_at AS createdAt, c.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM catalog_items ci WHERE ci.catalog_id = c.id) AS itemCount,
  (SELECT ph.id FROM catalog_items ci JOIN photos ph ON ph.product_id = ci.product_id
    WHERE ci.catalog_id = c.id AND ph.owner_id = c.owner_id
      AND (ci.selected_photo_ids IS NULL OR ph.id IN (SELECT value FROM json_each(ci.selected_photo_ids)))
    ORDER BY ci.position,
      CASE WHEN ci.selected_photo_ids IS NOT NULL THEN COALESCE((SELECT key FROM json_each(ci.selected_photo_ids) WHERE value = ph.id LIMIT 1), 99)
      ELSE CASE ph.view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 ELSE 2 END END,
      ph.created_at LIMIT 1) AS coverId`;
type CatalogRow = Omit<Catalog, "coverUrl"> & { coverId: string | null; presentationJson: string | null };
function asCatalog(row: CatalogRow): Catalog {
  const { coverId, presentationJson, ...rest } = row;
  return { ...rest, ...(presentationJson ? { presentation: JSON.parse(presentationJson) } : {}), itemCount: Number(rest.itemCount), coverUrl: coverId ? `/api/photos/${encodeURIComponent(coverId)}` : null };
}

export async function listCatalogs(ownerId: string): Promise<Catalog[]> {
  const result = await db().prepare(`SELECT ${catalogColumns} FROM catalogs c WHERE c.owner_id = ? ORDER BY c.updated_at DESC LIMIT 500`).bind(ownerId).all<CatalogRow>();
  return result.results.map(asCatalog);
}

export async function getCatalog(ownerId: string, catalogId: string, attempt = 0): Promise<CatalogDetail> {
  const catalog = await db().prepare(`SELECT ${catalogColumns} FROM catalogs c WHERE c.owner_id = ? AND c.id = ?`).bind(ownerId, catalogId).first<CatalogRow>();
  if (!catalog) throw new CatalogError("Catálogo não encontrado.", 404);
  const result = await db().prepare(`SELECT ${productColumns}, ci.selected_photo_ids AS selectedPhotoIdsJson FROM products p JOIN catalog_items ci ON ci.product_id = p.id WHERE ci.catalog_id = ? AND p.owner_id = ? ORDER BY ci.position, ci.added_at LIMIT 200`).bind(catalogId, ownerId).all<ProductRow & { selectedPhotoIdsJson: string | null }>();
  const products: CatalogProduct[] = result.results.map(({ selectedPhotoIdsJson, ...row }) => ({
    ...asProduct(row),
    selectedPhotoIds: selectedPhotoIdsJson === null ? null : JSON.parse(selectedPhotoIdsJson) as string[],
    variations: [],
  }));
  if (products.length) {
    const photoMap = new Map<string, ProductPhoto[]>();
    for (const part of chunks(products.map((p) => p.id))) {
      const photos = await db().prepare(`SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id IN (${placeholders(part.length)})
        ORDER BY CASE view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, created_at, id`).bind(ownerId, ...part).all<PhotoRow>();
      for (const photo of photos.results) photoMap.set(photo.productId, [...(photoMap.get(photo.productId) || []), asPhoto(photo)]);
    }
    for (const product of products) {
      product.photos = photoMap.get(product.id) || [];
      if (product.selectedPhotoIds !== null && product.selectedPhotoIds !== undefined) {
        product.coverUrl = product.photos.find(photo => photo.id === product.selectedPhotoIds?.[0])?.url ?? null;
      }
    }
    const variations = await db().prepare(`SELECT v.product_id AS productId, v.color, v.quantity, v.notes, v.color_snapshot_json AS colorSnapshotJson FROM catalog_variations v
      JOIN catalogs c ON c.id = v.catalog_id WHERE c.owner_id = ? AND v.catalog_id = ? ORDER BY v.product_id, v.position`)
      .bind(ownerId, catalogId).all<CatalogVariation & { productId: string; colorSnapshotJson: string | null }>();
    const productMap = new Map(products.map(product => [product.id, product]));
    for (const { productId, color, quantity, notes, colorSnapshotJson } of variations.results) {
      const stored = colorSnapshotJson ? JSON.parse(colorSnapshotJson) : null;
      const disabled = stored?.disabled === true;
      productMap.get(productId)?.variations?.push({ color, quantity: quantity === null ? null : Number(quantity), notes, colorSnapshot: disabled ? null : stored, ...(disabled ? { colorSnapshotDisabled: true } : {}) });
    }
    if (products.some(product => product.variations?.some(variation => !variation.colorSnapshot && !variation.colorSnapshotDisabled))) {
      const resolver = await catalogColorResolver(ownerId);
      for (const product of products) for (const variation of product.variations ?? []) {
        if (!variation.colorSnapshot && !variation.colorSnapshotDisabled) variation.colorSnapshot = resolver.match(variation.color, product.collection, product.fabric);
      }
    }
  }
  const current = await db().prepare("SELECT revision FROM catalogs WHERE owner_id = ? AND id = ?").bind(ownerId, catalogId).first<{ revision: number }>();
  if (!current) throw new CatalogError("Catálogo não encontrado.", 404);
  if (Number(current.revision) !== Number(catalog.revision)) {
    if (attempt < 2) return getCatalog(ownerId, catalogId, attempt + 1);
    throw new CatalogError("O catálogo foi atualizado durante a leitura. Abra-o novamente para carregar a versão atual.", 409);
  }
  return { ...asCatalog(catalog), items: products };
}

/** Exact owner-scoped batch lookup, without the search screen's 100-row pagination. */
export async function resolveCatalogReferences(ownerId: string, rawReferences: unknown): Promise<{ products: Product[]; missing: string[] }> {
  if (!Array.isArray(rawReferences) || rawReferences.length > 500) throw new CatalogError("Busque até 500 referências por envio.");
  const references = [...new Set(rawReferences.map(normalizeReference))];
  const found = new Map<string, Product>();
  for (const part of chunks(references)) {
    const rows = await db().prepare(`SELECT ${productColumns} FROM products p WHERE p.owner_id = ? AND p.reference IN (${placeholders(part.length)})`)
      .bind(ownerId, ...part).all<ProductRow>();
    for (const row of rows.results) found.set(row.reference, { ...asProduct(row), photos: [] });
  }
  const byId = new Map([...found.values()].map(product => [product.id, product]));
  for (const part of chunks([...byId.keys()])) {
    const rows = await db().prepare(`SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id IN (${placeholders(part.length)})
      ORDER BY CASE view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, created_at, id`)
      .bind(ownerId, ...part).all<PhotoRow>();
    for (const row of rows.results) byId.get(row.productId)?.photos?.push(asPhoto(row));
  }
  return { products: references.flatMap(reference => found.has(reference) ? [found.get(reference)!] : []), missing: references.filter(reference => !found.has(reference)) };
}

async function verifyProducts(ownerId: string, productIds: string[]): Promise<void> {
  let found = 0;
  for (const part of chunks(productIds)) {
    const result = await db().prepare(`SELECT COUNT(*) AS count FROM products WHERE owner_id = ? AND id IN (${placeholders(part.length)})`).bind(ownerId, ...part).first<{ count: number }>();
    found += Number(result?.count || 0);
  }
  if (found !== productIds.length) throw new CatalogError("Uma ou mais referências não foram encontradas no seu acervo.", 404);
}

export interface CatalogInput { name: string; client?: string; notes?: string; productIds?: string[] }

export async function createCatalog(ownerId: string, input: CatalogInput): Promise<CatalogDetail> {
  if (!input || typeof input !== "object") throw new CatalogError("Informe os dados do catálogo.");
  const name = textValue(input.name, "o nome do catálogo", 200, true);
  const client = textValue(input.client, "cliente", 200);
  const notes = textValue(input.notes, "observações", 4000);
  const productIds = cleanIds(input.productIds || []);
  await verifyProducts(ownerId, productIds);
  const { saveCatalogSnapshot } = await import("./catalog-selection-store");
  return saveCatalogSnapshot(ownerId, { name, client, notes, items: productIds.map(productId => ({ productId, variations: [], selectedPhotoIds: null })) });
}

export async function addCatalogItems(ownerId: string, catalogId: string, productIds: string[]): Promise<CatalogDetail> {
  const catalog = await getCatalog(ownerId, catalogId);
  const ids = cleanIds(productIds);
  await verifyProducts(ownerId, ids);
  const existingIds = new Set(catalog.items.map(item => item.id));
  const adding = ids.filter((productId) => !existingIds.has(productId));
  if (existingIds.size + adding.length > MAX_CATALOG_ITEMS) throw new CatalogError("Cada catálogo aceita até 200 referências. Crie outro catálogo para continuar.");
  if (!adding.length) return catalog;
  const { saveCatalogSnapshot } = await import("./catalog-selection-store");
  return saveCatalogSnapshot(ownerId, { catalogId, baseRevision: catalog.revision ?? 0, name: catalog.name, client: catalog.client, notes: catalog.notes,
    items: [...catalog.items.map(item => ({ productId: item.id, expectedReference: item.reference, expectedProductUpdatedAt: item.updatedAt, variations: item.variations ?? [], selectedPhotoIds: item.selectedPhotoIds })),
      ...adding.map(productId => ({ productId, variations: [], selectedPhotoIds: null }))] });
}

export async function removeCatalogItem(ownerId: string, catalogId: string, productId: string): Promise<CatalogDetail> {
  const catalog = await getCatalog(ownerId, catalogId);
  const items = catalog.items.filter(item => item.id !== productId);
  if (items.length === catalog.items.length) return catalog;
  if (!items.length) throw new CatalogError("Mantenha pelo menos uma referência no catálogo ou exclua o catálogo inteiro.");
  const { saveCatalogSnapshot } = await import("./catalog-selection-store");
  return saveCatalogSnapshot(ownerId, { catalogId, baseRevision: catalog.revision ?? 0, name: catalog.name, client: catalog.client, notes: catalog.notes,
    items: items.map(item => ({ productId: item.id, expectedReference: item.reference, expectedProductUpdatedAt: item.updatedAt, variations: item.variations ?? [], selectedPhotoIds: item.selectedPhotoIds })) });
}

export async function deleteCatalog(ownerId: string, catalogId: string): Promise<{ deleted: true }> {
  await requireCatalog(ownerId, catalogId);
  await db().prepare("DELETE FROM catalogs WHERE owner_id = ? AND id = ?").bind(ownerId, catalogId).run();
  return { deleted: true };
}

function validateView(view: unknown): PhotoView {
  const normalized = (view || "outro") as PhotoView;
  if (!PHOTO_VIEWS.has(normalized)) throw new CatalogError("Escolha frente, costas, lateral, detalhe ou outro para a foto.");
  return normalized;
}

function detectImage(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => bytes[i] === v)) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export async function uploadPhoto(ownerId: string, productId: string, file: File, rawView: unknown, suppliedFilename?: string): Promise<ProductPhoto & { duplicate?: boolean }> {
  await requireProduct(ownerId, productId);
  if (!file || typeof file.arrayBuffer !== "function" || !file.size) throw new CatalogError("Escolha uma foto para enviar.");
  if (file.size > MAX_PHOTO_BYTES) throw new CatalogError("Cada foto pode ter até 15 MB.", 413);
  const view = validateView(rawView);
  const bytes = await file.arrayBuffer();
  const mime = detectImage(new Uint8Array(bytes));
  if (!mime) throw new CatalogError("Use fotos JPG, PNG ou WebP válidas.", 415);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
  const duplicate = await db().prepare("SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id = ? AND sha256 = ?").bind(ownerId, productId, sha256).first<PhotoRow>();
  if (duplicate) return { ...asPhoto(duplicate), duplicate: true };
  const count = await db().prepare("SELECT COUNT(*) AS count FROM photos WHERE owner_id = ? AND product_id = ?").bind(ownerId, productId).first<{ count: number }>();
  if (Number(count?.count || 0) >= 4) throw new CatalogError("Esta referência já tem 4 fotos. Remova uma foto antes de enviar outra.", 409);
  const filename = textValue((suppliedFilename || file.name || "foto").split(/[\\/]/).pop(), "nome do arquivo", 180, true);
  const photoId = id();
  const objectKey = `photos/${productId}/${photoId}`;
  await bucket().put(objectKey, bytes, { httpMetadata: { contentType: mime }, customMetadata: { sha256 } });
  let inserted = false;
  try {
    const timestamp = now();
    const result = await db().batch([
      db().prepare(`INSERT OR IGNORE INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM photos WHERE owner_id = ? AND product_id = ?) < 4`)
        .bind(photoId, ownerId, productId, filename, view, mime, file.size, sha256, objectKey, timestamp, ownerId, productId),
      db().prepare(`UPDATE products SET updated_at = ${nextProductTimestampSql()} WHERE owner_id = ? AND id = ?
        AND EXISTS (SELECT 1 FROM photos WHERE owner_id = ? AND product_id = ? AND id = ? AND object_key = ?)`)
        .bind(timestamp, timestamp, ownerId, productId, ownerId, productId, photoId, objectKey),
    ]);
    inserted = !!result[0].meta.changes;
  } catch (error) {
    // A failed response does not prove that D1 rolled the transaction back.
    // Only acknowledge an upload after reading its exact committed identity.
    // Otherwise retain the object: a spare object is recoverable, a deleted
    // object referenced by a committed photo would silently lose the image.
    let committed: PhotoRow | null = null;
    try {
      committed = await db().prepare(`SELECT id, product_id AS productId, filename, view, size FROM photos
        WHERE owner_id = ? AND product_id = ? AND id = ? AND sha256 = ? AND object_key = ?`)
        .bind(ownerId, productId, photoId, sha256, objectKey).first<PhotoRow>();
    } catch { /* Keep the original failure and the object when reconciliation is unavailable. */ }
    if (committed) return asPhoto(committed);
    throw error;
  }
  if (!inserted) {
    // A successful transaction with zero inserts proves this object is unused.
    await bucket().delete(objectKey);
    const found = await db().prepare("SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id = ? AND sha256 = ?").bind(ownerId, productId, sha256).first<PhotoRow>();
    if (found) return { ...asPhoto(found), duplicate: true };
    throw new CatalogError("Esta referência já tem 4 fotos. Remova uma foto antes de enviar outra.", 409);
  }
  return asPhoto({ id: photoId, productId, filename, view, size: file.size });
}

export async function updatePhotoView(ownerId: string, productId: string, photoId: string, rawView: unknown): Promise<ProductPhoto> {
  const view = validateView(rawView);
  const photo = await db().prepare("SELECT id, product_id AS productId, filename, view, size FROM photos WHERE owner_id = ? AND product_id = ? AND id = ?").bind(ownerId, productId, photoId).first<PhotoRow>();
  if (!photo) throw new CatalogError("Foto não encontrada.", 404);
  const timestamp = now();
  await db().batch([
    db().prepare("UPDATE photos SET view = ? WHERE owner_id = ? AND id = ?").bind(view, ownerId, photoId),
    db().prepare(`UPDATE products SET updated_at = ${nextProductTimestampSql()} WHERE owner_id = ? AND id = ?`).bind(timestamp, timestamp, ownerId, productId),
  ]);
  return { ...asPhoto(photo), view };
}

export async function deletePhoto(ownerId: string, productId: string, photoId: string): Promise<{ deleted: true }> {
  const photo = await db().prepare("SELECT object_key AS objectKey FROM photos WHERE owner_id = ? AND product_id = ? AND id = ?").bind(ownerId, productId, photoId).first<{ objectKey: string }>();
  if (!photo) throw new CatalogError("Foto não encontrada.", 404);
  const timestamp = now();
  await db().batch([
    db().prepare("DELETE FROM photos WHERE owner_id = ? AND id = ?").bind(ownerId, photoId),
    db().prepare(`UPDATE products SET updated_at = ${nextProductTimestampSql()} WHERE owner_id = ? AND id = ?`).bind(timestamp, timestamp, ownerId, productId),
  ]);
  await bucket().delete(photo.objectKey);
  return { deleted: true };
}

export async function readPhoto(ownerId: string, photoId: string): Promise<Response> {
  const photo = await db().prepare("SELECT object_key AS objectKey, filename, mime FROM photos WHERE owner_id = ? AND id = ?").bind(ownerId, photoId).first<{ objectKey: string; filename: string; mime: string }>();
  if (!photo) throw new CatalogError("Foto não encontrada.", 404);
  const object = await bucket().get(photo.objectKey);
  if (!object) throw new CatalogError("O arquivo desta foto não foi encontrado.", 404);
  return new Response(object.body, { headers: { "Content-Type": photo.mime, "Content-Length": String(object.size), "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(photo.filename)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "ETag": object.httpEtag } });
}
