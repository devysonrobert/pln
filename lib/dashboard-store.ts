import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { normalizePortfolioText, portfolioSearchTerms } from "./portfolio-csv";
import { normalizeReceivableText } from "./receivables-csv";
import { persistentRead } from "./read-cache";
import { selectedSql } from "./receivables-store";
import {
  DASHBOARD_AGING, DASHBOARD_PAGE_SIZE, DASHBOARD_RANK_LIMIT,
  type DashboardAging, type DashboardCommercial, type DashboardCommercialRow, type DashboardFacets, type DashboardFilters,
  type DashboardFinance, type DashboardFinanceRow, type DashboardOption, type DashboardOverview, type DashboardPositions,
  type DashboardRank, type DashboardRowsPage, type DashboardSource,
} from "./dashboard-types";

/* Painel gerencial somente leitura. Cada fonte é lida em UMA varredura
 * materializada por consulta (totais, meses e rankings saem do mesmo scan),
 * sempre presa à posição vigente: última carteira concluída e base/seleção
 * ativas do contas a receber. Nada aqui grava no banco. */

type Bindable = string | number;
type Clause = { sql: string; params: Bindable[] };
type Pinned = DashboardPositions & { filters: Required<Pick<DashboardFilters, "scope" | "finScope">> & DashboardFilters };

const AGING_KEYS = new Set<DashboardAging>(["overdue", ...DASHBOARD_AGING.map(item => item.key)]);
const FACET_LIMIT = 3_000;
const CACHE_TTL_MS = 60_000;
const CACHE_ENTRIES = 64;

