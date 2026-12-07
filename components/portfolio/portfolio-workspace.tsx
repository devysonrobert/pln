"use client";

import { memo, useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCheck, CircleHelp, FileClock, FileSpreadsheet, Layers3, LoaderCircle, PackageOpen, RefreshCw, Search, Shirt, SlidersHorizontal, TrendingUp, Upload, X } from "lucide-react";
import type { PortfolioDimension, PortfolioFilters, PortfolioMeasures, PortfolioMetric, PortfolioMonth, PortfolioOption, PortfolioRanking, PortfolioRow, PortfolioSnapshot } from "@/lib/portfolio-types";
import { ErrorNotice, Loading, Modal } from "@/components/catalog/ui";
import PortfolioImport from "./portfolio-import";
import { usePortfolioData, type PortfolioSectionState } from "./use-portfolio-data";
import { count, dateLabel, money, compactMoney, MONTHS, SHORT_MONTHS, PortfolioEmpty, PortfolioPagination } from "./portfolio-ui";

type Metric = PortfolioMetric;
const rankTabs: { key: PortfolioDimension; label: string }[] = [
  { key: "economicGroup", label: "Grupos econômicos" }, { key: "article", label: "Artigos" },
  { key: "color", label: "Cores" }, { key: "reference", label: "Referências" },
];
const initialFilters: PortfolioFilters = { snapshotId: "", year: 2026, month: null, scope: "regular", company: "", economicGroup: "", article: "", color: "", reference: "", q: "", page: 1, pageSize: 25 };
const emptyFacets = { years: [] as number[], companies: [] as PortfolioOption[], economicGroups: [] as PortfolioOption[], articles: [] as PortfolioOption[], colors: [] as PortfolioOption[], references: [] as PortfolioOption[] };

