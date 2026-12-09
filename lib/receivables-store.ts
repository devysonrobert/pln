import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { persistentRead } from "./read-cache";
import { normalizeReceivableInvoice, normalizeReceivableText, receivableTitleStorageRecord, validateReceivableSourceRecord, validateReceivablesSelectionRecord } from "./receivables-csv";
import { RECEIVABLES_LIMITS, RECEIVABLES_TITLE_FIELDS, type ReceivableTitle, type ReceivablesCompanyMapping, type ReceivablesContext, type ReceivablesFacets, type ReceivablesFilters, type ReceivablesHistory, type ReceivablesImportKind, type ReceivablesImportReview, type ReceivablesImportStatus, type ReceivablesMatrix, type ReceivablesSelectionEntry, type ReceivablesSelectionReview, type ReceivablesSnapshot, type ReceivablesSourceRecord, type ReceivablesSummary, type ReceivablesTitlePage, type ReceivablesWeek } from "./receivables-types";

const now = () => new Date().toISOString();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function db(): D1Database { if (!env.DB) throw new CatalogError("O financeiro está sendo preparado. Tente novamente.", 503); return env.DB; }
function obj(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Informe um objeto válido."); return value as Record<string, unknown>; }
function str(value: unknown, label: string, max = 240, required = false): string { if (value === undefined || value === null) { if (required) throw new CatalogError(`Informe ${label}.`); return ""; } if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`); const v = value.trim(); if ((required && !v) || v.length > max || /[\u0000-\u001F\u007F]/.test(v)) throw new CatalogError(`O campo ${label} é inválido.`); return v; }
function int(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new CatalogError(`O campo ${label} é inválido.`); return value; }
function date(value: unknown, label = "data"): string { const v = str(value, label, 10, true); const d = new Date(`${v}T00:00:00.000Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v || v < "2000-01-01" || v > "2100-12-31") throw new CatalogError(`Informe uma ${label} válida.`); return v; }
async function hash(value: string): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), x => x.toString(16).padStart(2, "0")).join(""); }
function sumSafe(value: number): number { if (!Number.isSafeInteger(value)) throw new CatalogError("O total financeiro excede a precisão permitida."); return value; }
function checkMoneyTotals(value: unknown): void { if (!value || typeof value !== "object") return; for (const [key, amount] of Object.entries(value)) if (key.endsWith("Cents") && typeof amount === "number") sumSafe(amount); }
const snapshotColumns = `s.id,s.kind,s.file_name AS fileName,s.file_hash AS fileHash,s.as_of_date AS asOfDate,s.encoding,s.mode,s.status,s.total_rows AS totalRows,s.chunk_count AS chunkCount,s.created_at AS createdAt,s.committed_at AS committedAt,s.row_count AS rowCount,s.balance_cents AS balanceCents,s.parent_id AS parentId,s.company_mappings_json AS companyMappingsJson,COALESCE((SELECT SUM(c.row_count) FROM receivables_chunks c WHERE c.owner_id=s.owner_id AND c.snapshot_id=s.id),CASE WHEN s.status='complete' THEN s.total_rows ELSE 0 END) AS receivedRows`;
type SnapshotRow = ReceivablesSnapshot & { companyMappingsJson: string };
type InternalSnapshot = SnapshotRow & { headersJson: string };
type State = { baseId: string | null; selectionId: string | null; revision: number };
async function state(owner: string): Promise<State> { return await db().prepare("SELECT base_id AS baseId,selection_id AS selectionId,revision FROM receivables_state WHERE owner_id=?").bind(owner).first<State>() || { baseId: null, selectionId: null, revision: 0 }; }
async function ensureState(owner: string) { await db().prepare("INSERT INTO receivables_state(owner_id,revision,updated_at) VALUES (?,0,?) ON CONFLICT(owner_id) DO NOTHING").bind(owner, now()).run(); }
async function snapshot(owner: string, id: string): Promise<InternalSnapshot> { const row = await db().prepare(`SELECT ${snapshotColumns},s.headers_json AS headersJson FROM receivables_snapshots s WHERE s.owner_id=? AND s.id=?`).bind(owner, id).first<InternalSnapshot>(); if (!row) throw new CatalogError("Atualização financeira não encontrada.", 404); return row; }
function snapshotCompanyMappings(row: SnapshotRow): ReceivablesCompanyMapping[] { return JSON.parse(row.companyMappingsJson || "[]") as ReceivablesCompanyMapping[]; }
function publicSnapshot(row: SnapshotRow & { headersJson?: string }): ReceivablesSnapshot { const { headersJson: _h, companyMappingsJson: _m, ...result } = row; return { ...result, companyMappings: snapshotCompanyMappings(row) }; }
export async function getReceivablesContext(owner: string): Promise<ReceivablesContext> { const st = await state(owner); const [base, selection] = await Promise.all([st.baseId ? snapshot(owner, st.baseId) : null, st.selectionId ? snapshot(owner, st.selectionId) : null]); return { ...st, base: base ? publicSnapshot(base) : null, selection: selection ? publicSnapshot(selection) : null, today: today() }; }

/** Canonical input aliases are scoped to this import, never added to a global dictionary. */
function checkedCompanyMappings(value: unknown, kind: ReceivablesImportKind): Pick<ReceivablesCompanyMapping, "inputAlias" | "companyCode">[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > RECEIVABLES_LIMITS.rows) throw new CatalogError("Os vínculos de empresas são inválidos.");
  if (kind !== "selection" && value.length) throw new CatalogError("Vínculos de empresas são permitidos apenas na lista da carteira simples.");
  const mappings = new Map<string, string>();
  for (const raw of value) {
    const item = obj(raw), inputAlias = normalizeReceivableText(str(item.inputAlias, "nome fantasia no arquivo", 300, true));
    const companyCode = normalizeReceivableInvoice(str(item.companyCode, "código da empresa de destino", 80, true));
    if (!inputAlias) throw new CatalogError("Informe um nome fantasia válido para o vínculo de empresa.");
    if (mappings.has(inputAlias) && mappings.get(inputAlias) !== companyCode) throw new CatalogError(`O nome fantasia ${inputAlias} foi vinculado a duas empresas diferentes. Revise os vínculos.`);
    mappings.set(inputAlias, companyCode);
  }
  return [...mappings].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([inputAlias, companyCode]) => ({ inputAlias, companyCode }));
}
async function resolveCompanyMappings(owner: string, baseId: string | null, input: Pick<ReceivablesCompanyMapping, "inputAlias" | "companyCode">[]): Promise<ReceivablesCompanyMapping[]> {
  if (!input.length) return [];
  if (!baseId) throw new CatalogError("Importe uma base de recebíveis antes de vincular as empresas da seleção.", 409);
  const codesJson = JSON.stringify([...new Set(input.map(mapping => mapping.companyCode))]);
  if (new TextEncoder().encode(codesJson).byteLength > RECEIVABLES_LIMITS.canonicalChunkBytes) throw new CatalogError("Os vínculos de empresas excedem o tamanho permitido.", 413);
  const companies = await db().prepare(`SELECT company_code AS companyCode,MIN(company_alias) AS companyAlias FROM receivables_companies WHERE owner_id=? AND base_id=? AND company_code IN (SELECT value FROM json_each(?)) GROUP BY company_code`).bind(owner, baseId, codesJson).all<{ companyCode: string; companyAlias: string }>();
  const byCode = new Map(companies.results.map(company => [company.companyCode, company.companyAlias]));
  const result = input.map(mapping => {
    const companyAlias = byCode.get(mapping.companyCode);
    if (!companyAlias) throw new CatalogError(`A empresa de destino ${mapping.companyCode} não existe na base ativa. Atualize a base ou revise o vínculo.`, 409);
    return { ...mapping, companyAlias };
  });
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > RECEIVABLES_LIMITS.canonicalChunkBytes) throw new CatalogError("Os vínculos de empresas excedem o tamanho permitido.", 413);
  return result;
}