function db(): D1Database {
  if (!env.DB) throw new CatalogError("O painel ainda está sendo preparado. Tente novamente.", 503);
  return env.DB;
}
/** Data civil de São Paulo, a mesma usada pelo contas a receber. */
export function dashboardToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function addDays(value: string, days: number): string {
  const d = new Date(`${value}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function text(value: unknown, label: string, max = 240): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new CatalogError(`O filtro ${label} é inválido.`);
  const clean = value.trim();
  if (clean.length > max || /[\u0000-\u001F\u007F]/.test(clean)) throw new CatalogError(`O filtro ${label} é inválido.`);
  return clean;
}
function month(value: unknown, label: string): string {
  const clean = text(value, label, 7);
  if (clean && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(clean) || clean < "2000-01" || clean > "2100-12")) throw new CatalogError(`Selecione um mês válido em ${label}.`);
  return clean;
}
/** Código de empresa comparável entre Systêxtil-carteira e Systêxtil-títulos ("004" = "4"). */
export function canonicalCompany(value: string): string {
  const clean = value.trim().toUpperCase().replace(/^0+/, "");
  return clean || (value.trim() ? "0" : "");
}
/** Representante sem o código do Systêxtil: "00253 - FULANO" → "FULANO". Uma exportação traz o código e a outra não. */
export function representativeName(value: string): string {
  return value.trim().replace(/^\d+\s+-\s+/, "").trim();
}
const representativeSql = (expr: string) => `(CASE WHEN instr(${expr}, ' - ') > 1 AND ltrim(substr(${expr}, 1, instr(${expr}, ' - ') - 1), '0123456789') = ''
  THEN trim(substr(${expr}, instr(${expr}, ' - ') + 3)) ELSE trim(${expr}) END)`;
const companySql = (column: string) => `(CASE WHEN ltrim(upper(trim(${column})),'0')='' THEN '0' ELSE ltrim(upper(trim(${column})),'0') END)`;

export function dashboardFilters(input: Record<string, unknown>): Pinned["filters"] {
  const from = month(input.from, "início do período"), to = month(input.to, "fim do período");
  if (from && to && from > to) throw new CatalogError("O início do período deve ser anterior ao fim.");
  const scope = input.scope ?? "regular", finScope = input.finScope ?? "selected", aging = text(input.aging, "situação", 10);
  if (scope !== "regular" && scope !== "saldos" && scope !== "all") throw new CatalogError("Selecione coleções, SALDOS ou tudo.");
  if (finScope !== "selected" && finScope !== "all") throw new CatalogError("Selecione notas acompanhadas ou base inteira.");
  if (aging && !AGING_KEYS.has(aging as DashboardAging)) throw new CatalogError("Situação de vencimento inválida.");
  const q = text(input.q, "busca", 160);
  if (portfolioSearchTerms(q).length > 12) throw new CatalogError("Use até 12 termos na busca.");
  const company = text(input.company, "empresa", 80);
  return {
    from, to, scope, finScope, q, aging: (aging || undefined) as DashboardAging | undefined,
    company: company ? canonicalCompany(company) : "", group: normalizePortfolioText(text(input.group, "grupo econômico", 240)),
    representative: representativeName(text(input.representative, "representante", 240)), reference: text(input.reference, "referência", 100),
    collection: text(input.collection, "coleção", 240),
  };
}

// Posições concluídas não mudam (carteira, base e seleção de títulos): a chave leva os ids
// das posições, os filtros e a data de referência. 1º nível em memória do isolate; 2º no D1
// (read_cache), que sobrevive entre isolates e é o que de fato poupa as varreduras.
type CacheEntry = { json: string; expiresAt: number };
const caches = new WeakMap<D1Database, Map<string, CacheEntry>>();
async function cached<T>(owner: string, namespace: string, parts: readonly unknown[], read: () => Promise<T>): Promise<T> {
  const database = db();
  let cache = caches.get(database);
  if (!cache) { cache = new Map(); caches.set(database, cache); }
  const key = JSON.stringify([owner, namespace, ...parts]), current = Date.now(), hit = cache.get(key);
  if (hit && hit.expiresAt > current) return JSON.parse(hit.json) as T;
  const value = await persistentRead(owner, `dashboard.${namespace}`, parts, read);
  if (cache.size >= CACHE_ENTRIES) for (const [entryKey, entry] of cache) if (entry.expiresAt <= current || cache.size >= CACHE_ENTRIES) cache.delete(entryKey);
  cache.set(key, { json: JSON.stringify(value), expiresAt: current + CACHE_TTL_MS });
  return value;
}

async function positions(owner: string): Promise<DashboardPositions> {
  const [portfolio, state] = await db().batch([
    db().prepare(`SELECT s.id AS snapshotId, s.as_of_date AS asOfDate, s.file_name AS fileName FROM portfolio_snapshots s
      WHERE s.owner_id = ? AND s.status = 'complete' ORDER BY s.as_of_date DESC, s.committed_at DESC, s.id DESC LIMIT 1`).bind(owner),
    db().prepare(`SELECT st.base_id AS baseId, st.selection_id AS selectionId, st.revision, b.as_of_date AS asOfDate, b.file_name AS fileName,
        sel.as_of_date AS selectionAsOfDate
      FROM receivables_state st
      JOIN receivables_snapshots b ON b.owner_id = st.owner_id AND b.id = st.base_id AND b.kind = 'base' AND b.status = 'complete'
      LEFT JOIN receivables_snapshots sel ON sel.owner_id = st.owner_id AND sel.id = st.selection_id AND sel.kind = 'selection' AND sel.status = 'complete'
      WHERE st.owner_id = ?`).bind(owner),
  ]);
  const commercial = (portfolio.results[0] as DashboardPositions["commercial"] | undefined) ?? null;
  const fin = state.results[0] as (Omit<NonNullable<DashboardPositions["finance"]>, "selectionId" | "selectionAsOfDate"> & { selectionId: string | null; selectionAsOfDate: string | null }) | undefined;
  return {
    commercial, today: dashboardToday(),
    finance: fin ? { ...fin, selectionId: fin.selectionAsOfDate ? fin.selectionId : null, revision: Number(fin.revision) } : null,
  };
}
async function pin(owner: string, input: Record<string, unknown>): Promise<Pinned> {
  const filters = dashboardFilters(input);
  return { ...(await positions(owner)), filters };
}

/* ---------- carteira comercial ---------- */

function commercialWhere(owner: string, p: Pinned): Clause & { ignored: string[] } {
  const f = p.filters, clauses = ["r.owner_id = ?", "r.snapshot_id = ?"], params: Bindable[] = [owner, p.commercial?.snapshotId ?? ""];
  if (f.scope !== "all") { clauses.push("r.is_saldos = ?"); params.push(f.scope === "saldos" ? 1 : 0); }
  if (f.from) { const [y, m] = f.from.split("-").map(Number); clauses.push("r.delivery_year >= ? AND r.delivery_year * 100 + r.delivery_month >= ?"); params.push(y, y * 100 + m); }
  if (f.to) { const [y, m] = f.to.split("-").map(Number); clauses.push("r.delivery_year <= ? AND r.delivery_year * 100 + r.delivery_month <= ?"); params.push(y, y * 100 + m); }
  if (f.company) { clauses.push(`${companySql("r.company_code")} = ?`); params.push(f.company); }
  if (f.group) { clauses.push("r.economic_group_key = ?"); params.push(f.group); }
  if (f.reference) { clauses.push("r.reference = ? COLLATE NOCASE"); params.push(f.reference); }
  if (f.collection) { clauses.push("r.collection = ?"); params.push(f.collection); }
  // O representante não tem coluna própria na carteira: vem da linha original do Systêxtil.
  if (f.representative) { clauses.push(`${representativeSql("json_extract(r.row_json, '$.raw.NOME_REPRESENTANTE')")} = ?`); params.push(f.representative); }
  for (const term of portfolioSearchTerms(f.q ?? "")) { clauses.push("instr(r.search_text, ?) > 0"); params.push(term); }
  return { sql: clauses.join(" AND "), params, ignored: f.aging ? ["situação de vencimento"] : [] };
}
type Aggregate = { kind: string; key: string; label: string; v1: number; v2: number; v3: number; v4: number; v5: number; v6: number; v7: number; v8: number; v9: number; v10: number; n: number };
function safe(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new CatalogError("Os totais do painel excedem a precisão permitida.", 422);
  return n;
}
function rank(rows: Aggregate[], kind: string): DashboardRank[] {
  return rows.filter(row => row.kind === kind).map(row => ({ key: String(row.key), label: String(row.label || row.key || "Sem identificação"), valueCents: safe(row.v1), secondaryCents: safe(row.v2), count: safe(row.n) }));
}
const zeros = (from: number, to = 10) => Array.from({ length: to - from + 1 }, (_, i) => `0 AS v${from + i}`).join(", ");

async function commercialOverview(owner: string, p: Pinned): Promise<DashboardCommercial> {
  const w = commercialWhere(owner, p);
  const value = await cached(owner, "commercial", [w.sql, ...w.params, p.today], async (): Promise<Omit<DashboardCommercial, "ignored">> => {
    const top = (kind: string, key: string, label: string) => `SELECT * FROM (SELECT '${kind}' AS kind, ${key} AS key, MAX(${label}) AS label,
      SUM(balance_value_cents) AS v1, SUM(sold_value_cents) AS v2, ${zeros(3)}, COUNT(*) AS n FROM m GROUP BY ${key}
      ORDER BY v1 DESC, v2 DESC, label LIMIT ${DASHBOARD_RANK_LIMIT})`;
    const result = await db().prepare(`WITH m AS MATERIALIZED (
        SELECT r.delivery_year, r.delivery_month, r.delivery_date, r.company_code, r.order_code, r.economic_group_key, r.economic_group,
          r.reference, r.collection, r.sold_quantity, r.invoiced_quantity, r.balance_quantity,
          r.sold_value_cents, r.invoiced_value_cents, r.balance_value_cents
        FROM portfolio_rows r WHERE ${w.sql})
      SELECT 'total' AS kind, '' AS key, '' AS label, COALESCE(SUM(sold_value_cents), 0) AS v1, COALESCE(SUM(invoiced_value_cents), 0) AS v2,
        COALESCE(SUM(balance_value_cents), 0) AS v3, COALESCE(SUM(sold_quantity), 0) AS v4, COALESCE(SUM(invoiced_quantity), 0) AS v5,
        COALESCE(SUM(balance_quantity), 0) AS v6, COUNT(DISTINCT json_array(company_code, order_code)) AS v7,
        COUNT(DISTINCT economic_group_key) AS v8, COUNT(DISTINCT reference) AS v9,
        COALESCE(SUM(CASE WHEN delivery_date < ? THEN balance_value_cents ELSE 0 END), 0) AS v10, COUNT(*) AS n FROM m
      UNION ALL SELECT 'month', printf('%04d-%02d', delivery_year, delivery_month), '', SUM(sold_value_cents), SUM(invoiced_value_cents),
        SUM(balance_value_cents), ${zeros(4)}, COUNT(*) FROM m GROUP BY delivery_year, delivery_month
      UNION ALL ${top("group", "economic_group_key", "economic_group")}
      UNION ALL ${top("reference", "upper(reference)", "reference")}
      UNION ALL ${top("collection", "collection", "collection")}`).bind(...w.params, p.today).all<Aggregate>();
    const rows = result.results, total = rows.find(row => row.kind === "total");
    if (!total) throw new CatalogError("Não foi possível totalizar a carteira.", 500);
    return {
      soldCents: safe(total.v1), invoicedCents: safe(total.v2), balanceCents: safe(total.v3), lateBalanceCents: safe(total.v10),
      soldQuantity: safe(total.v4), invoicedQuantity: safe(total.v5), balanceQuantity: safe(total.v6),
      rowCount: safe(total.n), orderCount: safe(total.v7), groupCount: safe(total.v8), referenceCount: safe(total.v9),
      months: rows.filter(row => row.kind === "month").map(row => ({ month: String(row.key), soldCents: safe(row.v1), invoicedCents: safe(row.v2), balanceCents: safe(row.v3) }))
        .sort((a, b) => a.month.localeCompare(b.month)),
      groups: rank(rows, "group"), references: rank(rows, "reference"), collections: rank(rows, "collection"),
    };
  });
  return { ...value, ignored: w.ignored };
}

/* ---------- contas a receber ---------- */

function agingBounds(today: string) {
  return { d60: addDays(today, -60), d30: addDays(today, -30), n7: addDays(today, 7), n30: addDays(today, 30), n60: addDays(today, 60) };
}
function agingClause(key: DashboardAging, today: string): Clause {
  const b = agingBounds(today);
  switch (key) {
    case "overdue": return { sql: "t.effective_due_on < ?", params: [today] };
    case "over60": return { sql: "t.effective_due_on < ?", params: [b.d60] };
    case "over30": return { sql: "t.effective_due_on >= ? AND t.effective_due_on < ?", params: [b.d60, b.d30] };
    case "over1": return { sql: "t.effective_due_on >= ? AND t.effective_due_on < ?", params: [b.d30, today] };
    case "next7": return { sql: "t.effective_due_on >= ? AND t.effective_due_on <= ?", params: [today, b.n7] };
    case "next30": return { sql: "t.effective_due_on > ? AND t.effective_due_on <= ?", params: [b.n7, b.n30] };
    case "next60": return { sql: "t.effective_due_on > ? AND t.effective_due_on <= ?", params: [b.n30, b.n60] };
    case "later": return { sql: "t.effective_due_on > ?", params: [b.n60] };
  }
}
/** Títulos em aberto (não cancelados, com saldo) da base ativa, já filtrados; `selected` segue a regra da carteira simples. */
function financeChosen(owner: string, p: Pinned): Clause & { ignored: string[] } {
  const f = p.filters, clauses = ["t.owner_id = ?", "t.base_id = ?", "t.canceled = 0", "t.balance_cents > 0"];
  const params: Bindable[] = [owner, p.finance?.baseId ?? ""];
  if (f.from) { clauses.push("t.effective_due_on >= ?"); params.push(`${f.from}-01`); }
  if (f.to) { clauses.push("t.effective_due_on <= ?"); params.push(monthEnd(f.to)); }
  if (f.company) { clauses.push(`${companySql("t.company_code")} = ?`); params.push(f.company); }
  if (f.group) { clauses.push("t.economic_group_key = ?"); params.push(f.group); }
  if (f.representative) { clauses.push(`${representativeSql("t.representative")} = ?`); params.push(f.representative); }
  if (f.aging) { const a = agingClause(f.aging, p.today); clauses.push(a.sql); params.push(...a.params); }
  for (const term of normalizeReceivableText(f.q ?? "").split(/\s+/).filter(Boolean).slice(0, 12)) { clauses.push("instr(t.search_text, ?) > 0"); params.push(term); }
  const selected = selectedSql(f.finScope === "selected" ? p.finance?.selectionId ?? null : null);
  const ignored = [...(f.reference ? ["referência"] : []), ...(f.collection ? ["coleção"] : [])];
  return {
    sql: `WITH chosen AS (SELECT t.*, ${f.finScope === "selected" ? selected.sql : "1"} AS selected FROM receivables_titles t WHERE ${clauses.join(" AND ")})`,
    params: [...(f.finScope === "selected" ? selected.params as Bindable[] : []), ...params], ignored,
  };
}

async function financeOverview(owner: string, p: Pinned): Promise<DashboardFinance> {
  const c = financeChosen(owner, p), t = p.today, b = agingBounds(t);
  const value = await cached(owner, "finance", [c.sql, ...c.params, p.finance?.selectionId, p.finance?.revision, t], async (): Promise<Omit<DashboardFinance, "ignored" | "scope">> => {
    const top = (kind: string, key: string, label: string) => `SELECT * FROM (SELECT '${kind}' AS kind, ${key} AS key, MAX(${label}) AS label,
      SUM(b) AS v1, SUM(CASE WHEN d < ? THEN b ELSE 0 END) AS v2, ${zeros(3)}, COUNT(*) AS n FROM m GROUP BY ${key}
      ORDER BY v1 DESC, label LIMIT ${DASHBOARD_RANK_LIMIT})`;
    const bucket = `CASE WHEN d < ? THEN 'over60' WHEN d < ? THEN 'over30' WHEN d < ? THEN 'over1' WHEN d <= ? THEN 'next7'
      WHEN d <= ? THEN 'next30' WHEN d <= ? THEN 'next60' ELSE 'later' END`;
    const result = await db().prepare(`${c.sql}, m AS MATERIALIZED (
        SELECT t.effective_due_on AS d, t.balance_cents AS b, t.economic_group_key, t.economic_group, ${representativeSql("t.representative")} AS representative
        FROM chosen t WHERE t.selected = 1)
      SELECT 'total' AS kind, '' AS key, '' AS label, COALESCE(SUM(b), 0) AS v1, COALESCE(SUM(CASE WHEN d < ? THEN b ELSE 0 END), 0) AS v2,
        COALESCE(SUM(CASE WHEN d >= ? AND d <= ? THEN b ELSE 0 END), 0) AS v3, COALESCE(SUM(CASE WHEN d >= ? AND d <= ? THEN b ELSE 0 END), 0) AS v4,
        COALESCE(SUM(CASE WHEN d < ? THEN 1 ELSE 0 END), 0) AS v5, COUNT(DISTINCT economic_group_key) AS v6, ${zeros(7)}, COUNT(*) AS n FROM m
      UNION ALL SELECT 'aging', ${bucket}, '', SUM(b), 0, ${zeros(3)}, COUNT(*) FROM m GROUP BY 2
      UNION ALL SELECT 'month', substr(d, 1, 7), '', SUM(b), SUM(CASE WHEN d < ? THEN b ELSE 0 END), ${zeros(3)}, COUNT(*) FROM m GROUP BY 2
      UNION ALL ${top("group", "economic_group_key", "economic_group")}
      UNION ALL ${top("representative", "representative", "representative")}`)
      .bind(...c.params, t, t, b.n7, t, b.n30, t, b.d60, b.d30, t, b.n7, b.n30, b.n60, t, t, t).all<Aggregate>();
    const rows = result.results, total = rows.find(row => row.kind === "total");
    if (!total) throw new CatalogError("Não foi possível totalizar o contas a receber.", 500);
    const aging = new Map(rows.filter(row => row.kind === "aging").map(row => [String(row.key), row]));
    return {
      openCents: safe(total.v1), overdueCents: safe(total.v2), next7Cents: safe(total.v3), next30Cents: safe(total.v4),
      titleCount: safe(total.n), overdueCount: safe(total.v5), groupCount: safe(total.v6),
      aging: DASHBOARD_AGING.map(item => ({ ...item, cents: safe(aging.get(item.key)?.v1), count: safe(aging.get(item.key)?.n) })),
      months: rows.filter(row => row.kind === "month").map(row => ({ month: String(row.key), openCents: safe(row.v1), overdueCents: safe(row.v2) }))
        .sort((x, y) => x.month.localeCompare(y.month)),
      groups: rank(rows, "group"), representatives: rank(rows, "representative").map(item => ({ ...item, label: item.key ? item.label : "Sem representante" })),
    };
  });
  return { ...value, scope: p.filters.finScope, ignored: c.ignored };
}

/* ---------- seções públicas ---------- */

export async function getDashboardOverview(owner: string, input: Record<string, unknown>): Promise<DashboardOverview> {
  const p = await pin(owner, input), notices: DashboardOverview["notices"] = {};
  let finance: DashboardFinance | null = null, commercial: DashboardCommercial | null = null;
  if (!p.commercial) notices.commercial = "Nenhuma posição da carteira importada. Importe o CSV em Comercial › Carteira.";
  else commercial = await commercialOverview(owner, p);
  if (!p.finance) notices.finance = "Nenhuma base de títulos importada. Importe em Financeiro › Carteira simples.";
  else if (p.filters.finScope === "selected" && !p.finance.selectionId) notices.finance = "Base importada, mas nenhuma nota selecionada para acompanhar. Mostre a base inteira ou selecione as notas em Financeiro › Carteira simples.";
  else finance = await financeOverview(owner, p);
  return { positions: { commercial: p.commercial, finance: p.finance, today: p.today }, commercial, finance, notices };
}

export async function getDashboardRows(owner: string, input: Record<string, unknown>): Promise<DashboardRowsPage<DashboardCommercialRow | DashboardFinanceRow>> {
  const source = input.source as DashboardSource;
  if (source !== "commercial" && source !== "finance") throw new CatalogError("Selecione carteira ou contas a receber.");
  const pageNumber = Number(input.page ?? 1);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 10_000) throw new CatalogError("Página inválida.");
  const p = await pin(owner, input), pageSize = DASHBOARD_PAGE_SIZE, offset = (pageNumber - 1) * pageSize;
  const empty = { source, rows: [], total: 0, totalCents: 0, page: pageNumber, pageSize };
  if (source === "commercial") {
    if (!p.commercial) return empty;
    const w = commercialWhere(owner, p);
    return cached(owner, "rows.commercial", [w.sql, ...w.params, pageNumber, pageSize], async () => {
      const [count, page] = await db().batch([
        db().prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(r.balance_value_cents), 0) AS totalCents FROM portfolio_rows r WHERE ${w.sql}`).bind(...w.params),
        db().prepare(`SELECT r.source_row AS sourceRow, r.company_code AS companyCode, r.company_name AS companyName, r.order_code AS orderCode,
            r.economic_group AS economicGroup, r.reference, r.article, r.color, r.collection, r.delivery_date AS deliveryDate,
            r.sold_quantity AS soldQuantity, r.invoiced_quantity AS invoicedQuantity, r.balance_quantity AS balanceQuantity,
            r.sold_value_cents AS soldCents, r.invoiced_value_cents AS invoicedCents, r.balance_value_cents AS balanceCents
          FROM portfolio_rows r WHERE ${w.sql} ORDER BY r.balance_value_cents DESC, r.delivery_date, r.source_row LIMIT ? OFFSET ?`).bind(...w.params, pageSize, offset),
      ]);
      const totals = count.results[0] as { total: number; totalCents: number };
      return { source, rows: page.results as unknown as DashboardCommercialRow[], total: safe(totals.total), totalCents: safe(totals.totalCents), page: pageNumber, pageSize };
    });
  }
  if (!p.finance || (p.filters.finScope === "selected" && !p.finance.selectionId)) return empty;
  const c = financeChosen(owner, p);
  const stored = await cached(owner, "rows.finance", [c.sql, ...c.params, pageNumber, pageSize], async () => {
    const [count, page] = await db().batch([
      db().prepare(`${c.sql} SELECT COUNT(*) AS total, COALESCE(SUM(t.balance_cents), 0) AS totalCents FROM chosen t WHERE t.selected = 1`).bind(...c.params),
      db().prepare(`${c.sql} SELECT t.source_row AS sourceRow, t.company_code AS companyCode, t.company_alias AS companyAlias, t.note, t.duplicata,
          t.title_type AS titleType, t.client_name AS clientName, t.economic_group AS economicGroup, t.representative,
          t.issued_on AS issuedOn, t.effective_due_on AS effectiveDueOn, t.original_cents AS originalCents, t.balance_cents AS balanceCents
        FROM chosen t WHERE t.selected = 1 ORDER BY t.effective_due_on, t.balance_cents DESC, t.source_row LIMIT ? OFFSET ?`).bind(...c.params, pageSize, offset),
    ]);
    const totals = count.results[0] as { total: number; totalCents: number };
    return { rows: page.results as unknown as Omit<DashboardFinanceRow, "daysLate">[], total: safe(totals.total), totalCents: safe(totals.totalCents) };
  });
  // Dias de atraso dependem de hoje: calculados fora do cache.
  const today = Date.parse(`${p.today}T00:00:00Z`);
  const rows = stored.rows.map(row => ({
    ...row, daysLate: Math.max(0, Math.round((today - Date.parse(`${row.effectiveDueOn}T00:00:00Z`)) / 86_400_000)),
  }));
  return { source, rows, total: stored.total, totalCents: stored.totalCents, page: pageNumber, pageSize };
}

