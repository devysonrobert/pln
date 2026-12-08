"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import type {
  DashboardAging, DashboardCommercialRow, DashboardFacets, DashboardFilters, DashboardFinanceRow, DashboardOption,
  DashboardOverview, DashboardRowsPage, DashboardSource,
} from "@/lib/dashboard-types";
import { BarList, ColumnChart, Legend, type Series } from "./dashboard-charts";
import { count, dateBr, money, moneyWhole, monthLong, monthShort, plural, share } from "./dashboard-format";
import { dashboardQuery, useDashboardSection } from "./use-dashboard";

type Period = "all" | "month" | "next3" | "year" | "lastYear" | "custom";
type State = { filters: DashboardFilters; period: Period };
const STORAGE_KEY = "pln-dashboard-v1";
const PERIODS: { value: Period; label: string }[] = [
  { value: "all", label: "Todo o período" }, { value: "month", label: "Este mês" }, { value: "next3", label: "Próximos 3 meses" },
  { value: "year", label: "Este ano" }, { value: "lastYear", label: "Ano passado" }, { value: "custom", label: "Escolher meses" },
];
const COMMERCIAL_SERIES: Series[] = [{ key: "invoiced", label: "Faturado", tone: "s1" }, { key: "balance", label: "A faturar", tone: "s2" }];
const AGING_SERIES: Series[] = [{ key: "overdue", label: "Vencido", tone: "critical" }, { key: "open", label: "A vencer", tone: "s1" }];
const AGING_CHIP: Record<DashboardAging, string> = { overdue: "Só vencidos", over60: "Vencido há +60 dias", over30: "Vencido há 31–60 dias", over1: "Vencido há 1–30 dias", next7: "Vence em até 7 dias", next30: "Vence em 8–30 dias", next60: "Vence em 31–60 dias", later: "Vence após 60 dias" };
const AGING_SHORT: Record<string, string> = { over60: "60+ atr.", over30: "31–60 atr.", over1: "1–30 atr.", next7: "0–7 d", next30: "8–30 d", next60: "31–60 d", later: "60+ d" };