export default function PortfolioWorkspace({ onToast, onBusyChange, onDirtyChange }: { onToast: (message: string) => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [filters, setFilters] = useState<PortfolioFilters>(initialFilters);
  const [search, setSearch] = useState("");
  const [referenceSearch, setReferenceSearch] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [metric, setMetric] = useState<Metric>("value");
  const [ranking, setRanking] = useState<PortfolioDimension>("economicGroup");
  const [rankPage, setRankPage] = useState(1);
  const [importOpen, setImportOpen] = useState(false);
  const [detail, setDetail] = useState<PortfolioRow | null>(null);
  const draftPending = search.trim() !== filters.q || referenceSearch.trim().toUpperCase() !== filters.reference;
  const { meta, summary, rows, ranking: rankResult, facets: facetResult, busy, refresh, retry } = usePortfolioData(filters, ranking, metric, rankPage, draftPending);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const q = search.trim(), reference = referenceSearch.trim().toUpperCase();
      setFilters(previous => previous.q === q && previous.reference === reference ? previous : { ...previous, q, reference, page: 1 });
      setRankPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search, referenceSearch]);
  useEffect(() => () => { onBusyChange?.(false); onDirtyChange?.(false); }, [onBusyChange, onDirtyChange]);

  const change = useCallback((patch: Partial<PortfolioFilters>) => {
    if (patch.reference !== undefined) setReferenceSearch(patch.reference);
    setFilters(previous => ({ ...previous, ...patch, page: 1 })); setRankPage(1);
  }, []);
  const changeMonth = useCallback((month: number | null) => change({ month }), [change]);
  const changePage = useCallback((page: number) => setFilters(previous => ({ ...previous, page })), []);
  const selectRanking = useCallback((value: string) => change({ [ranking]: value }), [change, ranking]);
  function changeScope(patch: Partial<PortfolioFilters>) { change({ economicGroup: "", article: "", color: "", reference: "", ...patch }); }
  function clear() { setSearch(""); change({ month: null, company: "", economicGroup: "", article: "", color: "", reference: "", q: "" }); }
  const changeMetric = useCallback((next: Metric) => { setMetric(next); setRankPage(1); }, []);
  function imported(snapshot: PortfolioSnapshot, existed: boolean) {
    setImportOpen(false); onBusyChange?.(false); onDirtyChange?.(false); setSearch(""); setReferenceSearch("");
    setFilters({ ...initialFilters, snapshotId: snapshot.id }); setRankPage(1); refresh();
    onToast(existed ? "Este CSV já estava importado. A posição foi aberta sem duplicar os dados." : "Carteira atualizada. Vendidos, faturados e saldo a faturar estão disponíveis.");
  }
  const snapshot = meta.data?.snapshot;
  const snapshots = meta.data?.snapshots || [];
  const facets = facetResult.current ? facetResult.data?.facets || emptyFacets : emptyFacets;
  const hasFilters = !!(search || referenceSearch || filters.month || filters.company || filters.economicGroup || filters.article || filters.color);
  const scopeLabel = filters.scope === "saldos" ? "SALDOS · vendas de sobras" : "Coleções · sem SALDOS";
  const allYears = Array.from(new Set([2026, filters.year, ...facets.years])).sort((a, b) => b - a);
  const selectedChips: { key: "economicGroup" | "article" | "color" | "reference"; title: string }[] = [
    { key: "economicGroup", title: filters.economicGroup },
    { key: "article", title: facets.articles.find(item => item.value === filters.article)?.label || filters.article },
    { key: "color", title: facets.colors.find(item => item.value === filters.color)?.label || filters.color },
    { key: "reference", title: filters.reference },
  ].filter(item => item.title) as typeof selectedChips;
  const rankingData = rankResult.data?.ranking;
  const summaryForRanking = summary.current && rankResult.current ? summary.data?.totals || null : null;
  const anyError = !!(meta.error || summary.error || rows.error || rankResult.error || facetResult.error);

  return <div className="portfolio-workspace">
    <div className="portfolio-toolbar">
      <div className="portfolio-position"><span className="portfolio-position-icon"><FileSpreadsheet size={21} strokeWidth={1.5}/></span><div><strong>{snapshot ? `Posição de ${dateLabel(snapshot.asOfDate)}` : "Sua carteira, em uma visão completa"}</strong><small>{snapshot ? `${snapshot.fileName} · ${count(snapshot.totalRows)} linhas no arquivo` : "Atualização por CSV · indicadores pela data de entrega"}</small></div></div>
      <div className="portfolio-toolbar-actions">
        {!!snapshots.length && <label className="portfolio-snapshot-select"><FileClock size={16}/><span className="sr-only">Selecionar posição da carteira</span><select value={filters.snapshotId} onChange={event => changeScope({ snapshotId: event.target.value })}><option value="">Posição mais recente</option>{snapshots.map(item => <option key={item.id} value={item.id}>{dateLabel(item.asOfDate)} · {item.fileName}</option>)}</select></label>}
        <button className="button secondary" type="button" disabled={busy} aria-label="Atualizar indicadores da carteira" onClick={refresh}><RefreshCw size={16} className={busy ? "spin" : ""}/><span>Atualizar</span></button>
        <button type="button" className="button primary" onClick={() => setImportOpen(true)}><Upload size={16}/>Importar CSV</button>
      </div>
    </div>
    {meta.error && <div className="portfolio-panel portfolio-inline-error"><ErrorNotice>{meta.error}</ErrorNotice><button type="button" className="button secondary" onClick={() => retry("meta")}>Tentar carregar a posição</button></div>}
    {!meta.data && !meta.error ? <Loading label="Abrindo a posição da carteira…"/> : meta.current && !snapshot ? <>
      <PortfolioEmpty title="Acompanhe do vendido ao saldo a faturar." onImport={() => setImportOpen(true)}>Envie o CSV do seu ERP. A carteira reúne os pedidos por mês de entrega, com busca por cliente, grupo econômico, artigo, cor e referência.</PortfolioEmpty>
      <div className="portfolio-empty-guide"><div><span>01 · ATUALIZE QUANDO PRECISAR</span><h3>Um CSV, uma nova posição</h3><p>Confira os totais antes de confirmar. O histórico fica disponível para consulta.</p></div><div><span>02 · ENCONTRE A INFORMAÇÃO</span><h3>Busque e refine a carteira</h3><p>Digite um nome, código ou outra informação. Os indicadores acompanham a seleção.</p></div><div><span>03 · MANTENHA O MIX CLARO</span><h3>SALDOS em uma visão própria</h3><p>As vendas de sobras ficam separadas das demais coleções por padrão.</p></div></div>
    </> : snapshot ? <>
      <div className="portfolio-scope-row"><div className="portfolio-scopes" role="group" aria-label="Abrangência das coleções"><button type="button" className={filters.scope === "regular" ? "active" : ""} aria-pressed={filters.scope === "regular"} onClick={() => changeScope({ scope: "regular" })}><Layers3 size={15}/>Coleções</button><button type="button" className={filters.scope === "saldos" ? "active" : ""} aria-pressed={filters.scope === "saldos"} onClick={() => changeScope({ scope: "saldos" })}>SALDOS<span>Sobras</span></button></div><p className={`portfolio-scope-note ${filters.scope === "saldos" ? "saldos" : ""}`}><CircleHelp size={14}/>{filters.scope === "saldos" ? "Somente a coleção SALDOS. Indicadores exclusivos das vendas de sobras." : "A coleção SALDOS fica fora dos indicadores desta visão."}</p></div>
      <section className="portfolio-panel portfolio-filter-panel" aria-label="Buscar e filtrar carteira">
        <div className="portfolio-search-row"><label className="portfolio-search"><Search size={19}/><span className="sr-only">Buscar em todas as informações da carteira</span><input type="search" maxLength={250} value={search} onChange={event => setSearch(event.target.value)} placeholder="Busque cliente, pedido, referência, artigo, cor ou outra informação…" autoComplete="off"/>{search && <button type="button" aria-label="Limpar busca da carteira" onClick={() => setSearch("")}><X size={15}/></button>}</label><button type="button" className={`button secondary portfolio-filter-toggle ${advanced ? "is-active" : ""}`} aria-expanded={advanced} aria-controls="portfolio-advanced-filters" onClick={() => setAdvanced(value => !value)}><SlidersHorizontal size={17}/><span>Mais filtros</span></button></div>
        <div className="portfolio-filter-grid"><label>Ano de entrega<select value={filters.year} onChange={event => changeScope({ year: Number(event.target.value) })}>{allYears.map(year => <option key={year} value={year}>{year}</option>)}</select></label><label>Mês de entrega<select value={filters.month ?? ""} onChange={event => change({ month: event.target.value ? Number(event.target.value) : null })}><option value="">Ano completo</option>{MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select></label><FilterSelect label="Empresa" all="Todas as empresas" value={filters.company} options={facets.companies} onChange={company => change({ company })}/><FilterSelect label="Grupo econômico" all="Todos os grupos" value={filters.economicGroup} options={facets.economicGroups} onChange={economicGroup => change({ economicGroup })}/></div>
        {advanced && <div className="portfolio-filter-grid portfolio-filter-grid-advanced" id="portfolio-advanced-filters"><FilterSelect label="Artigo" all="Todos os artigos" value={filters.article} options={facets.articles} onChange={article => change({ article })}/><FilterSelect label="Cor" all="Todas as cores" value={filters.color} options={facets.colors} onChange={color => change({ color })}/><label>Referência<input list="portfolio-references" value={referenceSearch} placeholder="Todas as referências" maxLength={80} onChange={event => setReferenceSearch(event.target.value.toUpperCase())}/><datalist id="portfolio-references">{facets.references.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</datalist></label></div>}
        {selectedChips.length > 0 && !advanced && <div className="portfolio-filter-chips">{selectedChips.map(chip => <span className="portfolio-filter-chip" key={chip.key}><span>{chip.title}</span><button type="button" aria-label={`Remover filtro ${chip.title}`} onClick={() => change({ [chip.key]: "" })}><X size={12}/></button></span>)}</div>}
        {facetResult.error && <div className="portfolio-filter-retry" role="status"><span>Opções dos filtros: {facetResult.error}</span><button type="button" className="text-button" disabled={facetResult.loading} onClick={() => retry("facets")}>Tentar novamente</button></div>}
        <div className="portfolio-filter-foot"><span className="portfolio-filter-status" role="status" aria-live="polite">{draftPending ? "Preparando a busca…" : busy ? <><LoaderCircle size={13} className="spin"/>Atualizando as seções da carteira…</> : anyError ? "Uma seção precisa ser carregada novamente. Os demais resultados continuam disponíveis." : <>{summary.current && summary.data ? `${count(summary.data.totals.rowCount)} linhas · ` : ""}{scopeLabel} · {filters.month ? MONTHS[filters.month - 1] : "Ano completo"} de {filters.year}</>}</span>{hasFilters ? <button type="button" className="text-button" onClick={clear}>Limpar filtros<X size={13}/></button> : <span>A busca respeita o ano, a visão e os filtros selecionados.</span>}</div>
      </section>

      <section className="portfolio-summary-section" aria-label="Indicadores da carteira" aria-busy={summary.loading}>
        <SectionNotice state={summary} label="indicadores" onRetry={() => retry("summary")}/>
        {summary.data ? <><div className={!summary.current ? "portfolio-updating" : ""}><Kpis totals={summary.data.totals}/></div><div className="portfolio-summary-strip"><span><b>{count(summary.data.totals.orderCount)}</b> pedidos</span><span><b>{count(summary.data.totals.referenceCount)}</b> referências</span><span><b>{count(summary.data.totals.rowCount)}</b> linhas na seleção</span>{summary.data.totals.canceledQuantity > 0 && <span className="portfolio-canceled">Cancelados: {count(summary.data.totals.canceledQuantity)} peças · {money(summary.data.totals.canceledValueCents)}</span>}</div><MonthlyPanel months={summary.data.months} metric={metric} onMetric={changeMetric} selected={summary.data.filters.month} year={summary.data.filters.year} busy={!summary.current} onMonth={changeMonth}/></> : null}
      </section>

      <section className="portfolio-panel" aria-label="Composição da carteira" aria-busy={rankResult.loading}>
        <div className="portfolio-panel-heading"><div><h2>Composição da carteira</h2><p>Compare vendidos, faturados e saldo. Clique para detalhar a seleção.</p></div><MetricToggle metric={metric} onChange={changeMetric}/></div>
        <div className="portfolio-rank-tabs" role="group" aria-label="Agrupar indicadores da carteira">{rankTabs.map(tab => <button type="button" key={tab.key} className={ranking === tab.key ? "active" : ""} aria-pressed={ranking === tab.key} onClick={() => { setRanking(tab.key); setRankPage(1); }}>{tab.label}</button>)}</div>
        <SectionNotice state={rankResult} label="composição da carteira" onRetry={() => retry("ranking")} context={rankingData ? `${rankTabs.find(tab => tab.key === rankingData.dimension)?.label} · ${rankingData.metric === "value" ? "Valores" : "Peças"}` : undefined}/>
        {rankingData ? <><RankingTable items={rankingData.items} metric={rankingData.metric} total={summaryForRanking} busy={!rankResult.current} offset={(rankingData.page - 1) * rankingData.pageSize} onSelect={selectRanking}/><PortfolioPagination total={rankingData.total} page={rankingData.page} pageSize={rankingData.pageSize} busy={!rankResult.current || rankResult.loading} unit="agrupamentos" contextLabel="composição da carteira" onPage={setRankPage}/></> : null}
      </section>

      <section className="portfolio-panel" aria-label="Pedidos e referências" aria-busy={rows.loading}>
        <div className="portfolio-panel-heading"><div><h2>Pedidos e referências</h2><p>Confira cada linha, sua foto no acervo e as informações da origem.</p></div><span className="portfolio-scope-note">{rows.current && rows.data ? `${count(rows.data.rows.total)} linhas` : ""}</span></div>
        <SectionNotice state={rows} label="pedidos e referências" onRetry={() => retry("rows")}/>
        {rows.data?.warnings?.length ? <div className="portfolio-section-warning" role="status">{rows.data.warnings.join(" ")}</div> : null}
        {rows.data ? rows.data.rows.items.length ? <><PortfolioRows items={rows.data.rows.items} busy={!rows.current} onDetail={setDetail}/><PortfolioPagination {...rows.data.rows} busy={!rows.current || rows.loading} onPage={changePage}/></> : <div className="sales-empty"><Search size={28} strokeWidth={1.3}/><h3>Nenhuma linha nesta seleção</h3><p>Experimente outro termo ou ajuste o ano, o mês e os filtros.</p><button type="button" className="button secondary" onClick={clear}>Limpar filtros</button></div> : null}
      </section>
    </> : null}
    {importOpen && <PortfolioImport onClose={() => { setImportOpen(false); onBusyChange?.(false); onDirtyChange?.(false); }} onImported={imported} onBusyChange={onBusyChange} onDirtyChange={onDirtyChange}/>}
    {detail && <RowDetail row={detail} fileName={rows.data?.snapshot?.fileName || ""} onClose={() => setDetail(null)}/>}
  </div>;
}

function selectionLabel(filters: PortfolioFilters) {
  return [filters.scope === "saldos" ? "SALDOS" : "Coleções sem SALDOS", `${filters.month ? MONTHS[filters.month - 1] : "Ano completo"} de ${filters.year}`, filters.q ? `Busca: “${filters.q}”` : "", filters.company ? `Empresa: ${filters.company}` : "", filters.economicGroup ? `Grupo: ${filters.economicGroup}` : "", filters.article ? `Artigo: ${filters.article}` : "", filters.color ? `Cor: ${filters.color}` : "", filters.reference ? `Referência: ${filters.reference}` : ""].filter(Boolean).join(" · ");
}

function SectionNotice({ state, label, onRetry, context }: { state: PortfolioSectionState<{ filters: PortfolioFilters; snapshot: PortfolioSnapshot | null }> & { current: boolean }; label: string; onRetry: () => void; context?: string }) {
  const previous = !!state.data && (!state.current || !!state.error);
  return <>
    {state.error && <div className="portfolio-section-error" role="status"><div><strong>Não foi possível atualizar {label}.</strong><span>{state.error}</span></div><button type="button" className="button secondary" disabled={state.loading} onClick={onRetry}>Tentar novamente</button></div>}
    {previous && state.data && <div className="portfolio-previous-result" role="status"><strong>Última consulta concluída{state.loading ? " · atualizando esta seção…" : ""}</strong><span>{state.data.snapshot ? `Posição de ${dateLabel(state.data.snapshot.asOfDate)} · ` : ""}{selectionLabel(state.data.filters)}{context ? ` · ${context}` : ""}</span></div>}
    {!state.data && !state.error && <div className="portfolio-section-loading" role="status"><LoaderCircle size={18} className="spin"/><span>Carregando {label}…</span></div>}
    {state.data && state.current && state.loading && <div className="portfolio-section-refresh" role="status"><LoaderCircle size={13} className="spin"/>Atualizando {label}…</div>}
  </>;
}

const PortfolioRows = memo(function PortfolioRows({ items, busy, onDetail }: { items: PortfolioRow[]; busy: boolean; onDetail: (row: PortfolioRow) => void }) {
  return <div className={`portfolio-table-scroll ${busy ? "portfolio-updating" : ""}`}><table className="portfolio-table portfolio-rows-table"><thead><tr><th>Referência / cor</th><th>Pedido / grupo econômico</th><th>Entrega</th><th className="numeric">Vendidos</th><th className="numeric">Faturados</th><th className="numeric">Saldo a faturar</th><th><span className="sr-only">Detalhes da linha</span></th></tr></thead><tbody>{items.map(row => <tr key={row.sourceRow}><td><div className="portfolio-row-product"><span className="portfolio-row-photo">{row.coverUrl ? <img src={row.coverUrl} alt={`Referência ${row.reference}`} loading="lazy"/> : <Shirt size={23} strokeWidth={1.2}/>}</span><div><button type="button" className="portfolio-table-link" disabled={busy} onClick={() => onDetail(row)}><strong>{row.reference}</strong></button><small>{row.color || row.colorCode} · {row.article}</small></div></div></td><td><div className="portfolio-row-order"><strong>{row.orderCode}</strong><small>{row.economicGroup || row.clientName}</small><small>{row.companyCode} · {row.status}</small></div></td><td>{dateLabel(row.deliveryDate)}</td><td className="numeric"><strong>{count(row.soldQuantity)} pç</strong><small>{money(row.soldValueCents)}</small></td><td className="numeric"><strong>{count(row.invoicedQuantity)} pç</strong><small>{money(row.invoicedValueCents)}</small></td><td className="numeric"><strong>{count(row.balanceQuantity)} pç</strong><small>{money(row.balanceValueCents)}</small></td><td><button type="button" className="icon-button" disabled={busy} aria-label={`Ver linha ${row.sourceRow}, pedido ${row.orderCode}, referência ${row.reference}`} onClick={() => onDetail(row)}><ArrowRight size={16}/></button></td></tr>)}</tbody></table></div>;
});

function FilterSelect({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: PortfolioOption[]; onChange: (value: string) => void }) {
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value)}><option value="">{all}</option>{value && !options.some(item => item.value === value) && <option value={value}>{value}</option>}{options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>;
}
const Kpis = memo(function Kpis({ totals }: { totals: PortfolioMeasures }) {
  return <div className="portfolio-kpis"><article className="portfolio-kpi"><div className="portfolio-kpi-label">Vendidos<TrendingUp size={18}/></div><strong>{money(totals.soldValueCents)}</strong><span><b>{count(totals.soldQuantity)}</b> peças vendidas</span><small>Valor vendido: quantidade × preço unitário, quando ausente no CSV.</small></article><article className="portfolio-kpi portfolio-kpi-invoiced"><div className="portfolio-kpi-label">Faturados<CheckCheck size={18}/></div><strong>{money(totals.invoicedValueCents)}</strong><span><b>{count(totals.invoicedQuantity)}</b> peças faturadas</span><small>Distribuídos pelo mês de entrega do pedido.</small></article><article className="portfolio-kpi portfolio-kpi-balance"><div className="portfolio-kpi-label">Saldo a faturar<PackageOpen size={18}/></div><strong>{money(totals.balanceValueCents)}</strong><span><b>{count(totals.balanceQuantity)}</b> peças em saldo</span><small>Saldo informado na posição selecionada.</small></article></div>;
});
function MetricToggle({ metric, onChange }: { metric: Metric; onChange: (metric: Metric) => void }) {
  return <div className="portfolio-unit-toggle" role="group" aria-label="Unidade dos gráficos e rankings"><button type="button" aria-pressed={metric === "value"} className={metric === "value" ? "active" : ""} onClick={() => onChange("value")}>Valores · R$</button><button type="button" aria-pressed={metric === "quantity"} className={metric === "quantity" ? "active" : ""} onClick={() => onChange("quantity")}>Peças</button></div>;
}
function values(row: PortfolioMeasures, metric: Metric) { return metric === "value" ? [row.soldValueCents, row.invoicedValueCents, row.balanceValueCents] : [row.soldQuantity, row.invoicedQuantity, row.balanceQuantity]; }
const MonthlyPanel = memo(function MonthlyPanel({ months, metric, onMetric, selected, year, busy, onMonth }: { months: PortfolioMonth[]; metric: Metric; onMetric: (metric: Metric) => void; selected: number | null; year: number; busy: boolean; onMonth: (month: number | null) => void }) {
  const maximum = Math.max(0, ...months.flatMap(month => values(month, metric)));
  const chartMaximum = Math.max(1, maximum);
  const format = metric === "value" ? money : (value: number) => `${count(value)} pç`;
  return <section className="portfolio-panel" aria-busy={busy}><div className="portfolio-panel-heading"><div><h2>Entregas de {year}</h2><p>Visão anual pela data de ENTREGA. Clique em um mês para filtrar os detalhes.</p></div><MetricToggle metric={metric} onChange={onMetric}/></div><div className="portfolio-chart-legend"><span><i/>Vendidos</span><span><i/>Faturados</span><span><i/>Saldo a faturar</span></div><div className={`portfolio-chart ${busy ? "portfolio-updating" : ""}`} aria-label={`Comparação mensal em ${metric === "value" ? "reais" : "peças"}`}>{months.map(month => { const numbers = values(month, metric); const label = `${MONTHS[month.month - 1]}: vendidos ${format(numbers[0])}, faturados ${format(numbers[1])}, saldo ${format(numbers[2])}`; return <button type="button" className={`portfolio-month ${selected === month.month ? "active" : ""}`} key={month.month} disabled={busy} aria-pressed={selected === month.month} aria-label={label} title={`${label}. Clique para ${selected === month.month ? "limpar" : "filtrar"} o mês.`} onClick={() => onMonth(selected === month.month ? null : month.month)}><div className="portfolio-month-bars" aria-hidden="true">{numbers.map((value, index) => <i key={index} style={{ height: `${value > 0 ? Math.max(1, value / chartMaximum * 100) : 0}%` }}/>)}</div><span>{SHORT_MONTHS[month.month - 1]}</span></button>; })}</div><p className="portfolio-chart-scale">Escala comum até {metric === "value" ? compactMoney(maximum) : `${count(maximum)} peças`} · os demais filtros se aplicam ao ano completo</p><details className="portfolio-month-details"><summary>Conferir os valores de cada mês</summary><div className="portfolio-table-scroll"><table className="portfolio-table portfolio-monthly-table"><thead><tr><th>Mês de entrega</th><th className="numeric">Vendidos</th><th className="numeric">Faturados</th><th className="numeric">Saldo a faturar</th></tr></thead><tbody>{months.map(month => <tr className={selected === month.month ? "active" : ""} key={month.month}><td><button className="portfolio-table-link" type="button" disabled={busy} onClick={() => onMonth(selected === month.month ? null : month.month)}>{MONTHS[month.month - 1]}</button></td><td className="numeric"><strong>{money(month.soldValueCents)}</strong><small>{count(month.soldQuantity)} peças</small></td><td className="numeric"><strong>{money(month.invoicedValueCents)}</strong><small>{count(month.invoicedQuantity)} peças</small></td><td className="numeric"><strong>{money(month.balanceValueCents)}</strong><small>{count(month.balanceQuantity)} peças</small></td></tr>)}</tbody></table></div></details></section>;
});
const RankingTable = memo(function RankingTable({ items, metric, total, busy, offset, onSelect }: { items: PortfolioRanking[]; metric: Metric; total: PortfolioMeasures | null; busy: boolean; offset: number; onSelect: (key: string) => void }) {
  const format = metric === "value" ? money : count;
  const denominator = total ? metric === "value" ? total.balanceValueCents : total.balanceQuantity : null;
  if (!items.length) return <div className="sales-empty"><h3>Nenhum resultado com estes filtros</h3><p>Amplie a busca ou selecione outro período.</p></div>;
  return <><div className={`portfolio-table-scroll ${busy ? "portfolio-updating" : ""}`}><table className="portfolio-table portfolio-ranking-table"><thead><tr><th>Descrição</th><th className="numeric">Vendidos{metric === "quantity" ? " · pç" : " · R$"}</th><th className="numeric">Faturados{metric === "quantity" ? " · pç" : " · R$"}</th><th className="numeric">Saldo a faturar{metric === "quantity" ? " · pç" : " · R$"}</th><th className="numeric">% do saldo</th></tr></thead><tbody>{items.map((item, index) => { const numbers = values(item, metric); const percent = denominator === null ? null : denominator > 0 ? numbers[2] / denominator * 100 : 0; return <tr key={item.key}><td><div className="portfolio-rank-name"><span>{String(offset + index + 1).padStart(2, "0")}</span><div><button type="button" className="portfolio-table-link" disabled={busy} onClick={() => onSelect(item.key)}>{item.label || "Não informado"}<ArrowRight size={13}/></button><small>{item.code && item.code !== item.label ? `${item.code} · ` : ""}{count(item.orderCount)} pedidos · {count(item.referenceCount)} referências</small></div></div></td>{numbers.map((value, at) => <td className="numeric" key={at}><strong>{format(value)}</strong></td>)}<td className="numeric"><div className="portfolio-share"><span>{percent === null ? "—" : `${percent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</span>{percent !== null ? <i><i style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}/></i> : null}</div></td></tr>; })}</tbody></table></div><div className="portfolio-ranking-foot"><span>Ordenado pelo {metric === "value" ? "valor" : "volume"} em saldo.</span><span>{total ? "Participação no saldo da seleção exibida." : "O percentual será exibido quando os indicadores desta seleção estiverem disponíveis."}</span></div></>;
});
function RowDetail({ row, fileName, onClose }: { row: PortfolioRow; fileName: string; onClose: () => void }) {
  return <Modal title={`Pedido ${row.orderCode} · ${row.reference}`} eyebrow="DETALHES DA CARTEIRA" wide onClose={onClose}><div className="portfolio-row-detail"><div className="portfolio-row-detail-header"><span className="portfolio-row-photo">{row.coverUrl ? <img src={row.coverUrl} alt={`Referência ${row.reference}`}/> : <Shirt size={38} strokeWidth={1.2}/>}</span><div><h3>{row.economicGroup || row.clientName}</h3><p>{row.article} · {row.color || row.colorCode}<br/>{row.clientName}<br/>Entrega: {dateLabel(row.deliveryDate)} · {row.collection}</p></div></div><dl className="portfolio-detail-grid"><div><dt>VENDIDOS</dt><dd>{count(row.soldQuantity)} peças · {money(row.soldValueCents)}</dd></div><div><dt>FATURADOS</dt><dd>{count(row.invoicedQuantity)} peças · {money(row.invoicedValueCents)}</dd></div><div><dt>SALDO A FATURAR</dt><dd>{count(row.balanceQuantity)} peças · {money(row.balanceValueCents)}</dd></div><div><dt>PREÇO UNITÁRIO</dt><dd>{money(row.unitPriceCents)}</dd></div>{Object.entries(row.raw).map(([key, value]) => <div key={key}><dt>{key.replace(/_/g, " ")}</dt><dd>{value || "—"}</dd></div>)}</dl><p className="portfolio-origin-note">Origem: {fileName} · linha {count(row.sourceRow)}. A foto é recuperada pelo código da referência no acervo.</p></div></Modal>;
}
