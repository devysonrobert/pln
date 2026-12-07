import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { normalizePortfolioText, portfolioSearchTerms, validatePortfolioSourceRecord } from "./portfolio-csv";
import {
  PORTFOLIO_LIMITS, emptyPortfolioMeasures,
  type PortfolioDashboard, type PortfolioDimension, type PortfolioFilters, type PortfolioImportStatus,
  type PortfolioMeasures, type PortfolioRanking, type PortfolioRow, type PortfolioSnapshot,
  type PortfolioMetric, type PortfolioQueryInput, type PortfolioRankingPage, type PortfolioSectionResponse,
} from "./portfolio-types";

const encoder = new TextEncoder();
const RANK_LIMIT = 5_000;
const FACET_LIMIT = 5_000;
const now = () => new Date().toISOString();

function db(): D1Database {
  if (!env.DB) throw new CatalogError("A carteira ainda está sendo preparada. Tente novamente.", 503);
  return env.DB;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Informe um objeto de dados válido.");
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, maximum = 250, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new CatalogError(`Informe ${label}.`);
    return "";
  }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const clean = value.trim();
  if ((required && !clean) || clean.length > maximum || /[\u0000-\u001F\u007F]/.test(clean)) throw new CatalogError(`O campo ${label} é inválido.`);
  return clean;
}
function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new CatalogError(`O campo ${label} é inválido.`);
  return value;
}
function date(value: unknown): string {
  const clean = text(value, "data da posição", 10, true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) throw new CatalogError("Informe uma data válida para a posição da carteira.");
  const parsed = new Date(`${clean}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== clean || clean < "2000-01-01" || clean > "2100-12-31") throw new CatalogError("Informe uma data válida para a posição da carteira.");
  return clean;
}
function snapshotId(value: unknown): string { return text(value, "identificador da importação", 128, true); }
async function hash(content: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(content))), byte => byte.toString(16).padStart(2, "0")).join("");
}

const snapshotColumns = `s.id, s.file_name AS fileName, s.file_hash AS fileHash, s.as_of_date AS asOfDate, s.encoding,
  s.status, s.total_rows AS totalRows, s.chunk_count AS chunkCount, s.created_at AS createdAt, s.committed_at AS committedAt,
  CASE WHEN s.status = 'complete' THEN s.total_rows ELSE
    (SELECT COALESCE(SUM(c.row_count), 0) FROM portfolio_chunks c WHERE c.owner_id = s.owner_id AND c.snapshot_id = s.id) END AS receivedRows`;
type SnapshotInternal = PortfolioSnapshot & { headersJson: string };

async function getSnapshot(ownerId: string, id: string): Promise<SnapshotInternal> {
  const row = await db().prepare(`SELECT ${snapshotColumns}, s.headers_json AS headersJson
    FROM portfolio_snapshots s WHERE s.owner_id = ? AND s.id = ?`).bind(ownerId, id).first<SnapshotInternal>();
  if (!row) throw new CatalogError("Importação da carteira não encontrada.", 404);
  return row;
}
function publicSnapshot(row: SnapshotInternal): PortfolioSnapshot {
  const { headersJson: _headers, ...snapshot } = row;
  return snapshot;
}
export async function getPortfolioImportStatus(ownerId: string, rawId: unknown): Promise<PortfolioImportStatus> {
  const row = await getSnapshot(ownerId, snapshotId(rawId));
  const chunks = await db().prepare("SELECT chunk_index AS part FROM portfolio_chunks WHERE owner_id = ? AND snapshot_id = ? ORDER BY chunk_index")
    .bind(ownerId, row.id).all<{ part: number }>();
  return { snapshot: publicSnapshot(row), receivedChunks: chunks.results.map(chunk => chunk.part), alreadyImported: row.status === "complete" };
}

export async function beginPortfolioImport(ownerId: string, input: unknown): Promise<PortfolioImportStatus> {
  const value = object(input);
  const fileName = text(value.fileName, "nome do arquivo", 240, true);
  if (!/\.csv$/i.test(fileName)) throw new CatalogError("Selecione um arquivo CSV exportado do ERP.");
  const fileHash = text(value.fileHash, "assinatura do arquivo", 64, true).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(fileHash)) throw new CatalogError("Assinatura do arquivo inválida.");
  const totalRows = integer(value.totalRows, "quantidade de linhas", 1, PORTFOLIO_LIMITS.rows);
  const chunkCount = integer(value.chunkCount, "quantidade de partes", Math.ceil(totalRows / PORTFOLIO_LIMITS.chunkRows), Math.min(totalRows, PORTFOLIO_LIMITS.chunks));
  const asOfDate = date(value.asOfDate);
  if (value.encoding !== "UTF-8" && value.encoding !== "Windows-1252") throw new CatalogError("Codificação do CSV não reconhecida.");
  if (!Array.isArray(value.headers) || !value.headers.length || value.headers.length > PORTFOLIO_LIMITS.columns) throw new CatalogError("Cabeçalhos do CSV inválidos.");
  const headers = value.headers.map(header => text(header, "cabeçalho", 100, true));
  if (new Set(headers).size !== headers.length) throw new CatalogError("O CSV contém cabeçalhos repetidos.");
  const headersJson = JSON.stringify(headers);
  const timestamp = now();
  const id = crypto.randomUUID();
  await db().prepare(`INSERT INTO portfolio_snapshots
    (id, owner_id, file_name, file_hash, as_of_date, encoding, headers_json, total_rows, chunk_count, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'staging', ?, ?) ON CONFLICT(owner_id, file_hash) DO NOTHING`)
    .bind(id, ownerId, fileName, fileHash, asOfDate, value.encoding, headersJson, totalRows, chunkCount, timestamp, timestamp).run();
  const stored = await db().prepare(`SELECT ${snapshotColumns}, s.headers_json AS headersJson FROM portfolio_snapshots s WHERE s.owner_id = ? AND s.file_hash = ?`)
    .bind(ownerId, fileHash).first<SnapshotInternal>();
  if (!stored) throw new CatalogError("Não foi possível iniciar a importação.", 500);
  // Re-uploading a completed file neither makes a new position nor changes which position is current.
  if (stored.totalRows !== totalRows || stored.chunkCount !== chunkCount || stored.headersJson !== headersJson) throw new CatalogError("Este arquivo já foi preparado com outra estrutura. Retome a importação original ou selecione o arquivo atualizado.", 409);
  // A resume on a later day keeps the original position date; the client displays the returned date.
  return getPortfolioImportStatus(ownerId, stored.id);
}

const rowMappings: [string, string][] = [
  ["source_row", "sourceRow"], ["company_code", "companyCode"], ["company_name", "companyName"], ["order_code", "orderCode"],
  ["economic_group", "economicGroup"], ["economic_group_key", "economicGroupKey"], ["article_code", "articleCode"], ["article", "article"],
  ["reference", "reference"], ["color_code", "colorCode"], ["color", "color"], ["collection", "collection"], ["is_saldos", "isSaldos"],
  ["delivery_date", "deliveryDate"], ["delivery_year", "deliveryYear"], ["delivery_month", "deliveryMonth"],
  ["sold_quantity", "soldQuantity"], ["invoiced_quantity", "invoicedQuantity"], ["balance_quantity", "balanceQuantity"],
  ["canceled_quantity", "canceledQuantity"], ["reserved_quantity", "reservedQuantity"], ["sold_value_cents", "soldValueCents"],
  ["invoiced_value_cents", "invoicedValueCents"], ["balance_value_cents", "balanceValueCents"], ["canceled_value_cents", "canceledValueCents"],
  ["search_text", "searchText"],
];

export async function putPortfolioImportChunk(ownerId: string, rawId: unknown, rawIndex: unknown, input: unknown) {
  const id = snapshotId(rawId);
  const index = typeof rawIndex === "string" && /^\d+$/.test(rawIndex) ? Number(rawIndex) : rawIndex;
  integer(index, "parte da importação", 0, PORTFOLIO_LIMITS.chunks - 1);
  const value = object(input);
  if (!Array.isArray(value.records) || !value.records.length || value.records.length > PORTFOLIO_LIMITS.chunkRows) throw new CatalogError(`Envie de 1 a ${PORTFOLIO_LIMITS.chunkRows} linhas por parte.`);
  const bytes = encoder.encode(JSON.stringify(value.records)).byteLength;
  if (bytes > PORTFOLIO_LIMITS.chunkBytes) throw new CatalogError("Esta parte do CSV é grande demais. Reduza o tamanho do lote.", 413);
  const snapshot = await getSnapshot(ownerId, id);
  if (Number(index) >= snapshot.chunkCount) throw new CatalogError("Parte fora da sequência preparada.");
  const expectedHeaders = new Set<string>(JSON.parse(snapshot.headersJson));
  let rows: PortfolioRow[];
  try {
    rows = value.records.map(record => {
      const row = validatePortfolioSourceRecord(record);
      if (Object.keys(row.raw).some(header => !expectedHeaders.has(header)) || Object.keys(row.raw).length !== expectedHeaders.size) throw new Error(`Linha ${row.sourceRow}: os campos não correspondem aos cabeçalhos preparados.`);
      return { ...row, raw: Object.fromEntries(Object.entries(row.raw).sort(([a], [b]) => a.localeCompare(b))) };
    });
  } catch (error) { throw new CatalogError(error instanceof Error ? error.message : "Uma linha do CSV é inválida."); }
  if (new Set(rows.map(row => row.sourceRow)).size !== rows.length) throw new CatalogError("Há números de linha repetidos nesta parte do CSV.");
  const contentHash = await hash(JSON.stringify(rows));
  const previous = await db().prepare("SELECT content_hash AS hash FROM portfolio_chunks WHERE owner_id = ? AND snapshot_id = ? AND chunk_index = ?")
    .bind(ownerId, id, Number(index)).first<{ hash: string }>();
  if (previous) {
    if (previous.hash !== contentHash) throw new CatalogError("Esta parte já foi recebida com outro conteúdo. Selecione o arquivo correto.", 409);
    return { received: true as const, index: Number(index) };
  }
  if (snapshot.status !== "staging") throw new CatalogError("Esta posição da carteira já foi concluída.", 409);
  const token = crypto.randomUUID();
  const canonical = JSON.stringify(rows.map(row => ({ ...row, economicGroupKey: normalizePortfolioText(row.economicGroup) })));
  if (encoder.encode(canonical).byteLength > 1_900_000) throw new CatalogError("Esta parte contém campos muito extensos. Reduza o tamanho do lote e retome o envio.", 413);
  try {
    await db().batch([
      db().prepare(`INSERT INTO portfolio_chunks (owner_id, snapshot_id, chunk_index, content_hash, row_count, byte_count, write_token)
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM portfolio_snapshots s
          WHERE s.owner_id = ? AND s.id = ? AND s.status = 'staging'
            AND (SELECT COALESCE(SUM(c.row_count), 0) FROM portfolio_chunks c WHERE c.owner_id = s.owner_id AND c.snapshot_id = s.id) + ? <= s.total_rows
            AND (SELECT COALESCE(SUM(c.byte_count), 0) FROM portfolio_chunks c WHERE c.owner_id = s.owner_id AND c.snapshot_id = s.id) + ? <= ?)
        ON CONFLICT(owner_id, snapshot_id, chunk_index) DO NOTHING`)
        .bind(ownerId, id, Number(index), contentHash, rows.length, bytes, token, ownerId, id, rows.length, bytes, PORTFOLIO_LIMITS.fileBytes * 4),
      db().prepare(`INSERT INTO portfolio_rows (owner_id, snapshot_id, chunk_index, ${rowMappings.map(([column]) => column).join(", ")}, row_json)
        SELECT ?, ?, ?, ${rowMappings.map(([, property]) => `json_extract(j.value, '$.${property}')`).join(", ")}, j.value
        FROM json_each(?) j WHERE EXISTS (SELECT 1 FROM portfolio_chunks c
          JOIN portfolio_snapshots s ON s.owner_id = c.owner_id AND s.id = c.snapshot_id
          WHERE c.owner_id = ? AND c.snapshot_id = ? AND c.chunk_index = ? AND c.write_token = ? AND s.status = 'staging')`)
        .bind(ownerId, id, Number(index), canonical, ownerId, id, Number(index), token),
      db().prepare("UPDATE portfolio_snapshots SET updated_at = ? WHERE owner_id = ? AND id = ? AND status = 'staging'").bind(now(), ownerId, id),
    ]);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: portfolio_rows/i.test(error.message)) throw new CatalogError("Uma linha de origem já existe em outra parte do arquivo. Reinicie o envio com a sequência original.", 409);
    throw error;
  }
  const stored = await db().prepare("SELECT content_hash AS hash FROM portfolio_chunks WHERE owner_id = ? AND snapshot_id = ? AND chunk_index = ?")
    .bind(ownerId, id, Number(index)).first<{ hash: string }>();
  if (!stored || stored.hash !== contentHash) throw new CatalogError("O envio não corresponde à sequência ou ao tamanho da importação preparada.", 409);
  return { received: true as const, index: Number(index) };
}

const measureSql = `COALESCE(SUM(r.sold_quantity), 0) AS soldQuantity, COALESCE(SUM(r.invoiced_quantity), 0) AS invoicedQuantity,
  COALESCE(SUM(r.balance_quantity), 0) AS balanceQuantity, COALESCE(SUM(r.canceled_quantity), 0) AS canceledQuantity,
  COALESCE(SUM(r.reserved_quantity), 0) AS reservedQuantity, COALESCE(SUM(r.sold_value_cents), 0) AS soldValueCents,
  COALESCE(SUM(r.invoiced_value_cents), 0) AS invoicedValueCents, COALESCE(SUM(r.balance_value_cents), 0) AS balanceValueCents,
  COALESCE(SUM(r.canceled_value_cents), 0) AS canceledValueCents, COUNT(*) AS rowCount,
  COUNT(DISTINCT json_array(r.company_code, r.order_code)) AS orderCount, COUNT(DISTINCT r.reference) AS referenceCount`;
function measures<T extends PortfolioMeasures>(row: T): T {
  for (const key of Object.keys(emptyPortfolioMeasures()) as (keyof PortfolioMeasures)[]) {
    if (!Number.isSafeInteger(row[key]) || row[key] < 0) throw new CatalogError("Os totais da carteira excedem a precisão permitida. Revise o arquivo.", 422);
  }
  return row;
}

export async function commitPortfolioImport(ownerId: string, rawId: unknown): Promise<PortfolioSnapshot> {
  const id = snapshotId(rawId);
  let snapshot = await getSnapshot(ownerId, id);
  if (snapshot.status === "complete") return publicSnapshot(snapshot);
  const parts = await db().prepare("SELECT COUNT(*) AS count, COALESCE(SUM(row_count), 0) AS rows, MIN(chunk_index) AS first, MAX(chunk_index) AS last FROM portfolio_chunks WHERE owner_id = ? AND snapshot_id = ?")
    .bind(ownerId, id).first<{ count: number; rows: number; first: number | null; last: number | null }>();
  if (!parts || parts.count !== snapshot.chunkCount || parts.rows !== snapshot.totalRows || parts.first !== 0 || parts.last !== snapshot.chunkCount - 1) throw new CatalogError("O envio está incompleto. Retome as partes pendentes antes de atualizar a carteira.", 409);
  const totals = await db().prepare(`SELECT ${measureSql} FROM portfolio_rows r WHERE r.owner_id = ? AND r.snapshot_id = ?`)
    .bind(ownerId, id).first<PortfolioMeasures>();
  if (!totals || totals.rowCount !== snapshot.totalRows) throw new CatalogError("A contagem das linhas não confere com a preparação. Retome o envio.", 409);
  measures(totals);
  const timestamp = now();
  await db().prepare(`UPDATE portfolio_snapshots SET status = 'complete', committed_at = ?, updated_at = ?
    WHERE owner_id = ? AND id = ? AND status = 'staging'
      AND (SELECT COUNT(*) FROM portfolio_chunks c WHERE c.owner_id = portfolio_snapshots.owner_id AND c.snapshot_id = portfolio_snapshots.id) = chunk_count
      AND (SELECT COUNT(*) FROM portfolio_rows r WHERE r.owner_id = portfolio_snapshots.owner_id AND r.snapshot_id = portfolio_snapshots.id) = total_rows`)
    .bind(timestamp, timestamp, ownerId, id).run();
  snapshot = await getSnapshot(ownerId, id);
  if (snapshot.status !== "complete") throw new CatalogError("A carteira ainda não está pronta para confirmação. Retome o envio.", 409);
  return publicSnapshot(snapshot);
}

function queryInteger(value: unknown, fallback: number, min: number, max: number, label: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return integer(number, label, min, max);
}
function filters(input: Partial<Record<keyof PortfolioFilters, unknown>>): PortfolioFilters {
  if (input.scope !== undefined && input.scope !== "regular" && input.scope !== "saldos") throw new CatalogError("Selecione Coleções ou SALDOS.");
  const q = text(input.q, "busca", 250);
  if (portfolioSearchTerms(q).length > 20) throw new CatalogError("Use até 20 termos na busca.");
  return {
    snapshotId: text(input.snapshotId, "posição", 128), year: queryInteger(input.year, 2026, 1900, 2200, "ano"),
    month: input.month === undefined || input.month === null || input.month === "" ? null : queryInteger(input.month, 1, 1, 12, "mês"),
    scope: input.scope === "saldos" ? "saldos" : "regular", company: text(input.company, "empresa", 100),
    economicGroup: text(input.economicGroup, "grupo econômico", 240), article: text(input.article, "artigo", 100),
    color: text(input.color, "cor", 100), reference: text(input.reference, "referência", 100), q,
    page: queryInteger(input.page, 1, 1, 100_000, "página"), pageSize: queryInteger(input.pageSize, 50, 1, 100, "tamanho da página"),
  };
}
function where(ownerId: string, selected: PortfolioFilters, mode: "all" | "months" | "facets" = "all") {
  const clauses = ["r.owner_id = ?", "r.snapshot_id = ?", "r.delivery_year = ?", "r.is_saldos = ?"];
  const bindings: (string | number)[] = [ownerId, selected.snapshotId, selected.year, selected.scope === "saldos" ? 1 : 0];
  if (mode === "facets") return { sql: clauses.join(" AND "), bindings };
  if (mode === "all" && selected.month !== null) { clauses.push("r.delivery_month = ?"); bindings.push(selected.month); }
  for (const [key, column] of [["company", "company_code"], ["article", "article_code"], ["color", "color_code"], ["reference", "reference"]] as const) {
    if (selected[key]) { clauses.push(`r.${column} = ? COLLATE NOCASE`); bindings.push(selected[key]); }
  }
  if (selected.economicGroup) { clauses.push("r.economic_group_key = ?"); bindings.push(normalizePortfolioText(selected.economicGroup)); }
  for (const term of portfolioSearchTerms(selected.q)) {
    // Literal normalized substring matching avoids D1's 50-byte LIKE/GLOB pattern limit.
    clauses.push("instr(r.search_text, ?) > 0"); bindings.push(term);
  }
  return { sql: clauses.join(" AND "), bindings };
}
const rankingDimensions: Record<PortfolioDimension, { key: string; label: string; code: string }> = {
  economicGroup: { key: "economic_group_key", label: "economic_group", code: "economic_group" },
  article: { key: "article_code", label: "article", code: "article_code" },
  color: { key: "color_code", label: "color", code: "color_code" },
  reference: { key: "reference", label: "reference", code: "reference" },
};

// A completed position is immutable. Cache only completed JSON values, never a
// request's promises, D1 sessions or Response objects across Worker invocations.
const CACHE_BYTES = 4 * 1024 * 1024;
const CACHE_ENTRIES = 96;
const CACHE_TTL_MS = 5 * 60_000;
type CacheEntry = { json: string; bytes: number; expiresAt: number };
const queryCaches = new WeakMap<D1Database, { entries: Map<string, CacheEntry>; bytes: number }>();
async function cachedRead<T>(parts: readonly unknown[], read: () => Promise<T>): Promise<T> {
  const database = db();
  let cache = queryCaches.get(database);
  if (!cache) { cache = { entries: new Map(), bytes: 0 }; queryCaches.set(database, cache); }
  const key = JSON.stringify(parts), current = Date.now();
  for (const [entryKey, entry] of cache.entries) if (entry.expiresAt <= current) { cache.entries.delete(entryKey); cache.bytes -= entry.bytes; }
  const hit = cache.entries.get(key);
  if (hit) { cache.entries.delete(key); cache.entries.set(key, hit); return JSON.parse(hit.json) as T; }
  const value = await read();
  const json = JSON.stringify(value);
  // UTF-16 accounting bounds the retained JS string, including its cache key.
  const bytes = (json.length + key.length) * 2;
  if (bytes <= CACHE_BYTES) {
    const previous = cache.entries.get(key);
    if (previous) { cache.entries.delete(key); cache.bytes -= previous.bytes; }
    while (cache.entries.size >= CACHE_ENTRIES || cache.bytes + bytes > CACHE_BYTES) {
      const oldest = cache.entries.keys().next().value;
      if (oldest === undefined) break;
      cache.bytes -= cache.entries.get(oldest)!.bytes; cache.entries.delete(oldest);
    }
    cache.entries.set(key, { json, bytes, expiresAt: Date.now() + CACHE_TTL_MS }); cache.bytes += bytes;
  }
  return value;
}

const emptyMonths = () => Array.from({ length: 12 }, (_, index) => ({ month: index + 1, ...emptyPortfolioMeasures() }));
const emptyFacets = (): PortfolioDashboard["facets"] => ({ years: [], companies: [], economicGroups: [], articles: [], colors: [], references: [] });
const dimensions = Object.keys(rankingDimensions) as PortfolioDimension[];

async function position(ownerId: string, selected: PortfolioFilters, includeHistory: boolean) {
  let snapshots: PortfolioSnapshot[] = [];
  if (includeHistory || !selected.snapshotId) {
    const history = await db().prepare(`SELECT ${snapshotColumns} FROM portfolio_snapshots s WHERE s.owner_id = ? AND s.status = 'complete'
      ORDER BY s.as_of_date DESC, s.committed_at DESC, s.id DESC LIMIT 100`).bind(ownerId).all<PortfolioSnapshot>();
    snapshots = history.results;
  }
  let snapshot = snapshots[0] ?? null;
  if (selected.snapshotId) {
    snapshot = await cachedRead(["position", ownerId, selected.snapshotId], async () => {
      const requested = await getSnapshot(ownerId, selected.snapshotId);
      if (requested.status !== "complete") throw new CatalogError("Esta importação ainda não foi concluída.", 409);
      return publicSnapshot(requested);
    });
  }
  selected.snapshotId = snapshot?.id ?? "";
  return { snapshot, snapshots: includeHistory ? snapshots : [], filters: selected };
}

const summaryColumns = `r.delivery_month, r.company_code, r.order_code, r.reference,
  r.sold_quantity, r.invoiced_quantity, r.balance_quantity, r.canceled_quantity, r.reserved_quantity,
  r.sold_value_cents, r.invoiced_value_cents, r.balance_value_cents, r.canceled_value_cents`;
async function summary(ownerId: string, selected: PortfolioFilters): Promise<Pick<PortfolioDashboard, "totals" | "months">> {
  const monthly = where(ownerId, selected, "months");
  return cachedRead(["summary", monthly.sql, ...monthly.bindings, selected.month], async () => {
    // Materialize only narrow analytical columns once. The annual and selected
    // month aggregates share this scan, including all free-text search terms.
    const rows = await db().prepare(`WITH matched AS MATERIALIZED (
      SELECT ${summaryColumns} FROM portfolio_rows r WHERE ${monthly.sql}
    ) SELECT 0 AS month, ${measureSql} FROM matched r ${selected.month === null ? "" : "WHERE r.delivery_month = ?"}
      UNION ALL SELECT r.delivery_month AS month, ${measureSql} FROM matched r GROUP BY r.delivery_month`)
      .bind(...monthly.bindings, ...(selected.month === null ? [] : [selected.month])).all<PortfolioMeasures & { month: number }>();
    let totals = emptyPortfolioMeasures();
    const months = emptyMonths();
    for (const item of rows.results) {
      const { month, ...values } = item;
      if (month === 0) totals = measures(values);
      else if (month >= 1 && month <= 12) months[month - 1] = { month, ...measures(values) };
    }
    return { totals, months };
  });
}

async function facets(ownerId: string, selected: PortfolioFilters): Promise<PortfolioDashboard["facets"]> {
  const facet = where(ownerId, selected, "facets");
  return cachedRead(["facets", ...facet.bindings], async () => {
    const definitions = [
      ["companies", "company_code", "company_name"], ["economicGroups", "economic_group_key", "economic_group"],
      ["articles", "article_code", "article"], ["colors", "color_code", "color"], ["references", "reference", "reference"],
    ] as const;
    const fields = [...new Set(definitions.flatMap(([, key, label]) => [key, label]))];
    const selections = definitions.map(([facetName, key, label]) => `SELECT '${facetName}' AS facet, value, label FROM
      (SELECT r.${key} AS value, MAX(r.${label}) AS label FROM scoped r GROUP BY r.${key} ORDER BY label COLLATE NOCASE LIMIT ${FACET_LIMIT})`);
    // D1 accepts at most five terms in a compound SELECT. Keep the five
    // dimensions together and read years from their small covering index.
    const result = await db().batch([
      db().prepare(`WITH scoped AS MATERIALIZED (
        SELECT ${fields.map(field => `r.${field}`).join(", ")} FROM portfolio_rows r WHERE ${facet.sql}
      ) ${selections.join(" UNION ALL ")} ORDER BY facet, label COLLATE NOCASE`).bind(...facet.bindings),
      db().prepare("SELECT DISTINCT r.delivery_year AS year FROM portfolio_rows r WHERE r.owner_id = ? AND r.snapshot_id = ? ORDER BY r.delivery_year")
        .bind(ownerId, selected.snapshotId),
    ]);
    const values = emptyFacets();
    for (const row of result[0].results as unknown as { facet: Exclude<keyof PortfolioDashboard["facets"], "years">; value: string; label: string }[]) {
      values[row.facet].push({ value: row.value, label: row.label });
    }
    values.years = (result[1].results as unknown as { year: number }[]).map(row => Number(row.year));
    return values;
  });
}

function rankingOptions(input: PortfolioQueryInput) {
  const dimension = input.dimension ?? "economicGroup", metric = input.metric ?? "value";
  if (!dimensions.includes(dimension as PortfolioDimension)) throw new CatalogError("Selecione um agrupamento válido da carteira.");
  if (metric !== "value" && metric !== "quantity") throw new CatalogError("Selecione valores ou peças para o ranking.");
  return { dimension: dimension as PortfolioDimension, metric: metric as PortfolioMetric,
    page: queryInteger(input.rankPage, 1, 1, 100_000, "página do ranking"),
    pageSize: queryInteger(input.rankPageSize, 20, 1, 100, "tamanho da página do ranking") };
}
async function ranking(ownerId: string, selected: PortfolioFilters, options: ReturnType<typeof rankingOptions>): Promise<PortfolioRankingPage> {
  const full = where(ownerId, selected), config = rankingDimensions[options.dimension];
  return cachedRead(["ranking", full.sql, ...full.bindings, options], async () => {
    const metric = options.metric === "quantity" ? "balanceQuantity" : "balanceValueCents";
    const result = await db().prepare(`SELECT r.${config.key} AS key, MAX(r.${config.label}) AS label, MAX(r.${config.code}) AS code,
      ${measureSql}, COUNT(*) OVER() AS groupCount FROM portfolio_rows r WHERE ${full.sql}
      GROUP BY r.${config.key} ORDER BY ${metric} DESC, soldValueCents DESC, label COLLATE NOCASE, key
      LIMIT ? OFFSET ?`).bind(...full.bindings, options.pageSize, (options.page - 1) * options.pageSize)
      .all<PortfolioRanking & { groupCount: number }>();
    let total = Number(result.results[0]?.groupCount || 0);
    if (!result.results.length && options.page > 1) {
      const count = await db().prepare(`SELECT COUNT(DISTINCT r.${config.key}) AS count FROM portfolio_rows r WHERE ${full.sql}`)
        .bind(...full.bindings).first<{ count: number }>();
      total = Number(count?.count || 0);
    }
    const items = result.results.map(({ groupCount: _count, ...row }) => measures(row));
    return { ...options, total, items };
  });
}

async function rowPage(ownerId: string, selected: PortfolioFilters): Promise<{ rows: PortfolioDashboard["rows"]; warnings?: string[] }> {
  const full = where(ownerId, selected);
  const base = await cachedRead(["rows", full.sql, ...full.bindings, selected.page, selected.pageSize], async () => {
    // Read/sort the commercial page first. Product and image lookups must never
    // run once for every row in the complete ERP position before pagination.
    const result = await db().batch([
      db().prepare(`SELECT COUNT(*) AS count FROM portfolio_rows r WHERE ${full.sql}`).bind(...full.bindings),
      db().prepare(`SELECT r.row_json AS content FROM portfolio_rows r WHERE ${full.sql}
        ORDER BY r.delivery_date DESC, r.company_code, r.order_code, r.source_row LIMIT ? OFFSET ?`)
        .bind(...full.bindings, selected.pageSize, (selected.page - 1) * selected.pageSize),
    ]);
    return { total: Number((result[0].results[0] as { count: number } | undefined)?.count || 0),
      items: (result[1].results as unknown as { content: string }[]).map(row => JSON.parse(row.content) as PortfolioRow),
      page: selected.page, pageSize: selected.pageSize };
  });
  const rows = { ...base, items: base.items.map(row => ({ ...row, productId: null as string | null, coverUrl: null as string | null })) };
  if (!rows.items.length) return { rows };
  try {
    const references = [...new Set(rows.items.map(row => row.reference))];
    const products = await db().prepare(`SELECT p.reference, p.id AS productId FROM products p
      WHERE p.owner_id = ? AND p.reference IN (SELECT value FROM json_each(?))`)
      .bind(ownerId, JSON.stringify(references)).all<{ reference: string; productId: string }>();
    if (!products.results.length) return { rows };
    const byReference = new Map(products.results.map(product => [product.reference, product.productId]));
    for (const row of rows.items) row.productId = byReference.get(row.reference) ?? null;
    const photos = await db().prepare(`SELECT ph.id, ph.product_id AS productId FROM photos ph
      WHERE ph.owner_id = ? AND ph.product_id IN (SELECT value FROM json_each(?))
      ORDER BY ph.product_id, CASE ph.view WHEN 'frente' THEN 0 WHEN 'costas' THEN 1 WHEN 'lateral' THEN 2 WHEN 'detalhe' THEN 3 ELSE 4 END, ph.created_at, ph.id`)
      .bind(ownerId, JSON.stringify(products.results.map(product => product.productId))).all<{ id: string; productId: string }>();
    const firstPhoto = new Map<string, string>();
    for (const photo of photos.results) if (!firstPhoto.has(photo.productId)) firstPhoto.set(photo.productId, photo.id);
    for (const row of rows.items) {
      const photo = row.productId ? firstPhoto.get(row.productId) : null;
      row.coverUrl = photo ? `/api/photos/${encodeURIComponent(photo)}` : null;
    }
    return { rows };
  } catch {
    console.warn("Portfolio images temporarily unavailable", { code: "PORTFOLIO_PHOTOS_UNAVAILABLE" });
    return { rows, warnings: ["As fotos estão temporariamente indisponíveis. Os dados e valores desta seleção foram carregados."] };
  }
}

/** Independent data sections; metadata pins the immutable position for a round. */
export async function getPortfolioSection(ownerId: string, input: PortfolioQueryInput): Promise<PortfolioSectionResponse> {
  const section = input.section;
  if (!["meta", "summary", "ranking", "rows", "facets"].includes(String(section))) throw new CatalogError("Selecione uma seção válida da carteira.");
  const selected = filters(input), base = await position(ownerId, selected, section === "meta");
  if (section === "meta") return { ...base, section };
  if (section === "summary") return { ...base, section, ...(base.snapshot ? await summary(ownerId, selected) : { totals: emptyPortfolioMeasures(), months: emptyMonths() }) };
  if (section === "facets") return { ...base, section, facets: base.snapshot ? await facets(ownerId, selected) : emptyFacets() };
  if (section === "ranking") {
    const options = rankingOptions(input);
    return { ...base, section, ranking: base.snapshot ? await ranking(ownerId, selected, options) : { ...options, total: 0, items: [] } };
  }
  return { ...base, section: "rows", ...(base.snapshot ? await rowPage(ownerId, selected) : { rows: { items: [], total: 0, page: selected.page, pageSize: selected.pageSize } }) };
}

/** Compatibility for earlier clients. New screens request only their own section. */
export async function getPortfolioDashboard(ownerId: string, input: Partial<Record<keyof PortfolioFilters, unknown>> = {}): Promise<PortfolioDashboard> {
  const selected = filters(input), base = await position(ownerId, selected, true);
  const result: PortfolioDashboard = { ...base, totals: emptyPortfolioMeasures(), months: emptyMonths(),
    rankings: { economicGroup: [], article: [], color: [], reference: [] }, facets: emptyFacets(),
    rows: { items: [], total: 0, page: selected.page, pageSize: selected.pageSize } };
  if (!base.snapshot) return result;
  Object.assign(result, await summary(ownerId, selected));
  result.facets = await facets(ownerId, selected);
  for (const dimension of dimensions) result.rankings[dimension] = (await ranking(ownerId, selected, { dimension, metric: "value", page: 1, pageSize: RANK_LIMIT })).items;
  Object.assign(result, await rowPage(ownerId, selected));
  return result;
}