const spMonth = () => new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date());
function addMonths(month: string, n: number) { const d = new Date(`${month}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); }
function periodRange(period: Period, current = spMonth()): Pick<DashboardFilters, "from" | "to"> {
  const year = current.slice(0, 4);
  if (period === "month") return { from: current, to: current };
  if (period === "next3") return { from: current, to: addMonths(current, 2) };
  if (period === "year") return { from: `${year}-01`, to: `${year}-12` };
  if (period === "lastYear") return { from: `${Number(year) - 1}-01`, to: `${Number(year) - 1}-12` };
  return { from: undefined, to: undefined };
}
const initial: State = { period: "all", filters: { scope: "regular", finScope: "selected" } };
function restore(): State {
  if (typeof window === "undefined") return initial;
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null") as State | null;
    if (!saved || typeof saved !== "object" || !saved.filters) return initial;
    // Presets relativos são recalculados: "Este mês" continua sendo o mês corrente.
    return saved.period === "custom" ? saved : { period: saved.period, filters: { ...saved.filters, ...periodRange(saved.period) } };
  } catch { return initial; }
}
const findLabel = (options: DashboardOption[] | undefined, value?: string) => value ? options?.find(o => o.value === value)?.label ?? value : "";

/** Painel gerencial do Início: indicadores visíveis de cara, filtros combináveis e os registros que formam cada número. */
export function DashboardPanel() {
  const [state, setState] = useState<State>(restore);
  const [revision, setRevision] = useState(0);
  const [moreFilters, setMoreFilters] = useState(false);
  const [commercialRank, setCommercialRank] = useState<"groups" | "references" | "collections">("groups");
  const [financeRank, setFinanceRank] = useState<"groups" | "representatives">("groups");
  const [table, setTable] = useState<{ source: DashboardSource; page: number } | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [q, setQ] = useState(() => state.filters.q ?? "");
  const { filters, period } = state;

  useEffect(() => { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }, [state]);
  useEffect(() => {
    const timer = window.setTimeout(() => setState(s => (s.filters.q ?? "") === q.trim() ? s : { ...s, filters: { ...s.filters, q: q.trim() || undefined } }), 400);
    return () => window.clearTimeout(timer);
  }, [q]);

  const query = dashboardQuery(filters);
  const facets = useDashboardSection<DashboardFacets>("section=facets", revision);
  const overview = useDashboardSection<DashboardOverview>(`section=overview&${query}`, revision);
  const rowsQuery = table ? `section=rows&${dashboardQuery(filters, { source: table.source, page: table.page })}` : null;
  const rows = useDashboardSection<DashboardRowsPage<DashboardCommercialRow | DashboardFinanceRow>>(rowsQuery, revision);

  function patch(next: Partial<DashboardFilters>, label?: [string, string]) {
    if (label) setLabels(l => ({ ...l, [label[0]]: label[1] }));
    setState(s => ({ ...s, filters: { ...s.filters, ...next } }));
    setTable(t => t ? { ...t, page: 1 } : t);
  }
  function toggle<K extends keyof DashboardFilters>(key: K, value: DashboardFilters[K], label?: string) {
    patch({ [key]: filters[key] === value ? undefined : value } as Partial<DashboardFilters>, label ? [`${key}:${String(value)}`, label] : undefined);
  }
  function choosePeriod(next: Period) { setState(s => ({ period: next, filters: { ...s.filters, ...(next === "custom" ? { from: s.filters.from ?? spMonth(), to: s.filters.to ?? spMonth() } : periodRange(next)) } })); }
  function clear() { setQ(""); setState(s => ({ period: "all", filters: { scope: s.filters.scope, finScope: s.filters.finScope } })); setTable(null); }

  const f = facets.data, o = overview.data, c = o?.commercial ?? null, fin = o?.finance ?? null;
  const chips = useMemo(() => {
    const list: { key: keyof DashboardFilters; text: string }[] = [];
    if (filters.company) list.push({ key: "company", text: `Empresa ${findLabel(f?.companies, filters.company)}` });
    if (filters.group) list.push({ key: "group", text: labels[`group:${filters.group}`] ?? findLabel(f?.groups, filters.group) });
    if (filters.representative) list.push({ key: "representative", text: `Rep. ${filters.representative}` });
    if (filters.reference) list.push({ key: "reference", text: `Ref. ${filters.reference}` });
    if (filters.collection) list.push({ key: "collection", text: filters.collection });
    if (filters.aging) list.push({ key: "aging", text: AGING_CHIP[filters.aging] });
    if (filters.q) list.push({ key: "q", text: `“${filters.q}”` });
    return list;
  }, [filters, f, labels]);
  const periodText = filters.from && filters.to ? (filters.from === filters.to ? monthLong(filters.from) : `${monthShort(filters.from)} a ${monthShort(filters.to)}`) : "todo o período";
  const busy = overview.stale || (overview.status === "loading" && !o);

  return <section className="dash" aria-label="Painel gerencial" aria-busy={busy}>
    <div className="dash-filters" role="search" aria-label="Filtros do painel">
      <div className="dash-filter-row">
        <label className="dash-field dash-period"><span>Período</span>
          <select value={period} onChange={e => choosePeriod(e.target.value as Period)}>{PERIODS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
        </label>
        {period === "custom" && <>
          <label className="dash-field dash-month"><span>De</span><input type="month" value={filters.from ?? ""} onChange={e => /^\d{4}-\d{2}$/.test(e.target.value) && patch({ from: e.target.value, ...(filters.to && e.target.value > filters.to ? { to: e.target.value } : {}) })}/></label>
          <label className="dash-field dash-month"><span>Até</span><input type="month" value={filters.to ?? ""} min={filters.from} onChange={e => /^\d{4}-\d{2}$/.test(e.target.value) && patch({ to: e.target.value })}/></label>
        </>}
        <label className="dash-field dash-grow"><span>Cliente (grupo econômico)</span>
          <OptionInput options={f?.groups} value={filters.group} placeholder="Todos os clientes" onChange={(value, label) => patch({ group: value }, value ? [`group:${value}`, label] : undefined)}/>
        </label>
        <label className="dash-field dash-search"><span>Busca</span><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Pedido, nota, CNPJ…"/></label>
        <button type="button" className={`dash-more${moreFilters ? " is-open" : ""}`} aria-expanded={moreFilters} aria-controls="dash-more-filters" onClick={() => setMoreFilters(v => !v)}>
          <SlidersHorizontal size={16} aria-hidden="true"/>Mais filtros{[filters.company, filters.representative, filters.reference, filters.collection].filter(Boolean).length ? <b>{[filters.company, filters.representative, filters.reference, filters.collection].filter(Boolean).length}</b> : null}
        </button>
        <button type="button" className="dash-icon" onClick={() => setRevision(r => r + 1)} aria-label="Atualizar painel" title="Atualizar"><RefreshCw size={16} aria-hidden="true" className={busy ? "dash-spin" : ""}/></button>
      </div>
      {moreFilters && <div className="dash-filter-row dash-filter-more" id="dash-more-filters">
        <label className="dash-field"><span>Empresa</span>
          <select value={filters.company ?? ""} onChange={e => patch({ company: e.target.value || undefined })}><option value="">Todas</option>{f?.companies.map(o => <option key={o.value} value={o.value}>{o.label} ({o.value})</option>)}</select>
        </label>
        <label className="dash-field dash-grow"><span>Representante</span>
          <OptionInput options={f?.representatives} value={filters.representative} placeholder="Todos" onChange={value => patch({ representative: value })}/>
        </label>
        <label className="dash-field"><span>Referência <small>carteira</small></span>
          <OptionInput options={f?.references} value={filters.reference} placeholder="Todas" onChange={value => patch({ reference: value })}/>
        </label>
        <label className="dash-field"><span>Coleção <small>carteira</small></span>
          <select value={filters.collection ?? ""} onChange={e => patch({ collection: e.target.value || undefined })}><option value="">Todas</option>{f?.collections.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </label>
        <label className="dash-field"><span>Carteira</span>
          <select value={filters.scope ?? "regular"} onChange={e => patch({ scope: e.target.value as DashboardFilters["scope"] })}><option value="regular">Coleções</option><option value="saldos">SALDOS</option><option value="all">Coleções + SALDOS</option></select>
        </label>
      </div>}
      {chips.length > 0 && <div className="dash-chips" aria-label="Filtros ativos">
        {chips.map(chip => <button type="button" key={chip.key} onClick={() => { if (chip.key === "q") setQ(""); patch({ [chip.key]: undefined }); }} aria-label={`Remover filtro ${chip.text}`}>{chip.text}<X size={13} aria-hidden="true"/></button>)}
        <button type="button" className="dash-clear" onClick={clear}>Limpar tudo</button>
      </div>}
    </div>

    {overview.status === "error" && <div className="dash-error" role="alert"><AlertTriangle size={17} aria-hidden="true"/><span>{overview.error}{o ? " Os números abaixo são da consulta anterior." : ""}</span><button type="button" onClick={() => setRevision(r => r + 1)}>Tentar novamente</button></div>}
    {!o && overview.status === "loading" && <p className="dash-loading" role="status">Consultando carteira e contas a receber…</p>}

    {o && <div className={`dash-body${overview.stale ? " is-stale" : ""}`}>
      <p className="dash-stamp" role="status">
        {o.positions.commercial ? `Carteira de ${dateBr(o.positions.commercial.asOfDate)}` : "Carteira não importada"}
        {" · "}{o.positions.finance ? `Títulos de ${dateBr(o.positions.finance.asOfDate)}` : "Títulos não importados"}
        {" · "}{periodText}
      </p>
      <div className="dash-kpis">
        <Kpi label="A faturar" value={c && c.rowCount ? moneyWhole(c.balanceCents) : null} title={c ? money(c.balanceCents) : undefined}
          detail={!c ? "Sem carteira importada" : !c.rowCount ? "Sem pedidos nestes filtros" : `${plural(c.balanceQuantity, "peça", "peças")} · ${plural(c.orderCount, "pedido", "pedidos")}`}
          alert={c && c.lateBalanceCents > 0 ? `${moneyWhole(c.lateBalanceCents)} com entrega vencida` : undefined}/>
        <Kpi label="Faturado" value={c && c.rowCount ? moneyWhole(c.invoicedCents) : null} title={c ? money(c.invoicedCents) : undefined}
          detail={!c ? "Sem carteira importada" : !c.rowCount ? "Sem pedidos nestes filtros" : `${share(c.invoicedCents, c.soldCents)} de ${moneyWhole(c.soldCents)} vendidos`}/>
        <Kpi label="A receber" value={fin && fin.titleCount ? moneyWhole(fin.openCents) : null} title={fin ? money(fin.openCents) : undefined}
          detail={!fin ? "Sem títulos para mostrar" : !fin.titleCount ? "Sem títulos nestes filtros" : `${plural(fin.titleCount, "título", "títulos")} · ${moneyWhole(fin.next7Cents)} em 7 dias`}/>
        <Kpi label="Vencido" value={fin && fin.titleCount ? moneyWhole(fin.overdueCents) : null} title={fin ? money(fin.overdueCents) : undefined} critical={!!fin && fin.overdueCents > 0}
          detail={!fin ? "Sem títulos para mostrar" : !fin.titleCount ? "Sem títulos nestes filtros" : fin.overdueCents ? `${plural(fin.overdueCount, "título", "títulos")} · ${share(fin.overdueCents, fin.openCents)} do saldo` : "Nenhum título vencido"}
          onClick={fin && fin.overdueCents ? () => toggle("aging", "overdue") : undefined} pressed={filters.aging === "overdue"}/>
      </div>

      <div className="dash-sections">
        <article className="dash-card" aria-labelledby="dash-commercial-title">
          <header><div><h2 id="dash-commercial-title">Carteira de pedidos</h2><p>Por mês de entrega · {filters.scope === "saldos" ? "SALDOS" : filters.scope === "all" ? "coleções + SALDOS" : "coleções"}</p></div>
            {c && c.rowCount > 0 && <button type="button" className="dash-link" onClick={() => setTable(t => t?.source === "commercial" ? null : { source: "commercial", page: 1 })} aria-expanded={table?.source === "commercial"}>{table?.source === "commercial" ? "Ocultar pedidos" : `Ver ${plural(c.rowCount, "linha", "linhas")}`}</button>}
          </header>
          {!c ? <p className="dash-empty">{o.notices.commercial}</p> : <>
            {c.ignored.length > 0 && <p className="dash-note">O filtro de {c.ignored.join(" e ")} vale só para títulos.</p>}
            <Legend series={COMMERCIAL_SERIES}/>
            <ColumnChart label="Faturado e a faturar por mês de entrega" emptyText="Sem pedidos nestes filtros."
              data={c.months.map(m => ({ key: m.month, label: monthShort(m.month), title: monthLong(m.month), values: { invoiced: m.invoicedCents, balance: m.balanceCents } }))}
              series={COMMERCIAL_SERIES} active={filters.from && filters.from === filters.to ? filters.from : undefined}
              onSelect={month => { if (period === "custom" && filters.from === month && filters.to === month) choosePeriod("all"); else setState(s => ({ period: "custom", filters: { ...s.filters, from: month, to: month } })); }}
              caption="Toque num mês para filtrar o painel."/>
            <div className="dash-rank-head"><h3>Maiores saldos a faturar</h3>
              <Segmented value={commercialRank} onChange={setCommercialRank} options={[["groups", "Clientes"], ["references", "Referências"], ["collections", "Coleções"]]}/></div>
            <BarList label="Ranking da carteira" emptyText="Sem saldo a faturar nestes filtros."
              items={c[commercialRank].map(r => ({ key: r.key, label: r.label, valueCents: r.valueCents, detail: `vendido ${money(r.secondaryCents)} · ${plural(r.count, "linha", "linhas")}` }))}
              active={commercialRank === "groups" ? filters.group : commercialRank === "references" ? filters.reference?.toUpperCase() : filters.collection}
              onSelect={key => { const item = c[commercialRank].find(r => r.key === key); if (commercialRank === "groups") toggle("group", key, item?.label); else if (commercialRank === "references") toggle("reference", item?.label ?? key); else toggle("collection", key); }}/>
          </>}
        </article>

        <article className="dash-card" aria-labelledby="dash-finance-title">
          <header><div><h2 id="dash-finance-title">Contas a receber</h2><p>Por vencimento · {filters.finScope === "all" ? "base inteira" : "notas acompanhadas"}</p></div>
            <Segmented value={filters.finScope ?? "selected"} onChange={value => patch({ finScope: value })} options={[["selected", "Acompanhadas"], ["all", "Base inteira"]]} label="Quais títulos"/>
          </header>
          {!fin ? <p className="dash-empty">{o.notices.finance}</p> : <>
            {fin.ignored.length > 0 && <p className="dash-note">O filtro de {fin.ignored.join(" e ")} vale só para a carteira.</p>}
            <Legend series={AGING_SERIES}/>
            <ColumnChart label="Saldo por faixa de vencimento" emptyText="Sem títulos em aberto nestes filtros."
              data={fin.aging.map(b => ({ key: b.key, label: AGING_SHORT[b.key], title: `${b.label} · ${plural(b.count, "título", "títulos")}`, values: b.key.startsWith("over") ? { overdue: b.cents, open: 0 } : { overdue: 0, open: b.cents } }))}
              series={AGING_SERIES} active={filters.aging} isActive={key => filters.aging === key || (filters.aging === "overdue" && key.startsWith("over"))} onSelect={key => toggle("aging", key as DashboardAging)}
              caption={<>Vencidos à esquerda, a vencer à direita. Hoje: {dateBr(o.positions.today)}.</>}/>
            <div className="dash-rank-head"><h3>Maiores saldos em aberto</h3>
              <Segmented value={financeRank} onChange={setFinanceRank} options={[["groups", "Clientes"], ["representatives", "Representantes"]]}/></div>
            <BarList label="Ranking do contas a receber" critical="vencido" emptyText="Sem títulos em aberto nestes filtros."
              items={fin[financeRank].map(r => ({ key: r.key, label: r.label, valueCents: r.valueCents, criticalCents: r.secondaryCents, detail: plural(r.count, "título", "títulos") }))}
              active={financeRank === "groups" ? filters.group : filters.representative}
              onSelect={key => { const item = fin[financeRank].find(r => r.key === key); if (financeRank === "groups") toggle("group", key, item?.label); else toggle("representative", key); }}/>
            {fin.titleCount > 0 && <button type="button" className="dash-link dash-link-block" onClick={() => setTable(t => t?.source === "finance" ? null : { source: "finance", page: 1 })} aria-expanded={table?.source === "finance"}>{table?.source === "finance" ? "Ocultar títulos" : `Ver ${plural(fin.titleCount, "título", "títulos")}`}</button>}
          </>}
        </article>
      </div>

      {table && <RecordsTable source={table.source} state={rows} onPage={page => setTable({ ...table, page })} onClose={() => setTable(null)}/>}
    </div>}
  </section>;
}

function Kpi({ label, value, detail, title, alert, critical, onClick, pressed }: { label: string; value: string | null; detail: string; title?: string; alert?: string; critical?: boolean; onClick?: () => void; pressed?: boolean }) {
  const body = <>
    <span className="dash-kpi-label">{critical && <AlertTriangle size={14} aria-hidden="true"/>}{label}</span>
    <strong title={title}>{value ?? "—"}</strong>
    <span className="dash-kpi-detail">{detail}</span>
    {alert && <span className="dash-kpi-alert"><AlertTriangle size={13} aria-hidden="true"/>{alert}</span>}
  </>;
  return onClick
    ? <button type="button" className={`dash-kpi${critical ? " is-critical" : ""}${pressed ? " is-active" : ""}`} onClick={onClick} aria-pressed={pressed}>{body}</button>
    : <div className={`dash-kpi${critical ? " is-critical" : ""}`}>{body}</div>;
}

function Segmented<T extends string>({ value, onChange, options, label = "Agrupar por" }: { value: T; onChange: (value: T) => void; options: [T, string][]; label?: string }) {
  return <div className="dash-seg-control" role="group" aria-label={label}>{options.map(([key, text]) => <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}</div>;
}

/** Campo com lista: só aplica quando o texto bate com uma opção, para não filtrar por grafia parcial. */
function OptionInput({ options, value, placeholder, onChange }: { options?: DashboardOption[]; value?: string; placeholder: string; onChange: (value: string | undefined, label: string) => void }) {
  const current = findLabel(options, value);
  const [draft, setDraft] = useState(current);
  const [shown, setShown] = useState(current);
  const id = useId();
  // Quando o filtro muda por fora (gráfico, chip, limpar), o campo acompanha.
  if (shown !== current) { setShown(current); setDraft(current); }
  function commit(text: string) {
    setDraft(text);
    if (!text.trim()) { onChange(undefined, ""); return; }
    const match = options?.find(o => o.label.toLowerCase() === text.trim().toLowerCase());
    if (match) onChange(match.value, match.label);
  }
  const pending = !!draft.trim() && draft !== current;
  return <>
    <input list={id} value={draft} placeholder={placeholder} onChange={e => commit(e.target.value)} aria-invalid={pending || undefined} autoComplete="off"/>
    <datalist id={id}>{options?.slice(0, 600).map(o => <option key={o.value} value={o.label}/>)}</datalist>
  </>;
}

function RecordsTable({ source, state, onPage, onClose }: { source: DashboardSource; state: ReturnType<typeof useDashboardSection<DashboardRowsPage<DashboardCommercialRow | DashboardFinanceRow>>>; onPage: (page: number) => void; onClose: () => void }) {
  const data = state.data?.source === source ? state.data : null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <section className={`dash-card dash-table${state.stale ? " is-stale" : ""}`} aria-labelledby="dash-table-title">
    <header><div><h2 id="dash-table-title">{source === "commercial" ? "Pedidos da carteira" : "Títulos a receber"}</h2>
      <p>{data ? `${plural(data.total, source === "commercial" ? "linha" : "título", source === "commercial" ? "linhas" : "títulos")} · ${money(data.totalCents)} ${source === "commercial" ? "a faturar" : "em aberto"} · mesmos filtros do painel` : "Consultando registros…"}</p></div>
      <button type="button" className="dash-icon" onClick={onClose} aria-label="Fechar registros"><X size={17} aria-hidden="true"/></button>
    </header>
    {state.status === "error" && <p className="dash-error" role="alert"><AlertTriangle size={16} aria-hidden="true"/>{state.error}</p>}
    {data && !data.rows.length && <p className="dash-empty">Nenhum registro nestes filtros.</p>}
    {data && data.rows.length > 0 && (source === "commercial" ? <div className="dash-scroll"><table>
      <thead><tr><th>Pedido</th><th>Cliente</th><th>Referência</th><th>Entrega</th><th className="num">Vendido</th><th className="num">Faturado</th><th className="num">Saldo</th><th className="num">A faturar</th></tr></thead>
      <tbody>{(data.rows as DashboardCommercialRow[]).map(r => <tr key={r.sourceRow}>
        <td data-label="Pedido">{r.orderCode}<small>Empresa {r.companyCode}</small></td><td data-label="Cliente">{r.economicGroup || "—"}</td>
        <td data-label="Referência">{r.reference}<small>{[r.article, r.color].filter(Boolean).join(" · ")}</small></td><td data-label="Entrega">{dateBr(r.deliveryDate)}</td>
        <td data-label="Vendido" className="num">{count(r.soldQuantity)} pç</td><td data-label="Faturado" className="num">{count(r.invoicedQuantity)} pç</td>
        <td data-label="Saldo" className="num">{count(r.balanceQuantity)} pç</td><td data-label="A faturar" className="num strong">{money(r.balanceCents)}</td>
      </tr>)}</tbody></table></div> : <div className="dash-scroll"><table>
      <thead><tr><th>Nota / parcela</th><th>Cliente</th><th>Representante</th><th>Vencimento</th><th className="num">Atraso</th><th className="num">Saldo</th></tr></thead>
      <tbody>{(data.rows as DashboardFinanceRow[]).map(r => <tr key={r.sourceRow} className={r.daysLate > 0 ? "is-late" : undefined}>
        <td data-label="Nota">{r.note} · {r.duplicata}<small>{r.companyAlias}</small></td><td data-label="Cliente">{r.economicGroup || r.clientName}<small>{r.economicGroup && r.clientName !== r.economicGroup ? r.clientName : ""}</small></td>
        <td data-label="Representante">{r.representative || "—"}</td><td data-label="Vencimento">{dateBr(r.effectiveDueOn)}</td>
        <td data-label="Atraso" className="num">{r.daysLate > 0 ? <span className="dash-late"><AlertTriangle size={12} aria-hidden="true"/>{plural(r.daysLate, "dia", "dias")}</span> : "em dia"}</td>
        <td data-label="Saldo" className="num strong">{money(r.balanceCents)}</td>
      </tr>)}</tbody></table></div>)}
    {data && pages > 1 && <nav className="dash-pages" aria-label="Páginas">
      <button type="button" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}><ChevronLeft size={16} aria-hidden="true"/>Anterior</button>
      <span>{data.page} de {pages}</span>
      <button type="button" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>Próxima<ChevronRight size={16} aria-hidden="true"/></button>
    </nav>}
  </section>;
}
