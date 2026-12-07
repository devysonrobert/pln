import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { CATALOG_LIMITS, normalizeColorKey, type CatalogSavePayload } from "./catalog-commercial";
import { getCatalog } from "./catalog-store";
import type { CatalogDetail, CatalogPresentation } from "./catalog-types";
import { NEW_CATALOG_PRESENTATION, resolveCatalogPresentation } from "./catalog-presentation";
import { catalogColorResolver } from "./color-store";

const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
const MAX_CHUNK_BYTES = 256 * 1024;
const MAX_CHUNKS = 256;
const encoder = new TextEncoder();
type OperationRow = {
  ownerId: string; key: string; sha256: string; totalChunks: number; totalBytes: number;
  status: "staging" | "committing" | "complete"; catalogId: string | null;
  revision: number | null; commitToken: string | null;
};
type CleanVariation = { color: string; colorKey: string; quantity: number | null; notes: string; position: number; colorSnapshot?: unknown; colorSnapshotDisabled?: boolean };
type CleanItem = { productId: string; expectedReference?: string; expectedProductUpdatedAt?: string; selectedPhotoIds: string[] | null | undefined; variations: CleanVariation[] };
type CleanSnapshot = { catalogId?: string; baseRevision?: number; name: string; client: string; notes: string; presentation?: CatalogPresentation; items: CleanItem[] };

function db(): D1Database {
  if (!env.DB) throw new CatalogError("O catálogo ainda está sendo preparado. Tente novamente.", 503);
  return env.DB;
}
const now = () => new Date().toISOString();
const conflict = () => new CatalogError("O catálogo ou suas referências foram alterados. Seu rascunho foi preservado; carregue a versão atual antes de salvar novamente.", 409);

