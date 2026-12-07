import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { CATALOG_LIMITS, normalizeColorKey } from "./catalog-commercial";
import { getCatalog } from "./catalog-store";
import { getSalesDocument } from "./sales-store";
import type { CatalogDetail } from "./catalog-types";
import type { ColorSnapshot } from "./color-types";
import { NEW_CATALOG_PRESENTATION } from "./catalog-presentation";
import { catalogColorResolver } from "./color-store";

type ProposalLine = { productId: string | null; reference: string; color: string; quantity: number | null; notes: string };
type Variation = { productId: string; color: string; colorKey: string; quantity: number | null; notes: string; position: number; colorSnapshot?: ColorSnapshot | null };
type Selection = { productId: string; reference: string; variations: Variation[]; unnamed: ProposalLine[] };
type GenerationOperation = { hash: string; status: string; catalogId: string | null };
const encoder = new TextEncoder();
const MAX_LINES = CATALOG_LIMITS.variations + CATALOG_LIMITS.references;
const MAX_BYTES = 16 * 1024 * 1024;
const conflict = () => new CatalogError("A proposta ou uma de suas referências mudou durante a geração. Atualize a proposta e tente gerar o catálogo novamente.", 409);

function db(): D1Database {
  if (!env.DB) throw new CatalogError("O catálogo ainda está sendo preparado. Tente novamente em instantes.", 503);
  return env.DB;
}
function text(value: unknown, label: string, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new CatalogError(`Informe ${label}.`);
    return "";
  }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const clean = value.trim();
  if (required && !clean) throw new CatalogError(`Informe ${label}.`);
  if (clean.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(clean)) throw new CatalogError(`Revise ${label}: use até ${max} caracteres válidos.`);
  return clean;
}
async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function operation(ownerId: string, key: string): Promise<GenerationOperation | null> {
  return db().prepare("SELECT payload_hash AS hash, status, catalog_id AS catalogId FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ?")
    .bind(ownerId, key).first<GenerationOperation>();
}
async function completed(ownerId: string, state: GenerationOperation, expectedHash: string): Promise<CatalogDetail> {
  if (state.hash !== expectedHash) throw new CatalogError("Esta tentativa de geração já corresponde a outra proposta, revisão ou nome. Inicie uma nova geração para usar os dados alterados.", 409);
  if (state.status !== "complete" || !state.catalogId) throw conflict();
  try { return await getCatalog(ownerId, state.catalogId); }
  catch (error) {
    if (error instanceof CatalogError && error.status === 404) throw new CatalogError("O catálogo desta geração foi excluído. Inicie uma nova geração para criar outro catálogo.", 410);
    throw error;
  }
}

/** A photographic catalog is grouped by reference/color; quoted prices stay on the proposal. */
function selection(lines: ProposalLine[]): Selection[] {
  const products = new Map<string, Selection>();
  const colors = new Map<string, Map<string, Variation>>();
  let variationCount = 0, knownQuantity = 0;
  for (const line of lines) {
    if (!line.productId) throw new CatalogError(`A referência ${line.reference} não está vinculada ao acervo. Revise o item na proposta antes de gerar o catálogo.`, 409);
    let product = products.get(line.productId);
    if (!product) {
      product = { productId: line.productId, reference: line.reference, variations: [], unnamed: [] };
      products.set(line.productId, product);
      colors.set(line.productId, new Map());
    }
    if (product.reference !== line.reference) throw new CatalogError("Há códigos diferentes para a mesma peça na proposta. Revise a seleção antes de gerar o catálogo.", 409);
    const color = text(line.color, `a cor de ${line.reference}`, CATALOG_LIMITS.color);
    if (/[\r\n\t]/.test(color)) throw new CatalogError(`Revise a cor de ${line.reference}: informe uma cor por variação.`, 409);
    if (line.quantity !== null && (!Number.isSafeInteger(line.quantity) || line.quantity < 1)) throw new CatalogError(`Revise a quantidade de ${line.reference}.`, 409);
    if (line.quantity !== null) {
      knownQuantity += line.quantity;
      if (!Number.isSafeInteger(knownQuantity)) throw new CatalogError("A soma das quantidades excede o limite de precisão do catálogo.", 409);
    }
    if (!color) { product.unnamed.push(line); continue; }
    const colorKey = normalizeColorKey(color);
    const notes = text(line.notes, "a observação da variação", CATALOG_LIMITS.variationNotes);
    const productColors = colors.get(line.productId)!;
    const previous = productColors.get(colorKey);
    if (previous) {
      // Old proposals can contain repeated colors. Missing quantities remain missing.
      if (previous.quantity === null || line.quantity === null) previous.quantity = null;
      else previous.quantity += line.quantity;
      if (notes && notes !== previous.notes) previous.notes = [previous.notes, notes].filter(Boolean).join("\n");
      if (previous.notes.length > CATALOG_LIMITS.variationNotes) throw new CatalogError(`As observações consolidadas de ${line.reference} / ${color} excedem o limite do catálogo. Revise a proposta.`, 409);
    } else {
      const variation = { productId: line.productId, color, colorKey, quantity: line.quantity, notes, position: product.variations.length };
      product.variations.push(variation);
      productColors.set(colorKey, variation);
      variationCount++;
    }
  }
  if (!products.size || products.size > CATALOG_LIMITS.references) throw new CatalogError(`Selecione de 1 a ${CATALOG_LIMITS.references} referências na proposta antes de gerar o catálogo.`);
  if (variationCount > CATALOG_LIMITS.variations) throw new CatalogError("O catálogo aceita até 10.000 variações. Divida a seleção antes de gerar o catálogo.");
  for (const product of products.values()) {
    // A bare reference is useful in a draft catalog. Never discard a quantity or note.
    if (product.unnamed.length && (product.variations.length || product.unnamed.length > 1 || product.unnamed.some(line => line.quantity !== null || line.notes.trim()))) {
      throw new CatalogError(`Defina a cor de ${product.reference} antes de gerar o catálogo, para preservar as quantidades e observações dessa peça.`, 409);
    }
  }
  return [...products.values()];
}