/** Most specific rule wins: title+type, title, note. A manual rule is company-specific. */
export function selectedSql(selectionId: string | null): { sql: string; params: unknown[] } {
  if (!selectionId) return { sql: "0", params: [] };
  return { sql: `COALESCE((SELECT CASE WHEN s.action='include' THEN 1 ELSE 0 END FROM receivables_selection_items s
    WHERE s.owner_id=t.owner_id AND s.selection_id=? AND s.note_key=t.note_key
      AND (s.company_code=t.company_code OR (s.company_code='' AND s.company_alias_key=t.company_alias_key
        AND (SELECT COUNT(DISTINCT c.company_code) FROM receivables_companies c WHERE c.owner_id=t.owner_id AND c.base_id=t.base_id AND c.company_alias_key=s.company_alias_key)=1))
      AND (s.duplicata_key='' OR s.duplicata_key=t.duplicata_key) AND (s.title_type_key='' OR s.title_type_key=t.title_type_key)
    ORDER BY (s.duplicata_key<>'') DESC,(s.title_type_key<>'') DESC,(s.company_code<>'') DESC,CASE WHEN s.action='exclude' THEN 1 ELSE 0 END DESC LIMIT 1),0)`, params: [selectionId] };
}
interface Pinned { baseId: string | null; selectionId: string | null; asOfDate: string; filters: ReceivablesFilters }
async function pin(owner: string, input: ReceivablesFilters): Promise<Pinned> {
  const st = await state(owner);
  const baseId = input.baseId === "none" ? null : input.baseId || st.baseId;
  const selectionId = input.selectionId === "none" ? null : input.selectionId || st.selectionId;
  for (const [id, kind] of [[baseId, "base"], [selectionId, "selection"]] as const) if (id) { const s = await snapshot(owner, str(id, "posição", 128, true)); if (s.kind !== kind || s.status !== "complete") throw new CatalogError("Esta posição ainda não está disponível. Atualize o painel.", 409); }
  const asOfDate = input.asOfDate ? date(input.asOfDate, "data de referência") : today();
  if (input.month && (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.month) || input.month < "2000-01" || input.month > "2100-12")) throw new CatalogError("Selecione um mês válido.");
  if (input.from) date(input.from); if (input.to) date(input.to);
  if (input.from && input.to && input.from > input.to) throw new CatalogError("O intervalo de datas é inválido.");
  return { baseId, selectionId, asOfDate, filters: input };
}
function chosen(owner: string, p: Pinned): { sql: string; params: unknown[] } { const selected = selectedSql(p.selectionId); return { sql: `WITH chosen AS (SELECT t.*,${selected.sql} AS selected FROM receivables_titles t WHERE t.owner_id=? AND t.base_id=?)`, params: [...selected.params, owner, p.baseId || ""] }; }
function where(p: Pinned, options: { ignoreMonth?: boolean; ignoreDateRange?: boolean; ignoreStatus?: boolean; scope?: string } = {}): { sql: string; params: unknown[] } {
  const f = p.filters, clauses: string[] = ["1=1"], params: unknown[] = [];
  const scope = options.scope || f.scope || "selected";
  if (!["all", "selected", "unselected"].includes(scope)) throw new CatalogError("Visão financeira inválida.");
  if (scope !== "all") clauses.push(`t.selected=${scope === "selected" ? 1 : 0}`);
  for (const [column, value] of [["company_code", f.company], ["economic_group_key", f.group], ["title_type_key", f.titleType]]) if (value) { clauses.push(`t.${column}=?`); params.push(str(value, "filtro", 400)); }
  const q = normalizeReceivableText(str(f.q, "busca", 160));
  // D1 caps LIKE/GLOB patterns at 50 bytes. Literal substring matching preserves
  // long normalized searches without truncating identifiers or changing results.
  for (const term of q.split(/\s+/).filter(Boolean).slice(0, 8)) { clauses.push("instr(t.search_text, ?) > 0"); params.push(term); }
  if (!options.ignoreMonth && f.month) { clauses.push("t.effective_due_on>=? AND t.effective_due_on<=?"); const bounds = monthBounds(f.month); params.push(bounds.from, bounds.to); }
  if (!options.ignoreDateRange) { if (f.from) { clauses.push("t.effective_due_on>=?"); params.push(f.from); } if (f.to) { clauses.push("t.effective_due_on<=?"); params.push(f.to); } }
  if (!options.ignoreStatus) {
    const status = f.status || "open";
    if (!["all", "open", "overdue", "today", "future", "closed", "canceled"].includes(status)) throw new CatalogError("Situação financeira inválida.");
    if (["open", "overdue", "today", "future"].includes(status)) clauses.push("t.canceled=0 AND t.balance_cents>0");
    if (status === "closed") clauses.push("t.canceled=0 AND t.balance_cents=0");
    if (status === "canceled") clauses.push("t.canceled=1");
    const comparison = { overdue: "<", today: "=", future: ">" }[status as "overdue" | "today" | "future"];
    if (comparison) { clauses.push(`t.effective_due_on${comparison}?`); params.push(p.asOfDate); }
  }
  return { sql: clauses.join(" AND "), params };
}
function page(input: ReceivablesFilters): { page: number; pageSize: number } { return { page: int(Number(input.page || 1), "página", 1, 100_000), pageSize: int(Number(input.pageSize || 50), "tamanho da página", 1, 500) }; }
function monthBounds(month: string): { from: string; to: string } { const [y, m] = month.split("-").map(Number); return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }; }
function addDays(value: string, days: number): string { const d = new Date(`${value}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
export function receivablesMonthWeeks(month: string): ReceivablesWeek[] { const { from, to } = monthBounds(month), result: ReceivablesWeek[] = []; let start = from; while (start <= to) { const dow = new Date(`${start}T00:00:00Z`).getUTCDay(); const sunday = addDays(start, (7 - dow) % 7); const end = sunday < to ? sunday : to; result.push({ key: start, label: `${start.slice(8)}–${end.slice(8)}`, from: start, to: end }); start = addDays(end, 1); } return result; }
const monetary = "CASE WHEN t.canceled=0 THEN t.balance_cents ELSE 0 END";
const noteIdentity = "t.company_code||char(31)||t.note_key";
function sum(sql = monetary): string { return `COALESCE(SUM(${sql}),0)`; }
const titleFields = RECEIVABLES_TITLE_FIELDS;

async function facets(owner: string, p: Pinned): Promise<ReceivablesFacets> {
  if (!p.baseId) return { companies: [], groups: [], types: [], months: [], years: [] };
  const results = await db().batch([
    db().prepare("SELECT company_code AS value,MIN(company_alias) AS label FROM receivables_companies WHERE owner_id=? AND base_id=? GROUP BY company_code ORDER BY label").bind(owner, p.baseId),
    db().prepare("SELECT economic_group_key AS value,MIN(economic_group) AS label,MAX(group_is_client) AS isClient FROM receivables_titles WHERE owner_id=? AND base_id=? GROUP BY economic_group_key ORDER BY label LIMIT 10000").bind(owner, p.baseId),
    db().prepare("SELECT title_type_key AS value,MIN(title_type) AS label FROM receivables_titles WHERE owner_id=? AND base_id=? GROUP BY title_type_key ORDER BY label").bind(owner, p.baseId),
    db().prepare("SELECT DISTINCT substr(effective_due_on,1,7) AS month FROM receivables_titles WHERE owner_id=? AND base_id=? ORDER BY month").bind(owner, p.baseId),
  ]);
  const months = (results[3].results as unknown as { month: string }[]).map(r => r.month);
  return { companies: results[0].results as unknown as ReceivablesFacets["companies"], groups: (results[1].results as unknown as ReceivablesFacets["groups"]).map(r => ({ ...r, isClient: !!r.isClient })), types: results[2].results as unknown as ReceivablesFacets["types"], months, years: [...new Set(months.map(m => Number(m.slice(0, 4))))] };
}

async function summary(owner: string, p: Pinned): Promise<ReceivablesSummary> {
  const c = chosen(owner, p), w = where(p, { ignoreMonth: true, ignoreDateRange: true });
  const month = p.filters.month || p.asOfDate.slice(0, 7), bounds = monthBounds(month);
  const dow = new Date(`${p.asOfDate}T00:00:00Z`).getUTCDay();
  const weekFrom = addDays(p.asOfDate, -((dow + 6) % 7)), weekTo = addDays(weekFrom, 6);
  const row = await db().prepare(`${c.sql} SELECT ${sum()} AS balanceCents,${sum("t.original_cents")} AS originalCents,COUNT(*) AS titleCount,COUNT(DISTINCT ${noteIdentity}) AS noteCount,COUNT(DISTINCT t.economic_group_key) AS groupCount,
    ${sum(`CASE WHEN t.effective_due_on<? THEN ${monetary} ELSE 0 END`)} AS overdueCents,
    COALESCE(SUM(CASE WHEN t.effective_due_on<? AND t.canceled=0 AND t.balance_cents>0 THEN 1 ELSE 0 END),0) AS overdueCount,
    ${sum(`CASE WHEN t.effective_due_on=? THEN ${monetary} ELSE 0 END`)} AS todayCents,
    COALESCE(SUM(CASE WHEN t.effective_due_on=? AND t.canceled=0 AND t.balance_cents>0 THEN 1 ELSE 0 END),0) AS todayCount,
    ${sum(`CASE WHEN t.effective_due_on>=? AND t.effective_due_on<=? THEN ${monetary} ELSE 0 END`)} AS monthCents,
    ${sum(`CASE WHEN t.effective_due_on>=? AND t.effective_due_on<=? THEN ${monetary} ELSE 0 END`)} AS monthRemainingCents,
    ${sum(`CASE WHEN t.effective_due_on>=? AND t.effective_due_on<=? THEN ${monetary} ELSE 0 END`)} AS weekRemainingCents
    FROM chosen t WHERE ${w.sql}`).bind(...c.params, p.asOfDate, p.asOfDate, p.asOfDate, p.asOfDate, bounds.from, bounds.to, bounds.from > p.asOfDate ? bounds.from : p.asOfDate, bounds.to, p.asOfDate, weekTo, ...w.params).first<Omit<ReceivablesSummary, "month"|"asOfDate"|"weekFrom"|"weekTo"|"selectedTitleCount"|"baseTitleCount"|"coversWholeBase">>();
  const [coverage, diagnostics] = await Promise.all([coverageStats(owner, p.baseId, p.selectionId), selectionDiagnostics(owner, p.baseId, p.selectionId)]);
  checkMoneyTotals(row!);
  return { ...row!, month, asOfDate: p.asOfDate, weekFrom, weekTo, selectedTitleCount: coverage.selectedTitleCount, baseTitleCount: coverage.baseTitleCount, coversWholeBase: coverage.coversWholeBase, ...diagnostics };
}

async function matrix(owner: string, p: Pinned): Promise<ReceivablesMatrix> {
  const month = p.filters.month || p.asOfDate.slice(0, 7); p = { ...p, filters: { ...p.filters, month } };
  const weeks = receivablesMonthWeeks(month), pg = page(p.filters), c = chosen(owner, p), w = where(p);
  const weekColumns = weeks.map((_, i) => `${sum(`CASE WHEN t.effective_due_on>=? AND t.effective_due_on<=? THEN ${monetary} ELSE 0 END`)} AS w${i}`).join(",");
  const weekParams = weeks.flatMap(week => [week.from, week.to]);
  const results = await db().batch([
    db().prepare(`${c.sql} SELECT t.economic_group_key AS groupKey,MIN(t.economic_group) AS groupLabel,MAX(t.group_is_client) AS isClient,${weekColumns},${sum()} AS totalCents,COUNT(*) AS titleCount FROM chosen t WHERE ${w.sql} GROUP BY t.economic_group_key ORDER BY totalCents DESC,groupLabel,t.economic_group_key LIMIT ? OFFSET ?`).bind(...c.params, ...weekParams, ...w.params, pg.pageSize, (pg.page-1)*pg.pageSize),
    db().prepare(`${c.sql} SELECT ${weekColumns},${sum()} AS totalCents,COUNT(*) AS titleCount,COUNT(DISTINCT t.economic_group_key) AS groupCount FROM chosen t WHERE ${w.sql}`).bind(...c.params, ...weekParams, ...w.params),
  ]);
  const aggregate = results[1].results[0] as Record<string, number>;
  checkMoneyTotals(aggregate);for (let i=0;i<weeks.length;i++) sumSafe(aggregate[`w${i}`]);
  return { month, weeks, rows: results[0].results.map(raw => { const r = raw as Record<string, unknown>; return { groupKey: String(r.groupKey), group: String(r.groupLabel), isClient: !!r.isClient, weeks: weeks.map((_, i) => Number(r[`w${i}`])), totalCents: Number(r.totalCents), titleCount: Number(r.titleCount) }; }), totals: weeks.map((_, i) => Number(aggregate[`w${i}`])), totalCents: aggregate.totalCents, titleCount: aggregate.titleCount, groupCount: aggregate.groupCount, ...pg };
}

async function titles(owner: string, p: Pinned): Promise<ReceivablesTitlePage> {
  const pg = page(p.filters), c = chosen(owner, p), w = where(p);
  const results = await db().batch([
    db().prepare(`${c.sql} SELECT ${titleFields.map(([column, key]) => `t.${column} AS "${key}"`).join(",")},t.selected FROM chosen t WHERE ${w.sql} ORDER BY t.effective_due_on,t.company_code,t.note_key,t.duplicata_key,t.title_type_key,t.source_row LIMIT ? OFFSET ?`).bind(...c.params, ...w.params, pg.pageSize, (pg.page-1)*pg.pageSize),
    db().prepare(`${c.sql} SELECT COUNT(*) AS total,${sum()} AS balanceCents,${sum("t.original_cents")} AS originalCents FROM chosen t WHERE ${w.sql}`).bind(...c.params, ...w.params),
  ]);
  checkMoneyTotals(results[1].results[0]);
  return { ...(results[1].results[0] as unknown as Pick<ReceivablesTitlePage,"total"|"balanceCents"|"originalCents">), ...pg, rows: (results[0].results as unknown as ReceivableTitle[]).map(r => ({ ...r, selected: !!r.selected, groupIsClient: !!r.groupIsClient, canceled: !!r.canceled, status: r.canceled ? "canceled" : r.balanceCents === 0 ? "closed" : r.effectiveDueOn < p.asOfDate ? "overdue" : r.effectiveDueOn === p.asOfDate ? "today" : "future" })) };
}

async function history(owner: string, input: ReceivablesFilters): Promise<ReceivablesHistory> { const pg = page(input); const rows = await db().prepare(`SELECT ${snapshotColumns} FROM receivables_snapshots s WHERE s.owner_id=? ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?`).bind(owner, pg.pageSize, (pg.page-1)*pg.pageSize).all<SnapshotRow>(); const count = await db().prepare("SELECT COUNT(*) AS total FROM receivables_snapshots WHERE owner_id=?").bind(owner).first<{total:number}>(); return { snapshots: rows.results.map(publicSnapshot), total: count!.total, ...pg }; }

export async function getReceivablesSection(owner: string, section: string, input: ReceivablesFilters): Promise<unknown> {
  if (section === "context") return getReceivablesContext(owner);
  if (section === "history") return history(owner, input);
  const p = await pin(owner, input);
  // Base e seleção concluídas são imutáveis (ajuste manual cria outra seleção): o resultado depende só
  // delas, da data de referência, do dia corrente e dos filtros, que formam a chave do cache persistente.
  const stored = <T>(read: () => Promise<T>) => persistentRead(owner, `receivables.${section}`,
    [p.baseId, p.selectionId, p.asOfDate, today(), Object.entries(p.filters).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)], read);
  if (section === "facets") return stored(() => facets(owner, p));
  if (section === "summary") return stored(() => summary(owner, p));
  if (section === "matrix") return stored(() => matrix(owner, p));
  if (section === "titles") return stored(() => titles(owner, p));
  if (section === "selection") return selectionReview(owner, p);
  throw new CatalogError("Seção financeira inválida.");
}

async function coverageStats(owner: string, baseId: string | null, selectionId: string | null): Promise<{ baseTitleCount:number; selectedTitleCount:number; selectedNoteCount:number; selectedBalanceCents:number; coversWholeBase:boolean }> {
  const c = chosen(owner, { baseId, selectionId, asOfDate: today(), filters: {} });
  const r = await db().prepare(`${c.sql} SELECT COUNT(*) AS baseTitleCount,COALESCE(SUM(t.selected),0) AS selectedTitleCount,COUNT(DISTINCT CASE WHEN t.selected=1 THEN ${noteIdentity} END) AS selectedNoteCount,${sum(`CASE WHEN t.selected=1 THEN ${monetary} ELSE 0 END`)} AS selectedBalanceCents FROM chosen t`).bind(...c.params).first<{baseTitleCount:number;selectedTitleCount:number;selectedNoteCount:number;selectedBalanceCents:number}>();
  checkMoneyTotals(r!);
  return { ...r!, coversWholeBase: !!r!.baseTitleCount && r!.baseTitleCount === r!.selectedTitleCount };
}
function entryMatches(owner: string, baseId: string | null, selectionId: string | null): { sql:string; params:unknown[] } {
  return { sql: `WITH entries AS (SELECT s.*,
    (SELECT COUNT(DISTINCT c.company_code) FROM receivables_companies c WHERE c.owner_id=s.owner_id AND c.base_id=? AND ((s.company_code<>'' AND c.company_code=s.company_code) OR (s.company_code='' AND c.company_alias_key=s.company_alias_key))) AS issuerCount,
    (SELECT MIN(c.company_code) FROM receivables_companies c WHERE c.owner_id=s.owner_id AND c.base_id=? AND ((s.company_code<>'' AND c.company_code=s.company_code) OR (s.company_code='' AND c.company_alias_key=s.company_alias_key))) AS resolvedCompany,
    (SELECT COUNT(*) FROM receivables_titles t WHERE t.owner_id=s.owner_id AND t.base_id=? AND t.note_key=s.note_key AND ((s.company_code<>'' AND t.company_code=s.company_code) OR (s.company_code='' AND t.company_alias_key=s.company_alias_key)) AND (s.duplicata_key='' OR s.duplicata_key=t.duplicata_key) AND (s.title_type_key='' OR s.title_type_key=t.title_type_key)) AS matchCount
    FROM receivables_selection_items s WHERE s.owner_id=? AND s.selection_id=?)`, params: [baseId || "", baseId || "", baseId || "", owner, selectionId || ""] };
}
async function selectionDiagnostics(owner: string, baseId: string | null, selectionId: string | null): Promise<{ selectionUnmatchedCount: number; selectionAmbiguousCount: number }> {
  if (!selectionId) return { selectionUnmatchedCount: 0, selectionAmbiguousCount: 0 };
  const entries = entryMatches(owner, baseId, selectionId);
  const result = await db().prepare(`${entries.sql} SELECT COALESCE(SUM(CASE WHEN issuerCount<=1 AND matchCount=0 THEN 1 ELSE 0 END),0) AS selectionUnmatchedCount,COALESCE(SUM(CASE WHEN issuerCount>1 THEN 1 ELSE 0 END),0) AS selectionAmbiguousCount FROM entries`).bind(...entries.params).first<{ selectionUnmatchedCount: number; selectionAmbiguousCount: number }>();
  return result!;
}
async function selectionReview(owner: string, p: Pinned): Promise<ReceivablesSelectionReview> {
  const pg = page(p.filters), e = entryMatches(owner, p.baseId, p.selectionId);
  const q = normalizeReceivableText(str(p.filters.q, "busca", 160));
  const conditions: string[] = ["1=1"], params: unknown[] = [];
  for(const term of q.split(/\s+/).filter(Boolean).slice(0,8)) { conditions.push("(instr(company_alias_key, ?) > 0 OR instr(lower(note_key), ?) > 0 OR instr(lower(duplicata_key), ?) > 0)"); params.push(term,term,term); }
  if (p.filters.company) { conditions.push("resolvedCompany=? AND issuerCount=1");params.push(p.filters.company); }
  const r = await db().batch([
    db().prepare(`${e.sql} SELECT company_alias AS company,CASE WHEN issuerCount=1 THEN resolvedCompany ELSE '' END AS companyKey,note,note_key AS noteKey,duplicata,action,CASE WHEN issuerCount=1 THEN matchCount ELSE 0 END AS matchCount,CASE WHEN issuerCount>1 THEN 'ambiguous' WHEN matchCount=0 OR issuerCount=0 THEN 'missing' ELSE 'matched' END AS status FROM entries WHERE ${conditions.join(" AND ")} ORDER BY company_alias,note_key,duplicata_key LIMIT ? OFFSET ?`).bind(...e.params,...params,pg.pageSize,(pg.page-1)*pg.pageSize),
    db().prepare(`${e.sql} SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN issuerCount<=1 AND matchCount=0 THEN 1 ELSE 0 END),0) AS unmatchedCount,COALESCE(SUM(CASE WHEN issuerCount>1 THEN 1 ELSE 0 END),0) AS ambiguousCount FROM entries WHERE ${conditions.join(" AND ")}`).bind(...e.params,...params),
  ]);
  const coverage = await coverageStats(owner,p.baseId,p.selectionId);
  return { entries:r[0].results as unknown as ReceivablesSelectionReview["entries"], ...(r[1].results[0] as unknown as Pick<ReceivablesSelectionReview,"total"|"unmatchedCount"|"ambiguousCount">),...coverage,...pg };
}

export async function getReceivablesImportStatus(owner: string, rawId: unknown): Promise<ReceivablesImportStatus> {
  const s = await snapshot(owner,str(rawId,"atualização",128,true));
  const chunks = await db().prepare("SELECT chunk_index AS part FROM receivables_chunks WHERE owner_id=? AND snapshot_id=? ORDER BY chunk_index").bind(owner,s.id).all<{part:number}>();
  return { snapshot:publicSnapshot(s),receivedChunks:chunks.results.map(r=>r.part),alreadyImported:s.status==="complete" };
}
export async function beginReceivablesImport(owner:string,input:unknown):Promise<ReceivablesImportStatus> {
  const v=obj(input),kind=str(v.kind,"tipo",16,true) as ReceivablesImportKind;
  if (!["base","selection"].includes(kind)) throw new CatalogError("Tipo de atualização inválido.");
  const fileName=str(v.fileName,"arquivo",240,true);
  if (!(kind==="base" ? /\.csv$/i : /\.(?:csv|xlsx)$/i).test(fileName)) throw new CatalogError(kind==="base"?"Selecione a base em CSV.":"Selecione a lista em CSV ou XLSX.");
  const fileHash=str(v.fileHash,"assinatura",64,true).toLowerCase();if(!/^[0-9a-f]{64}$/.test(fileHash))throw new CatalogError("Assinatura do arquivo inválida.");
  const asOfDate=date(v.asOfDate,"data da posição"),encoding=str(v.encoding,"codificação",30,true);
  if (!["UTF-8","Windows-1252","XLSX"].includes(encoding)||(kind==="base"&&encoding==="XLSX"))throw new CatalogError("Codificação do arquivo inválida.");
  const totalRows=int(v.totalRows,"linhas",1,RECEIVABLES_LIMITS.rows),chunkCount=int(v.chunkCount,"partes",Math.ceil(totalRows/RECEIVABLES_LIMITS.chunkRows),Math.min(totalRows,RECEIVABLES_LIMITS.chunks));
  if(!Array.isArray(v.headers)||!v.headers.length||v.headers.length>RECEIVABLES_LIMITS.columns)throw new CatalogError("Cabeçalhos inválidos.");
  const headers=v.headers.map(h=>str(h,"cabeçalho",100,true));if(new Set(headers).size!==headers.length)throw new CatalogError("Há cabeçalhos repetidos no arquivo.");
  const mode=kind==="selection"?(v.mode||"replace"):"replace";if(!["replace","add"].includes(String(mode)))throw new CatalogError("Modo de seleção inválido.");
  const expectedRevision=int(v.expectedRevision,"versão do painel");
  const inputMappings=checkedCompanyMappings(v.companyMappings,kind),st=await state(owner);
  const companyMappings=await resolveCompanyMappings(owner,st.baseId,inputMappings),companyMappingsJson=JSON.stringify(companyMappings);
  const existing=await db().prepare("SELECT id FROM receivables_snapshots WHERE owner_id=? AND kind=? AND file_hash=? AND company_mappings_json=?").bind(owner,kind,fileHash,companyMappingsJson).first<{id:string}>();
  if(existing){
    const s=await snapshot(owner,existing.id);
    if(s.totalRows!==totalRows||s.chunkCount!==chunkCount||s.headersJson!==JSON.stringify(headers)||s.mode!==mode)throw new CatalogError(`Este arquivo já está preparado no modo ${s.mode==="add"?"adicionar":"substituir"}. Retome a configuração original.`,409);
    // A response can be lost after activation. An identical completed retry only
    // returns the existing import; it never reactivates an older selection.
    if(s.status==="complete")return getReceivablesImportStatus(owner,s.id);
    if(st.revision!==expectedRevision)throw new CatalogError("Outra atualização foi concluída. Atualize o painel e revise o envio novamente.",409);
    if(s.status==="staging"&&s.kind==="selection"&&s.mode==="add"){
      const current=await state(owner);
      if(s.parentId!==current.selectionId){
        if(current.revision!==expectedRevision)throw new CatalogError("A seleção mudou. Atualize o painel para retomar este envio.",409);
        const guard="EXISTS(SELECT 1 FROM receivables_state WHERE owner_id=? AND revision=?) AND EXISTS(SELECT 1 FROM receivables_snapshots pending WHERE pending.owner_id=? AND pending.id=? AND pending.status='staging')";
        const guardParams=[owner,expectedRevision,owner,s.id];
        const reset=[
          db().prepare(`DELETE FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND ${guard}`).bind(owner,s.id,...guardParams),
          db().prepare(`DELETE FROM receivables_chunks WHERE owner_id=? AND snapshot_id=? AND ${guard}`).bind(owner,s.id,...guardParams),
          db().prepare(`UPDATE receivables_snapshots SET parent_id=? WHERE owner_id=? AND id=? AND status='staging' AND ${guard}`).bind(current.selectionId,owner,s.id,...guardParams),
        ];
        if(current.selectionId)reset.push(db().prepare(`INSERT INTO receivables_selection_items(owner_id,selection_id,entry_key,source_row,input_row,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action) SELECT owner_id,?,entry_key,source_row,0,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND ${guard}`).bind(s.id,owner,current.selectionId,...guardParams));
        const result=await db().batch(reset);if(!result[2].meta.changes)throw new CatalogError("A seleção mudou novamente. Atualize o painel antes de retomar.",409);
      }
    }
    return getReceivablesImportStatus(owner,s.id);
  }
  if(st.revision!==expectedRevision)throw new CatalogError("Outra atualização foi concluída. Atualize o painel e revise o envio novamente.",409);
  await ensureState(owner);
  const id=crypto.randomUUID(),parentId=kind==="selection"&&mode==="add"?st.selectionId:null;
  const statements=[db().prepare(`INSERT INTO receivables_snapshots(id,owner_id,kind,file_name,file_hash,as_of_date,encoding,headers_json,mode,parent_id,total_rows,chunk_count,status,created_at,company_mappings_json) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'staging',?,? WHERE EXISTS(SELECT 1 FROM receivables_state WHERE owner_id=? AND revision=?) ON CONFLICT(owner_id,kind,file_hash,company_mappings_json) DO NOTHING`).bind(id,owner,kind,fileName,fileHash,asOfDate,encoding,JSON.stringify(headers),String(mode),parentId,totalRows,chunkCount,now(),companyMappingsJson,owner,expectedRevision)];
  if(parentId)statements.push(db().prepare(`INSERT INTO receivables_selection_items(owner_id,selection_id,entry_key,source_row,input_row,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action) SELECT owner_id,?,entry_key,source_row,0,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND EXISTS(SELECT 1 FROM receivables_snapshots WHERE owner_id=? AND id=?)`).bind(id,owner,parentId,owner,id));
  const created=await db().batch(statements);
  if(!created[0].meta.changes){
    const concurrent=await db().prepare("SELECT id FROM receivables_snapshots WHERE owner_id=? AND kind=? AND file_hash=? AND company_mappings_json=?").bind(owner,kind,fileHash,companyMappingsJson).first<{id:string}>();
    if(concurrent){
      const s=await snapshot(owner,concurrent.id);
      if(s.totalRows!==totalRows||s.chunkCount!==chunkCount||s.headersJson!==JSON.stringify(headers)||s.mode!==mode)throw new CatalogError("Este arquivo foi preparado em outra sessão com uma configuração diferente. Atualize o painel e retome a configuração original.",409);
      return getReceivablesImportStatus(owner,s.id);
    }
    throw new CatalogError("Outra atualização foi concluída. Atualize o painel e revise o envio novamente.",409);
  }
  return getReceivablesImportStatus(owner,id);
}

function checkedSourceRecord(value:unknown):ReceivablesSourceRecord {
  const raw=obj(value),sourceRow=int(raw.sourceRow,"linha de origem",1,RECEIVABLES_LIMITS.rows+10_000),values=obj(raw.values);
  const entries=Object.entries(values);if(!entries.length||entries.length>RECEIVABLES_LIMITS.columns)throw new CatalogError(`A linha ${sourceRow} tem colunas inválidas.`);
  const clean:Record<string,string>={};for(const [key,value]of entries){const label=str(key,"cabeçalho",100,true);if(typeof value!=="string"||value.length>RECEIVABLES_LIMITS.cellLength||/[\u0000]/.test(value))throw new CatalogError(`A linha ${sourceRow} contém uma célula inválida.`);clean[label]=value;}
  return {sourceRow,values:clean};
}
function selectionKey(e:ReceivablesSelectionEntry):string {return JSON.stringify([e.companyCode||"",e.companyCode?"":e.companyAliasKey,e.noteKey,e.duplicataKey,e.titleTypeKey||""]);}
export async function putReceivablesChunk(owner:string,rawId:unknown,rawIndex:unknown,input:unknown):Promise<ReceivablesImportStatus> {
  const s=await snapshot(owner,str(rawId,"atualização",128,true));const index=int(Number(rawIndex),"parte",0,s.chunkCount-1),v=obj(input);
  if(!Array.isArray(v.records))throw new CatalogError("Envie as linhas desta parte.");
  if(!v.records.length||v.records.length>RECEIVABLES_LIMITS.chunkRows)throw new CatalogError("A parte enviada deve conter de 1 a 250 linhas.");
  if(new TextEncoder().encode(JSON.stringify({records:v.records})).byteLength>RECEIVABLES_LIMITS.chunkBytes)throw new CatalogError("Esta parte do arquivo é grande demais. Atualize a tela e selecione o arquivo novamente para dividir o envio.",413);
  const records=v.records.map(checkedSourceRecord),contentHash=await hash(JSON.stringify(records));
  const previous=await db().prepare("SELECT content_hash AS contentHash FROM receivables_chunks WHERE owner_id=? AND snapshot_id=? AND chunk_index=?").bind(owner,s.id,index).first<{contentHash:string}>();
  if(previous){if(previous.contentHash!==contentHash)throw new CatalogError("Esta parte já foi recebida com outro conteúdo. Selecione o arquivo original para retomar.",409);return getReceivablesImportStatus(owner,s.id);}
  if(s.status!=="staging")throw new CatalogError("Esta atualização já foi concluída.",409);
  let titles:ReceivableTitle[]=[],entries:ReceivablesSelectionEntry[]=[];
  try{if(s.kind==="base")titles=records.map(validateReceivableSourceRecord);else entries=records.map(validateReceivablesSelectionRecord);}catch(error){throw new CatalogError(error instanceof Error?error.message:"Há uma linha financeira inválida.");}
  const guard="EXISTS(SELECT 1 FROM receivables_snapshots z WHERE z.owner_id=? AND z.id=? AND z.status='staging' AND (SELECT COALESCE(SUM(c.row_count),0) FROM receivables_chunks c WHERE c.owner_id=z.owner_id AND c.snapshot_id=z.id)+?<=z.total_rows) AND NOT EXISTS(SELECT 1 FROM receivables_chunks c WHERE c.owner_id=? AND c.snapshot_id=? AND c.chunk_index=?)";
  const guardParams=[owner,s.id,records.length,owner,s.id,index],statements:D1PreparedStatement[]=[];
  if(s.kind==="base"){
    const content=JSON.stringify(titles.map(receivableTitleStorageRecord));
    if(new TextEncoder().encode(content).byteLength>RECEIVABLES_LIMITS.canonicalChunkBytes)throw new CatalogError("Os campos desta parte excedem o limite de processamento. Atualize a tela e selecione o arquivo novamente para dividir o envio em partes menores.",413);
    statements.push(db().prepare(`INSERT INTO receivables_titles(owner_id,base_id,${titleFields.map(([column])=>column).join(",")}) SELECT ?,?,${titleFields.map(([column])=>`json_extract(j.value,'$.${column}')`).join(",")} FROM json_each(?) j WHERE ${guard}`).bind(owner,s.id,content,...guardParams));
    const companies=[...new Map(titles.map(t=>[JSON.stringify([t.companyCode,t.companyAliasKey]),{code:t.companyCode,alias:t.companyAlias,aliasKey:t.companyAliasKey,name:t.companyName}])).values()];
    statements.push(db().prepare(`INSERT INTO receivables_companies(owner_id,base_id,company_code,company_alias,company_alias_key,company_name) SELECT ?,?,json_extract(j.value,'$.code'),json_extract(j.value,'$.alias'),json_extract(j.value,'$.aliasKey'),json_extract(j.value,'$.name') FROM json_each(?) j WHERE ${guard} ON CONFLICT DO NOTHING`).bind(owner,s.id,JSON.stringify(companies),...guardParams));
  } else {
    const mappings=new Map(snapshotCompanyMappings(s).map(mapping=>[mapping.inputAlias,mapping.companyCode]));
    entries=entries.map(entry=>({...entry,companyCode:mappings.get(entry.companyAliasKey)||""}));
    const content=JSON.stringify(entries.map(e=>({...e,entryKey:selectionKey(e),companyCode:e.companyCode||"",titleTypeKey:e.titleTypeKey||"",action:e.action||"include"})));
    statements.push(db().prepare(`INSERT INTO receivables_selection_items(owner_id,selection_id,entry_key,source_row,input_row,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action) SELECT ?,?,json_extract(j.value,'$.entryKey'),json_extract(j.value,'$.sourceRow'),1,json_extract(j.value,'$.companyCode'),json_extract(j.value,'$.companyAlias'),json_extract(j.value,'$.companyAliasKey'),json_extract(j.value,'$.note'),json_extract(j.value,'$.noteKey'),json_extract(j.value,'$.duplicata'),json_extract(j.value,'$.duplicataKey'),json_extract(j.value,'$.titleTypeKey'),json_extract(j.value,'$.action') FROM json_each(?) j WHERE ${guard} ON CONFLICT(owner_id,selection_id,entry_key) DO UPDATE SET input_row=1`).bind(owner,s.id,content,...guardParams));
  }
  statements.push(db().prepare(`INSERT INTO receivables_chunks(owner_id,snapshot_id,chunk_index,content_hash,row_count) SELECT ?,?,?,?,? WHERE ${guard} ON CONFLICT DO NOTHING`).bind(owner,s.id,index,contentHash,records.length,...guardParams));
  try{await db().batch(statements);}catch(error){if(error instanceof Error&&/UNIQUE constraint failed.*receivables_titles/i.test(error.message))throw new CatalogError("A base contém duplicatas financeiras repetidas (mesma empresa, duplicata e tipo). Revise o arquivo para evitar valores em dobro.",409);throw error;}
  const accepted=await db().prepare("SELECT content_hash AS contentHash FROM receivables_chunks WHERE owner_id=? AND snapshot_id=? AND chunk_index=?").bind(owner,s.id,index).first<{contentHash:string}>();
  if(!accepted)throw new CatalogError("Esta parte excede a quantidade de linhas preparada ou a atualização já foi concluída. Selecione o arquivo original para retomar.",409);
  if(accepted.contentHash!==contentHash)throw new CatalogError("Esta parte foi recebida com outro conteúdo em uma sessão concorrente. Selecione o arquivo original para retomar.",409);
  return getReceivablesImportStatus(owner,s.id);
}

export async function reviewReceivablesImport(owner:string,rawId:unknown):Promise<ReceivablesImportReview> {
  const s=await snapshot(owner,str(rawId,"atualização",128,true)),st=await state(owner);
  const baseId=s.kind==="base"?s.id:st.baseId,selectionId=s.kind==="selection"?s.id:st.selectionId;
  const progress=await db().prepare("SELECT COUNT(*) AS chunks,COALESCE(SUM(row_count),0) AS rows FROM receivables_chunks WHERE owner_id=? AND snapshot_id=?").bind(owner,s.id).first<{chunks:number;rows:number}>();
  const ready=s.status==="complete"||(progress!.chunks===s.chunkCount&&progress!.rows===s.totalRows);
  const b=await db().prepare(`SELECT COUNT(*) AS titleCount,COUNT(DISTINCT company_code||char(31)||note_key) AS noteCount,COALESCE(SUM(original_cents),0) AS originalCents,COALESCE(SUM(CASE WHEN canceled=0 THEN balance_cents ELSE 0 END),0) AS balanceCents,COUNT(DISTINCT CASE WHEN group_is_client=1 THEN economic_group_key END) AS groupFallbackCount FROM receivables_titles WHERE owner_id=? AND base_id=?`).bind(owner,baseId||"").first<{titleCount:number;noteCount:number;originalCents:number;balanceCents:number;groupFallbackCount:number}>();
  sumSafe(b!.originalCents);sumSafe(b!.balanceCents);
  const types=await db().prepare("SELECT MIN(title_type) AS titleType,COUNT(*) AS count,COALESCE(SUM(CASE WHEN canceled=0 THEN balance_cents ELSE 0 END),0) AS balanceCents FROM receivables_titles WHERE owner_id=? AND base_id=? GROUP BY title_type_key ORDER BY titleType").bind(owner,baseId||"").all<ReceivablesImportReview["types"][number]>();
  const coverage=await coverageStats(owner,baseId,selectionId),e=entryMatches(owner,baseId,selectionId);
  const stats=await db().prepare(`${e.sql} SELECT COUNT(*) AS uniqueEntries,COALESCE(SUM(input_row),0) AS inputEntries,COALESCE(SUM(CASE WHEN issuerCount<=1 AND matchCount=0 THEN 1 ELSE 0 END),0) AS unmatchedCount,COALESCE(SUM(CASE WHEN issuerCount>1 THEN 1 ELSE 0 END),0) AS ambiguousCount FROM entries`).bind(...e.params).first<{uniqueEntries:number;inputEntries:number;unmatchedCount:number;ambiguousCount:number}>();
  const examples=await db().prepare(`${e.sql} SELECT company_alias AS company,note,duplicata,CASE WHEN issuerCount>1 THEN 'Nome fantasia corresponde a mais de uma empresa; vincule a emissora nesta importação.' WHEN issuerCount=0 THEN 'Empresa emissora não identificada na base; revise o vínculo do nome fantasia nesta importação.' WHEN duplicata_key<>'' THEN 'Nota ou parcela não encontrada para esta empresa na base atual; não indica recebimento ou antecipação.' ELSE 'Nota fiscal não encontrada para esta empresa na base atual; não indica recebimento ou antecipação.' END AS reason FROM entries WHERE issuerCount<>1 OR matchCount=0 ORDER BY company_alias,note_key LIMIT 12`).bind(...e.params).all<ReceivablesImportReview["examples"][number]>();
  const warnings:string[]=[];
  if(coverage.coversWholeBase)warnings.push("Esta seleção inclui 100% dos títulos da base. Ela ainda não separa os títulos antecipados em FIDC.");
  if(stats!.unmatchedCount)warnings.push(`${stats!.unmatchedCount} regra(s) não encontrada(s) nesta posição. Não serão tratadas como recebidas.`);
  if(stats!.ambiguousCount)warnings.push(`${stats!.ambiguousCount} regra(s) com empresa ambígua. Revise a identificação; essas regras não serão aplicadas.`);
  if(!baseId&&s.kind==="selection")warnings.push("A seleção será guardada e aplicada quando uma base de recebíveis for importada.");
  if(b!.groupFallbackCount)warnings.push(`${b!.groupFallbackCount} cliente(s) sem grupo econômico serão apresentados pela razão social, separadamente.`);
  if(s.kind==="base"&&st.baseId&&st.baseId!==s.id&&ready){const missing=await db().prepare("SELECT COUNT(*) AS count FROM receivables_titles old WHERE old.owner_id=? AND old.base_id=? AND NOT EXISTS(SELECT 1 FROM receivables_titles fresh WHERE fresh.owner_id=old.owner_id AND fresh.base_id=? AND fresh.title_key=old.title_key)").bind(owner,st.baseId,s.id).first<{count:number}>();if(missing!.count)warnings.push(`${missing!.count} título(s) da posição anterior não aparecem nesta base. Eles continuam no histórico, sem baixa automática por recebimento.`);}
  return {snapshot:publicSnapshot(s),ready,totalRows:s.totalRows,uniqueEntries:s.kind==="base"?b!.titleCount:stats!.uniqueEntries,duplicates:s.kind==="selection"?Math.max(0,s.totalRows-stats!.inputEntries):0,...b!,...coverage,unmatchedCount:stats!.unmatchedCount,ambiguousCount:stats!.ambiguousCount,types:types.results,examples:examples.results,warnings};
}

export async function commitReceivablesImport(owner:string,rawId:unknown,input:unknown):Promise<ReceivablesContext> {
  const id=str(rawId,"atualização",128,true),s=await snapshot(owner,id),v=obj(input),expectedRevision=int(v.expectedRevision,"versão do painel");
  if(s.status==="complete")return getReceivablesContext(owner);
  const st=await state(owner);
  if(st.revision!==expectedRevision)throw new CatalogError("Outra atualização foi concluída. Atualize o painel e confira esta importação novamente; os dados enviados foram preservados.",409);
  await resolveCompanyMappings(owner,st.baseId,snapshotCompanyMappings(s));
  if(s.kind==="selection"&&s.mode==="add"&&s.parentId!==st.selectionId)throw new CatalogError("A seleção mudou durante este envio. Prepare novamente a lista no modo substituir, ou retome o modo adicionar com a seleção atual.",409);
  const review=await reviewReceivablesImport(owner,id);if(!review.ready)throw new CatalogError("Ainda faltam partes desta atualização. Retome o envio antes de confirmar.",409);
  if(s.kind==="base"&&review.titleCount!==s.totalRows)throw new CatalogError("A quantidade de títulos recebidos não confere com o arquivo.",409);
  const token=crypto.randomUUID(),timestamp=now();
  const result=await db().batch([
    db().prepare(`UPDATE receivables_snapshots SET status='complete',row_count=?,balance_cents=?,committed_at=?,commit_token=? WHERE owner_id=? AND id=? AND status='staging' AND EXISTS(SELECT 1 FROM receivables_state WHERE owner_id=? AND revision=?)`).bind(s.kind==="base"?review.titleCount:review.uniqueEntries,s.kind==="base"?review.balanceCents:review.selectedBalanceCents,timestamp,token,owner,id,owner,expectedRevision),
    db().prepare(`UPDATE receivables_state SET ${s.kind==="base"?"base_id":"selection_id"}=?,revision=revision+1,updated_at=? WHERE owner_id=? AND revision=? AND EXISTS(SELECT 1 FROM receivables_snapshots WHERE owner_id=? AND id=? AND status='complete' AND commit_token=?)`).bind(id,timestamp,owner,expectedRevision,owner,id,token),
  ]);
  if(!result[1].meta.changes){const current=await snapshot(owner,id);if(current.status==="complete")return getReceivablesContext(owner);throw new CatalogError("O painel foi atualizado em outra sessão. Revise a posição atual antes de confirmar.",409);}
  return getReceivablesContext(owner);
}

export async function mutateReceivablesSelection(owner:string,input:unknown):Promise<ReceivablesContext> {
  const v=obj(input),expectedRevision=int(v.expectedRevision,"versão do painel"),baseId=str(v.baseId,"base",128,true),selectionId=v.selectionId&&v.selectionId!=="none"?str(v.selectionId,"seleção",128):null;
  if(!Array.isArray(v.changes)||!v.changes.length||v.changes.length>250)throw new CatalogError("Selecione de 1 a 250 alterações por vez.");
  const changes=v.changes.map(raw=>{const c=obj(raw);if(typeof c.selected!=="boolean")throw new CatalogError("Informe se o título deve entrar na carteira simples.");return {companyCode:str(c.companyCode,"empresa",100,true),noteKey:str(c.noteKey,"nota",160,true),duplicataKey:str(c.duplicataKey,"duplicata",160),titleTypeKey:str(c.titleTypeKey,"tipo",100),selected:c.selected};});
  const operationHash=await hash(JSON.stringify({expectedRevision,baseId,selectionId,changes}));
  const previous=await db().prepare("SELECT id,status FROM receivables_snapshots WHERE owner_id=? AND kind='selection' AND file_hash=? AND company_mappings_json='[]'").bind(owner,operationHash).first<{id:string;status:string}>();
  if(previous?.status==="complete")return getReceivablesContext(owner);
  const st=await state(owner);if(st.revision!==expectedRevision||st.baseId!==baseId||st.selectionId!==selectionId)throw new CatalogError("A base ou a seleção mudou. Atualize o painel antes de alterar a carteira simples.",409);
  const resolved=await db().prepare(`SELECT j.key AS changeIndex,MIN(t.source_row) AS firstRow,t.company_code AS companyCode,t.company_alias AS companyAlias,t.company_alias_key AS companyAliasKey,t.note,t.note_key AS noteKey,t.duplicata,t.duplicata_key AS duplicataKey,t.title_type_key AS titleTypeKey FROM json_each(?) j JOIN receivables_titles t ON t.owner_id=? AND t.base_id=? AND t.company_code=json_extract(j.value,'$.companyCode') AND t.note_key=json_extract(j.value,'$.noteKey') AND (json_extract(j.value,'$.duplicataKey')='' OR t.duplicata_key=json_extract(j.value,'$.duplicataKey')) AND (json_extract(j.value,'$.titleTypeKey')='' OR t.title_type_key=json_extract(j.value,'$.titleTypeKey')) GROUP BY j.key ORDER BY CAST(j.key AS INTEGER)`).bind(JSON.stringify(changes),owner,baseId).all<ReceivablesSelectionEntry&{changeIndex:number}>();
  if(resolved.results.length!==changes.length)throw new CatalogError("Uma das notas ou parcelas não existe mais nesta posição. Atualize o painel.",409);
  const canonical:ReceivablesSelectionEntry[]=resolved.results.map(t=>{const change=changes[Number(t.changeIndex)];return {...t,sourceRow:0,duplicata:change.duplicataKey?t.duplicata:"",duplicataKey:change.duplicataKey,titleTypeKey:change.duplicataKey?change.titleTypeKey:"",action:change.selected?"include":"exclude"};});
  const id=crypto.randomUUID(),timestamp=now(),token=crypto.randomUUID();
  const statements:D1PreparedStatement[]=[db().prepare(`INSERT INTO receivables_snapshots(id,owner_id,kind,file_name,file_hash,as_of_date,encoding,headers_json,mode,parent_id,total_rows,chunk_count,status,created_at,commit_token) SELECT ?,?,'selection','Ajuste manual da carteira simples',?,?,'UTF-8','[]','add',?,?,0,'staging',?,? WHERE EXISTS(SELECT 1 FROM receivables_state WHERE owner_id=? AND revision=?)`).bind(id,owner,operationHash,today(),selectionId,canonical.length,timestamp,token,owner,expectedRevision)];
  const exists="EXISTS(SELECT 1 FROM receivables_snapshots WHERE owner_id=? AND id=? AND commit_token=?)";
  if(selectionId)statements.push(db().prepare(`INSERT INTO receivables_selection_items(owner_id,selection_id,entry_key,source_row,input_row,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action) SELECT owner_id,?,entry_key,source_row,0,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND ${exists}`).bind(id,owner,selectionId,owner,id,token));
  const changeJson=JSON.stringify(canonical.map(e=>({...e,entryKey:selectionKey(e)})));
  statements.push(db().prepare(`DELETE FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.duplicataKey')='' AND note_key=json_extract(j.value,'$.noteKey') AND (company_code=json_extract(j.value,'$.companyCode') OR (company_code='' AND company_alias_key=json_extract(j.value,'$.companyAliasKey'))))`).bind(owner,id,changeJson));
  statements.push(db().prepare(`INSERT INTO receivables_selection_items(owner_id,selection_id,entry_key,source_row,input_row,company_code,company_alias,company_alias_key,note,note_key,duplicata,duplicata_key,title_type_key,action) SELECT ?,?,json_extract(j.value,'$.entryKey'),0,1,json_extract(j.value,'$.companyCode'),json_extract(j.value,'$.companyAlias'),json_extract(j.value,'$.companyAliasKey'),json_extract(j.value,'$.note'),json_extract(j.value,'$.noteKey'),json_extract(j.value,'$.duplicata'),json_extract(j.value,'$.duplicataKey'),json_extract(j.value,'$.titleTypeKey'),json_extract(j.value,'$.action') FROM json_each(?) j WHERE ${exists} ON CONFLICT(owner_id,selection_id,entry_key) DO UPDATE SET action=excluded.action,input_row=1`).bind(owner,id,changeJson,owner,id,token));
  const selectionAmount=selectedSql(id);
  statements.push(db().prepare(`UPDATE receivables_snapshots SET status='complete',row_count=(SELECT COUNT(*) FROM receivables_selection_items WHERE owner_id=? AND selection_id=?),balance_cents=(SELECT COALESCE(SUM(CASE WHEN ${selectionAmount.sql}=1 AND t.canceled=0 THEN t.balance_cents ELSE 0 END),0) FROM receivables_titles t WHERE t.owner_id=? AND t.base_id=?),committed_at=? WHERE owner_id=? AND id=? AND commit_token=?`).bind(owner,id,...selectionAmount.params,owner,baseId,timestamp,owner,id,token));
  statements.push(db().prepare(`UPDATE receivables_state SET selection_id=?,revision=revision+1,updated_at=? WHERE owner_id=? AND revision=? AND ${exists}`).bind(id,timestamp,owner,expectedRevision,owner,id,token));
  const result=await db().batch(statements);if(!result[result.length-1].meta.changes)throw new CatalogError("A posição mudou durante a alteração. Atualize o painel.",409);
  return getReceivablesContext(owner);
}