function object(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError(message);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new CatalogError(`Informe ${label}.`);
    return "";
  }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const clean = value.trim();
  if (required && !clean) throw new CatalogError(`Informe ${label}.`);
  if (clean.length > max) throw new CatalogError(`O campo ${label} aceita até ${max} caracteres.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(clean)) throw new CatalogError(`O campo ${label} contém caracteres inválidos.`);
  return clean;
}
function operationKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(value)) throw new CatalogError("Identificador da operação inválido.");
  return value;
}
export async function selectionPayloadHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function operation(ownerId: string, key: string): Promise<OperationRow> {
  const row = await db().prepare(`SELECT owner_id AS ownerId, operation_key AS key, payload_hash AS sha256, total_chunks AS totalChunks,
    total_bytes AS totalBytes, status, catalog_id AS catalogId, result_revision AS revision, commit_token AS commitToken
    FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ?`).bind(ownerId, key).first<OperationRow>();
  if (!row) throw new CatalogError("A preparação desta gravação não foi encontrada. Reinicie o envio do rascunho.", 404);
  return row;
}
async function completedCatalog(ownerId: string, row: OperationRow): Promise<CatalogDetail> {
  if (!row.catalogId) throw new CatalogError("Esta operação ainda não foi concluída.", 409);
  try { return await getCatalog(ownerId, row.catalogId); }
  catch (error) {
    if (error instanceof CatalogError && error.status === 404) throw new CatalogError("O catálogo criado por esta operação foi excluído. Inicie uma nova operação para criar outro catálogo.", 410);
    throw error;
  }
}

export async function getCatalogSaveStatus(ownerId: string, rawKey: unknown) {
  const row = await operation(ownerId, operationKey(rawKey));
  return { key: row.key, status: row.status, catalogId: row.catalogId ?? undefined, revision: row.revision ?? undefined };
}

export async function beginCatalogSave(ownerId: string, input: unknown) {
  const value = object(input, "Informe os dados da preparação.");
  const key = operationKey(value.key);
  const sha256 = text(value.sha256, "a assinatura do conteúdo", 64, true).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new CatalogError("Assinatura de conteúdo inválida.");
  const totalChunks = value.totalChunks;
  const totalBytes = value.totalBytes;
  if (!Number.isInteger(totalChunks) || Number(totalChunks) < 1 || Number(totalChunks) > MAX_CHUNKS) throw new CatalogError("Quantidade de partes inválida.");
  if (!Number.isInteger(totalBytes) || Number(totalBytes) < 2 || Number(totalBytes) > MAX_PAYLOAD_BYTES) throw new CatalogError("O rascunho excede o tamanho de gravação permitido.", 413);
  const timestamp = now();
  await db().prepare(`INSERT INTO catalog_save_operations (owner_id, operation_key, payload_hash, total_chunks, total_bytes, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'staging', ?, ?) ON CONFLICT(owner_id, operation_key) DO NOTHING`)
    .bind(ownerId, key, sha256, Number(totalChunks), Number(totalBytes), timestamp, timestamp).run();
  const row = await operation(ownerId, key);
  if (row.sha256 !== sha256 || row.totalChunks !== totalChunks || row.totalBytes !== totalBytes) {
    throw new CatalogError("Esta operação já está vinculada a outro conteúdo. Confirme o resultado anterior e inicie uma nova gravação para o rascunho alterado.", 409);
  }
  const received = await db().prepare("SELECT chunk_index AS chunkIndex FROM catalog_save_chunks WHERE owner_id = ? AND operation_key = ? ORDER BY chunk_index")
    .bind(ownerId, key).all<{ chunkIndex: number }>();
  // Bound cleanup to this owner's abandoned staging operations; completed identities are retained.
  await db().prepare(`DELETE FROM catalog_save_operations WHERE owner_id = ? AND operation_key IN (
    SELECT operation_key FROM catalog_save_operations WHERE owner_id = ? AND operation_key <> ? AND status = 'staging' AND updated_at < ? LIMIT 10
  )`).bind(ownerId, ownerId, key, new Date(Date.now() - 7 * 86400_000).toISOString()).run();
  return { key, status: row.status, receivedChunks: received.results.map(part => Number(part.chunkIndex)), catalogId: row.catalogId ?? undefined, revision: row.revision ?? undefined };
}

export async function putCatalogSaveChunk(ownerId: string, rawKey: unknown, rawIndex: unknown, input: unknown) {
  const key = operationKey(rawKey);
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= MAX_CHUNKS) throw new CatalogError("Parte do envio inválida.");
  const row = await operation(ownerId, key);
  if (index >= row.totalChunks) throw new CatalogError("Esta parte não pertence ao envio preparado.");
  const value = object(input, "Informe o conteúdo da parte.");
  if (typeof value.content !== "string" || !value.content.length || encoder.encode(value.content).byteLength > MAX_CHUNK_BYTES) {
    throw new CatalogError("Cada parte deve conter até 256 KiB de dados.", 413);
  }
  const contentBytes = encoder.encode(value.content);
  if (contentBytes.byteLength > row.totalBytes || new TextDecoder("utf-8", { fatal: true }).decode(contentBytes) !== value.content) {
    throw new CatalogError("A parte excede o tamanho preparado ou contém uma sequência de texto inválida.", 413);
  }
  if (row.status === "complete") return { received: true, index, status: "complete" };
  const hash = await selectionPayloadHash(value.content);
  await db().batch([
    db().prepare(`INSERT INTO catalog_save_chunks (owner_id, operation_key, chunk_index, content_hash, content)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM catalog_save_operations op WHERE op.owner_id = ? AND op.operation_key = ? AND op.status = 'staging'
        AND (SELECT COALESCE(SUM(length(CAST(part.content AS BLOB))), 0) FROM catalog_save_chunks part
          WHERE part.owner_id = op.owner_id AND part.operation_key = op.operation_key) + ? <= op.total_bytes)
      ON CONFLICT(owner_id, operation_key, chunk_index) DO NOTHING`).bind(ownerId, key, index, hash, value.content, ownerId, key, contentBytes.byteLength),
    db().prepare("UPDATE catalog_save_operations SET updated_at = ? WHERE owner_id = ? AND operation_key = ? AND status = 'staging'")
      .bind(now(), ownerId, key),
  ]);
  const stored = await db().prepare("SELECT content_hash AS hash FROM catalog_save_chunks WHERE owner_id = ? AND operation_key = ? AND chunk_index = ?")
    .bind(ownerId, key, index).first<{ hash: string }>();
  if (stored && stored.hash !== hash) throw new CatalogError("Esta parte já foi recebida com outro conteúdo. Reinicie a gravação com uma nova operação.", 409);
  if (!stored && (await operation(ownerId, key)).status !== "complete") throw new CatalogError("As partes recebidas excedem o tamanho preparado. Reinicie a gravação com o rascunho correto.", 409);
  return { received: true, index, status: stored ? "staging" : "complete" };
}

export async function discardCatalogSave(ownerId: string, rawKey: unknown) {
  const key = operationKey(rawKey);
  const row = await operation(ownerId, key);
  if (row.status === "complete") return { discarded: false, status: "complete" };
  const result = await db().prepare("DELETE FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ? AND status = 'staging'").bind(ownerId, key).run();
  if (result.meta.changes) return { discarded: true, status: "discarded" };
  // A commit can finish between the status read and DELETE; never report it as discarded.
  try { return { discarded: false, status: (await operation(ownerId, key)).status }; }
  catch (error) {
    if (error instanceof CatalogError && error.status === 404) return { discarded: true, status: "discarded" };
    throw error;
  }
}

function cleanSnapshot(input: unknown): CleanSnapshot {
  const raw = object(input, "O rascunho do catálogo é inválido.");
  let presentation: CatalogPresentation | undefined;
  if (raw.presentation !== undefined) {
    const settings = object(raw.presentation, "As preferências de apresentação são inválidas.");
    for (const key of Object.keys(NEW_CATALOG_PRESENTATION)) if (settings[key] !== undefined && typeof settings[key] !== "boolean") throw new CatalogError("As preferências de apresentação devem ser opções ativadas ou desativadas.");
    presentation = resolveCatalogPresentation(settings as Partial<CatalogPresentation>);
  }
  const catalogId = raw.catalogId === undefined ? undefined : text(raw.catalogId, "o catálogo", 128, true);
  const baseRevision = raw.baseRevision;
  if (catalogId && (!Number.isSafeInteger(baseRevision) || Number(baseRevision) < 0)) throw new CatalogError("Carregue a revisão atual do catálogo antes de editar.", 409);
  if (!Array.isArray(raw.items) || !raw.items.length || raw.items.length > CATALOG_LIMITS.references) throw new CatalogError(`Selecione de 1 a ${CATALOG_LIMITS.references} referências para concluir o catálogo.`);
  const productIds = new Set<string>();
  let totalVariations = 0;
  let totalQuantity = 0;
  const items = raw.items.map((itemValue, itemIndex): CleanItem => {
    const item = object(itemValue, `A referência ${itemIndex + 1} é inválida.`);
    const productId = text(item.productId, "o identificador da referência", 128, true);
    const expectedReference = item.expectedReference === undefined ? undefined : text(item.expectedReference, "a referência revisada", 80, true);
    const expectedProductUpdatedAt = item.expectedProductUpdatedAt === undefined ? undefined : text(item.expectedProductUpdatedAt, "a revisão do cadastro", 64, true);
    if (productIds.has(productId)) throw new CatalogError("Uma referência está repetida na seleção. Reúna suas cores na mesma ficha.");
    productIds.add(productId);
    if (!Array.isArray(item.variations)) throw new CatalogError("As variações comerciais devem ser uma lista.");
    totalVariations += item.variations.length;
    if (totalVariations > CATALOG_LIMITS.variations) throw new CatalogError(`O catálogo aceita até ${CATALOG_LIMITS.variations.toLocaleString("pt-BR")} variações comerciais.`);
    const colorKeys = new Set<string>();
    const variations = item.variations.map((variationValue, position): CleanVariation => {
      const variation = object(variationValue, "Uma variação comercial é inválida.");
      const color = text(variation.color, "a cor", CATALOG_LIMITS.color, true);
      if (/[\r\n\t]/.test(color)) throw new CatalogError("Informe uma cor comercial por variação.");
      const colorKey = normalizeColorKey(color);
      if (colorKeys.has(colorKey)) throw new CatalogError(`A cor ${color} está repetida na mesma referência. Resolva a duplicidade antes de salvar.`);
      colorKeys.add(colorKey);
      const quantity = variation.quantity;
      if (quantity !== null && (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1)) throw new CatalogError(`A quantidade da cor ${color} deve ser um inteiro positivo ou permanecer não informada.`);
      if (quantity !== null) {
        totalQuantity += quantity as number;
        if (!Number.isSafeInteger(totalQuantity)) throw new CatalogError("A soma das quantidades excede o limite de precisão permitido.");
      }
      if (variation.colorSnapshotDisabled !== undefined && typeof variation.colorSnapshotDisabled !== "boolean") throw new CatalogError("A opção de exibir a amostra deve estar ativada ou desativada.");
      if (variation.colorSnapshotDisabled === true && variation.colorSnapshot != null) throw new CatalogError("Uma cor desativada não pode conter uma amostra selecionada.");
      return { color, colorKey, quantity: quantity as number | null, notes: text(variation.notes, "a observação da variação", CATALOG_LIMITS.variationNotes), position, ...(variation.colorSnapshot !== undefined ? { colorSnapshot: variation.colorSnapshot } : {}), ...(variation.colorSnapshotDisabled !== undefined ? { colorSnapshotDisabled: variation.colorSnapshotDisabled as boolean } : {}) };
    });
    let selectedPhotoIds: string[] | null | undefined;
    if (item.selectedPhotoIds === undefined || item.selectedPhotoIds === null) selectedPhotoIds = item.selectedPhotoIds;
    else {
      if (!Array.isArray(item.selectedPhotoIds) || item.selectedPhotoIds.length > CATALOG_LIMITS.photos) throw new CatalogError(`Selecione até ${CATALOG_LIMITS.photos} fotos por referência.`);
      selectedPhotoIds = item.selectedPhotoIds.map(photoId => text(photoId, "a fotografia", 128, true));
      if (new Set(selectedPhotoIds).size !== selectedPhotoIds.length) throw new CatalogError("Uma fotografia está repetida na ficha.");
    }
    return { productId, variations, selectedPhotoIds, expectedReference, expectedProductUpdatedAt };
  });
  return { catalogId, baseRevision: catalogId ? Number(baseRevision) : undefined, name: text(raw.name, "o nome do catálogo", CATALOG_LIMITS.name, true),
    client: text(raw.client, "o cliente", CATALOG_LIMITS.client), notes: text(raw.notes, "as observações gerais", CATALOG_LIMITS.notes), presentation, items };
}

export async function commitCatalogSave(ownerId: string, rawKey: unknown): Promise<CatalogDetail> {
  const key = operationKey(rawKey);
  const op = await operation(ownerId, key);
  if (op.status === "complete") return completedCatalog(ownerId, op);
  const parts = await db().prepare("SELECT chunk_index AS chunkIndex, content FROM catalog_save_chunks WHERE owner_id = ? AND operation_key = ? ORDER BY chunk_index")
    .bind(ownerId, key).all<{ chunkIndex: number; content: string }>();
  if (parts.results.length !== op.totalChunks || parts.results.some((part, index) => part.chunkIndex !== index)) {
    const current = await operation(ownerId, key);
    if (current.status === "complete") return completedCatalog(ownerId, current);
    throw new CatalogError("O envio ainda está incompleto. Retome as partes pendentes antes de salvar.", 409);
  }
  const payload = parts.results.map(part => part.content).join("");
  if (encoder.encode(payload).byteLength !== op.totalBytes || await selectionPayloadHash(payload) !== op.sha256) throw new CatalogError("O conteúdo recebido não corresponde ao rascunho preparado. Reinicie o envio.", 409);
  let input: unknown;
  try { input = JSON.parse(payload); } catch { throw new CatalogError("O rascunho enviado não contém dados JSON válidos."); }
  const clean = cleanSnapshot(input);
  const previous = clean.catalogId ? await getCatalog(ownerId, clean.catalogId) : undefined;
  if (previous && Number(previous.revision) !== clean.baseRevision) {
    const current = await operation(ownerId, key);
    if (current.status === "complete") return completedCatalog(ownerId, current);
    throw conflict();
  }
  const previousItems = new Map(previous?.items.map(item => [item.id, item]) ?? []);
  for (const item of clean.items) {
    if (item.selectedPhotoIds === undefined) item.selectedPhotoIds = previousItems.get(item.productId)?.selectedPhotoIds ?? null;
  }
  const metadata = JSON.stringify(clean.items.map(item => ({ productId: item.productId, selectedPhotoIds: item.selectedPhotoIds,
    expectedReference: item.expectedReference, expectedProductUpdatedAt: item.expectedProductUpdatedAt })));
  const productsMatch = `FROM json_each(?) item JOIN products p ON p.id = json_extract(item.value, '$.productId') AND p.owner_id = ?
    WHERE (json_extract(item.value, '$.expectedReference') IS NULL OR p.reference = json_extract(item.value, '$.expectedReference'))
      AND (json_extract(item.value, '$.expectedProductUpdatedAt') IS NULL OR p.updated_at = json_extract(item.value, '$.expectedProductUpdatedAt'))`;
  const found = await db().prepare(`SELECT p.id, p.fabric, p.collection ${productsMatch}`).bind(metadata, ownerId).all<{ id: string; fabric: string; collection: string }>();
  if (found.results.length !== clean.items.length) throw new CatalogError("Uma ou mais referências foram alteradas ou não estão disponíveis no seu acervo. Revise a seleção antes de salvar.", 409);
  const colorResolver = await catalogColorResolver(ownerId);
  const productContext = new Map(found.results.map(product => [product.id, product]));
  for (const item of clean.items) {
    const before = new Map((previousItems.get(item.productId)?.variations ?? []).map(variation => [normalizeColorKey(variation.color), variation]));
    const product = productContext.get(item.productId)!;
    for (const variation of item.variations) {
      const prior = before.get(variation.colorKey);
      if (variation.colorSnapshotDisabled === true) variation.colorSnapshot = { disabled: true };
      else if (variation.colorSnapshot != null) variation.colorSnapshot = colorResolver.verify(variation.colorSnapshot);
      else if (variation.colorSnapshotDisabled === false) variation.colorSnapshot = colorResolver.match(variation.color, product.collection, product.fabric);
      else if (prior?.colorSnapshotDisabled) variation.colorSnapshot = { disabled: true };
      else variation.colorSnapshot = prior?.colorSnapshot ?? colorResolver.match(variation.color, product.collection, product.fabric);
    }
  }
  const presentation = clean.presentation ?? (previous ? resolveCatalogPresentation(previous.presentation) : NEW_CATALOG_PRESENTATION);
  const invalidPhotos = await db().prepare(`SELECT COUNT(*) AS count FROM json_each(?) item, json_each(json_extract(item.value, '$.selectedPhotoIds')) selected
    WHERE NOT EXISTS (SELECT 1 FROM photos ph WHERE ph.id = selected.value AND ph.product_id = json_extract(item.value, '$.productId') AND ph.owner_id = ?)`)
    .bind(metadata, ownerId).first<{ count: number }>();
  if (Number(invalidPhotos?.count)) throw new CatalogError("Uma fotografia selecionada foi removida ou não pertence à referência. Revise as fotos antes de salvar.", 409);

  const catalogId = clean.catalogId ?? crypto.randomUUID();
  const revision = (clean.baseRevision ?? 0) + 1;
  const timestamp = now();
  const token = crypto.randomUUID();
  const gate = "EXISTS (SELECT 1 FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ? AND status = 'committing' AND commit_token = ?)";
  const gateArgs = [ownerId, key, token];
  const revisionCheck = clean.catalogId
    ? "EXISTS (SELECT 1 FROM catalogs WHERE id = ? AND owner_id = ? AND revision = ?)"
    : "NOT EXISTS (SELECT 1 FROM catalogs WHERE id = ?)";
  const revisionArgs = clean.catalogId ? [catalogId, ownerId, clean.baseRevision!] : [catalogId];
  // The CHECK constraint intentionally aborts the entire D1 batch on stale revision
  // or a product/photo deletion racing validation. No partial catalog is visible.
  const statements = [db().prepare(`UPDATE catalog_save_operations SET status = CASE WHEN ${revisionCheck}
      AND (SELECT COUNT(*) ${productsMatch}) = ?
      AND NOT EXISTS (SELECT 1 FROM json_each(?) item, json_each(json_extract(item.value, '$.selectedPhotoIds')) selected
        WHERE NOT EXISTS (SELECT 1 FROM photos ph WHERE ph.id = selected.value AND ph.product_id = json_extract(item.value, '$.productId') AND ph.owner_id = ?))
      THEN 'committing' ELSE 'conflict' END, commit_token = ?, updated_at = ?
      WHERE owner_id = ? AND operation_key = ? AND status = 'staging'`)
    .bind(...revisionArgs, metadata, ownerId, clean.items.length, metadata, ownerId, token, timestamp, ownerId, key)];
  if (clean.catalogId) {
    statements.push(db().prepare(`UPDATE catalogs SET name = ?, client = ?, notes = ?, presentation_json = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND revision = ? AND ${gate}`)
      .bind(clean.name, clean.client, clean.notes, JSON.stringify(presentation), timestamp, catalogId, ownerId, clean.baseRevision!, ...gateArgs));
  } else {
    statements.push(db().prepare(`INSERT INTO catalogs (id, owner_id, name, client, notes, presentation_json, revision, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, 1, ?, ? WHERE ${gate}`)
      .bind(catalogId, ownerId, clean.name, clean.client, clean.notes, JSON.stringify(presentation), timestamp, timestamp, ...gateArgs));
  }
  statements.push(
    db().prepare(`DELETE FROM catalog_variations WHERE catalog_id = ? AND ${gate}`).bind(catalogId, ...gateArgs),
    db().prepare(`INSERT INTO catalog_items (catalog_id, product_id, position, added_at, selected_photo_ids)
      SELECT ?, json_extract(value, '$.productId'), CAST(key AS INTEGER), ?, json_extract(value, '$.selectedPhotoIds') FROM json_each(?) WHERE ${gate}
      ON CONFLICT(catalog_id, product_id) DO UPDATE SET position = excluded.position, selected_photo_ids = excluded.selected_photo_ids`)
      .bind(catalogId, timestamp, metadata, ...gateArgs),
    db().prepare(`DELETE FROM catalog_items WHERE catalog_id = ? AND product_id NOT IN (SELECT json_extract(value, '$.productId') FROM json_each(?)) AND ${gate}`)
      .bind(catalogId, metadata, ...gateArgs),
  );
  const variationRows = clean.items.flatMap(item => item.variations.map(variation => ({ productId: item.productId, ...variation })));
  for (let start = 0; start < variationRows.length; start += 64) {
    statements.push(db().prepare(`INSERT INTO catalog_variations (catalog_id, product_id, color_key, color, quantity, notes, position, color_snapshot_json)
      SELECT ?, json_extract(value, '$.productId'), json_extract(value, '$.colorKey'), json_extract(value, '$.color'),
      json_extract(value, '$.quantity'), json_extract(value, '$.notes'), json_extract(value, '$.position'), json_extract(value, '$.colorSnapshot') FROM json_each(?) WHERE ${gate}`)
      .bind(catalogId, JSON.stringify(variationRows.slice(start, start + 64)), ...gateArgs));
  }
  statements.push(
    db().prepare("UPDATE catalog_save_operations SET status = 'complete', catalog_id = ?, result_revision = ?, updated_at = ? WHERE owner_id = ? AND operation_key = ? AND status = 'committing' AND commit_token = ?")
      .bind(catalogId, revision, timestamp, ...gateArgs),
    db().prepare(`DELETE FROM catalog_save_chunks WHERE owner_id = ? AND operation_key = ? AND EXISTS (
      SELECT 1 FROM catalog_save_operations WHERE owner_id = ? AND operation_key = ? AND status = 'complete' AND commit_token = ?)`)
      .bind(ownerId, key, ...gateArgs),
  );
  try { await db().batch(statements); }
  catch (error) {
    if (error instanceof Error && /catalog_operation_status_valid|FOREIGN KEY constraint failed/i.test(error.message)) throw conflict();
    throw error;
  }
  const saved = await operation(ownerId, key);
  if (saved.status !== "complete") throw new CatalogError("A gravação não foi concluída. Seu rascunho foi preservado; tente novamente.", 409);
  return completedCatalog(ownerId, saved);
}

/** Keeps legacy API/MCP mutations on the same atomic revision-aware write path. */
export async function saveCatalogSnapshot(ownerId: string, payload: CatalogSavePayload, key = crypto.randomUUID()): Promise<CatalogDetail> {
  const serialized = JSON.stringify(payload);
  const parts: string[] = [];
  for (let start = 0; start < serialized.length;) {
    let end = Math.min(start + 64_000, serialized.length);
    const code = serialized.charCodeAt(end - 1);
    if (end < serialized.length && code >= 0xD800 && code <= 0xDBFF) end--;
    parts.push(serialized.slice(start, end)); start = end;
  }
  const state = await beginCatalogSave(ownerId, { key, sha256: await selectionPayloadHash(serialized), totalChunks: parts.length, totalBytes: encoder.encode(serialized).byteLength });
  if (state.status !== "complete") {
    for (let index = 0; index < parts.length; index++) {
      if (!state.receivedChunks.includes(index)) await putCatalogSaveChunk(ownerId, key, index, { content: parts[index] });
    }
  }
  return commitCatalogSave(ownerId, key);
}