/**
 * Generates a separate catalog from the exact saved proposal revision. The existing
 * durable operation table also records this server-side operation, in its own key
 * namespace. The whole selection and its identity commit in one D1 transaction.
 */
export async function createCatalogFromSalesProposal(ownerId: string, rawId: unknown, raw: unknown): Promise<CatalogDetail> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CatalogError("Informe os dados para gerar o catálogo.");
  const input = raw as Record<string, unknown>, documentId = text(rawId, "a proposta", 128, true);
  const requestId = text(input.requestId, "a identidade da geração", 128, true);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) throw new CatalogError("A identidade da geração é inválida. Inicie uma nova tentativa.");
  const expectedRevision = input.expectedRevision;
  if (!Number.isSafeInteger(expectedRevision) || Number(expectedRevision) < 1) throw new CatalogError("Carregue uma revisão válida da proposta antes de gerar o catálogo.");
  const requestedName = text(input.name, "o nome do catálogo", CATALOG_LIMITS.name);
  const identity = JSON.stringify({ documentId, expectedRevision, name: requestedName });
  const key = `proposal_catalog_${await hash(requestId)}`, payloadHash = await hash(identity);
  const existing = await operation(ownerId, key);
  if (existing) return completed(ownerId, existing, payloadHash);

  const document = await getSalesDocument(ownerId, documentId);
  if (document.kind !== "proposal") throw new CatalogError("Gere o catálogo a partir da proposta do atendimento.");
  if (document.revision !== expectedRevision) throw conflict();
  // Later line edits can grow a previously small proposal. Count UTF-8 bytes in
  // D1 before bringing its notes into the Worker; JSON overhead is checked below.
  const volume = await db().prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(
    length(CAST(COALESCE(product_id, '') AS BLOB)) + length(CAST(reference AS BLOB)) +
    length(CAST(color AS BLOB)) + length(CAST(notes AS BLOB))), 0) AS bytes
    FROM sales_lines WHERE owner_id = ? AND document_id = ?`).bind(ownerId, documentId).first<{ count: number; bytes: number }>();
  if (Number(volume?.count) > MAX_LINES) throw new CatalogError("A seleção excede a capacidade do catálogo. Revise a proposta.", 409);
  if (Number(volume?.count) !== document.totals.lineCount) throw conflict();
  if (Number(volume?.bytes) > MAX_BYTES) throw new CatalogError("A seleção excede 16 MiB de informações. Reduza as observações ou divida a proposta antes de gerar o catálogo.", 413);
  const sourceLines = await db().prepare(`SELECT product_id AS productId, reference, color, quantity, notes FROM sales_lines
    WHERE owner_id = ? AND document_id = ? AND EXISTS (
      SELECT 1 FROM sales_documents WHERE owner_id = ? AND id = ? AND revision = ?)
    ORDER BY position LIMIT ?`).bind(ownerId, documentId, ownerId, documentId, Number(expectedRevision), MAX_LINES + 1).all<ProposalLine>();
  if (sourceLines.results.length > MAX_LINES) throw new CatalogError("A seleção excede a capacidade do catálogo. Revise a proposta.", 409);
  if (sourceLines.results.length !== document.totals.lineCount) throw conflict();
  const items = selection(sourceLines.results);
  const metadata = JSON.stringify(items.map(item => ({ productId: item.productId, reference: item.reference })));
  const productMatch = `FROM json_each(?) item JOIN products p ON p.id = json_extract(item.value, '$.productId') AND p.owner_id = ?
    WHERE p.reference = json_extract(item.value, '$.reference')`;
  const available = await db().prepare(`SELECT p.id, p.fabric, p.collection ${productMatch}`).bind(metadata, ownerId).all<{ id: string; fabric: string; collection: string }>();
  if (available.results.length !== items.length) throw new CatalogError("Uma referência desta proposta foi removida ou teve seu código alterado no acervo. Revise os itens antes de gerar o catálogo; nenhuma peça foi descartada.", 409);
  const colorResolver = await catalogColorResolver(ownerId);
  const contexts = new Map(available.results.map(product => [product.id, product]));
  for (const item of items) {
    const context = contexts.get(item.productId)!;
    for (const variation of item.variations) variation.colorSnapshot = colorResolver.match(variation.color, context.collection, context.fabric);
  }
  const name = requestedName || document.title;
  const client = text(document.customerSnapshot.name, "o cliente", CATALOG_LIMITS.client, true);
  const notes = text(document.notes, "as observações do catálogo", CATALOG_LIMITS.notes);
  const variations = items.flatMap(item => item.variations);
  const parts: string[] = [];
  let bytes = encoder.encode(metadata + notes + name + client).byteLength;
  for (let start = 0; start < variations.length; start += 64) {
    const part = JSON.stringify(variations.slice(start, start + 64));
    bytes += encoder.encode(part).byteLength;
    if (bytes > MAX_BYTES) throw new CatalogError("A seleção excede 16 MiB de informações. Reduza as observações ou divida a proposta antes de gerar o catálogo.", 413);
    parts.push(part);
  }
  const id = crypto.randomUUID(), token = crypto.randomUUID(), now = new Date().toISOString();
  const gate = "EXISTS (SELECT 1 FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ? AND status = 'committing' AND commit_token = ?)";
  const gateArgs = [ownerId, key, token];
  const statements = [
    db().prepare(`INSERT INTO catalog_save_operations (owner_id, operation_key, payload_hash, total_chunks, total_bytes, status, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, 'staging', ?, ?) ON CONFLICT(owner_id, operation_key) DO NOTHING`).bind(ownerId, key, payloadHash, encoder.encode(identity).byteLength, now, now),
    // Invalid status intentionally trips the CHECK and rolls back every write.
    db().prepare(`UPDATE catalog_save_operations SET status = CASE WHEN payload_hash = ? AND (status = 'complete' OR
      (status = 'staging' AND EXISTS (SELECT 1 FROM sales_documents WHERE owner_id = ? AND id = ? AND kind = 'proposal' AND revision = ?)
        AND (SELECT COUNT(*) ${productMatch}) = ?))
      THEN CASE WHEN status = 'complete' THEN 'complete' ELSE 'committing' END ELSE 'conflict' END,
      commit_token = CASE WHEN status = 'staging' THEN ? ELSE commit_token END, updated_at = ?
      WHERE owner_id = ? AND operation_key = ?`)
      .bind(payloadHash, ownerId, documentId, Number(expectedRevision), metadata, ownerId, items.length, token, now, ownerId, key),
    db().prepare(`INSERT INTO catalogs (id, owner_id, name, client, notes, presentation_json, revision, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, 1, ?, ? WHERE ${gate}`).bind(id, ownerId, name, client, notes, JSON.stringify(NEW_CATALOG_PRESENTATION), now, now, ...gateArgs),
    db().prepare(`INSERT INTO catalog_items (catalog_id, product_id, position, added_at, selected_photo_ids)
      SELECT ?, json_extract(value, '$.productId'), CAST(key AS INTEGER), ?, NULL FROM json_each(?) WHERE ${gate}`)
      .bind(id, now, metadata, ...gateArgs),
    ...parts.map(part => db().prepare(`INSERT INTO catalog_variations (catalog_id, product_id, color_key, color, quantity, notes, position, color_snapshot_json)
      SELECT ?, json_extract(value, '$.productId'), json_extract(value, '$.colorKey'), json_extract(value, '$.color'),
        json_extract(value, '$.quantity'), json_extract(value, '$.notes'), json_extract(value, '$.position'), json_extract(value, '$.colorSnapshot') FROM json_each(?) WHERE ${gate}`)
      .bind(id, part, ...gateArgs)),
    db().prepare(`UPDATE catalog_save_operations SET status = 'complete', catalog_id = ?, result_revision = 1, updated_at = ?
      WHERE owner_id = ? AND operation_key = ? AND status = 'committing' AND commit_token = ?`).bind(id, now, ...gateArgs),
  ];
  try { await db().batch(statements); }
  catch (error) {
    if (error instanceof Error && /catalog_operation_status_valid|FOREIGN KEY constraint failed/i.test(error.message)) throw conflict();
    throw error;
  }
  const result = await operation(ownerId, key);
  if (!result) throw conflict();
  return completed(ownerId, result, payloadHash);
}