function mergeOptions(lists: DashboardOption[][], key: (value: string) => string = value => value): DashboardOption[] {
  const merged = new Map<string, DashboardOption>();
  for (const list of lists) for (const option of list) {
    const value = key(String(option.value ?? "")); if (!value || merged.has(value)) continue;
    merged.set(value, { value, label: String(option.label || option.value) });
  }
  return [...merged.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}
export async function getDashboardFacets(owner: string): Promise<DashboardFacets> {
  const base = await positions(owner);
  // As listas dependem só das posições; `positions` (data de hoje, seleção, revisão) sai sempre fresco.
  const lists = await cached(owner, "facets", [base.commercial?.snapshotId, base.finance?.baseId], async (): Promise<Omit<DashboardFacets, "positions">> => {
    const snap = base.commercial?.snapshotId ?? "", baseId = base.finance?.baseId ?? "";
    const r = await db().batch([
      db().prepare(`SELECT company_code AS value, MAX(company_name) AS label FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ? GROUP BY company_code LIMIT ${FACET_LIMIT}`).bind(owner, snap),
      db().prepare(`SELECT company_code AS value, MIN(company_alias) AS label FROM receivables_companies WHERE owner_id = ? AND base_id = ? GROUP BY company_code LIMIT ${FACET_LIMIT}`).bind(owner, baseId),
      db().prepare(`SELECT economic_group_key AS value, MAX(economic_group) AS label FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ? GROUP BY economic_group_key LIMIT ${FACET_LIMIT}`).bind(owner, snap),
      db().prepare(`SELECT economic_group_key AS value, MIN(economic_group) AS label FROM receivables_titles WHERE owner_id = ? AND base_id = ? GROUP BY economic_group_key LIMIT ${FACET_LIMIT}`).bind(owner, baseId),
      db().prepare(`SELECT DISTINCT representative AS value, representative AS label FROM receivables_titles WHERE owner_id = ? AND base_id = ? AND representative <> '' LIMIT ${FACET_LIMIT}`).bind(owner, baseId),
      db().prepare(`SELECT DISTINCT json_extract(row_json, '$.raw.NOME_REPRESENTANTE') AS value, json_extract(row_json, '$.raw.NOME_REPRESENTANTE') AS label
        FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ? AND COALESCE(json_extract(row_json, '$.raw.NOME_REPRESENTANTE'), '') <> '' LIMIT ${FACET_LIMIT}`).bind(owner, snap),
      db().prepare(`SELECT upper(reference) AS value, MAX(reference) AS label FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ? GROUP BY upper(reference) LIMIT ${FACET_LIMIT}`).bind(owner, snap),
      db().prepare(`SELECT DISTINCT collection AS value, collection AS label FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ? AND collection <> '' LIMIT ${FACET_LIMIT}`).bind(owner, snap),
    ]);
    const list = (index: number) => r[index].results as unknown as DashboardOption[];
    return {
      companies: mergeOptions([list(0), list(1)], canonicalCompany),
      groups: mergeOptions([list(2), list(3)]),
      representatives: mergeOptions([list(4), list(5)].map(items => items.map(item => ({ value: representativeName(String(item.value)), label: representativeName(String(item.label)) })))),
      references: mergeOptions([list(6)]), collections: mergeOptions([list(7)]),
    };
  });
  return { positions: base, ...lists };
}

export async function getDashboardSection(owner: string, input: Record<string, unknown>): Promise<unknown> {
  const section = input.section ?? "overview";
  if (section === "facets") return getDashboardFacets(owner);
  if (section === "overview") return getDashboardOverview(owner, input);
  if (section === "rows") return getDashboardRows(owner, input);
  throw new CatalogError("Seção do painel inválida.");
}
