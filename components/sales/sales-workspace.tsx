"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, CalendarClock, ChevronRight, FileText, LayoutDashboard, LoaderCircle, PackageCheck, Plus, RefreshCw, Search, TrendingUp, Upload, UsersRound } from "lucide-react";
import type { Catalog, CatalogDetail } from "@/lib/catalog-types";
import type { SalesCustomer, SalesDashboard, SalesDocumentSummary, SalesKind, SalesPage } from "@/lib/sales-types";
import { ORDER_STATUS_LABELS, PROPOSAL_STATUS_LABELS } from "@/lib/sales-types";
import { api, errorText } from "@/lib/catalog-client";
import { ErrorNotice, Loading } from "@/components/catalog/ui";
import CustomersPanel, { CustomerEditor } from "./sales-customers";
import ProposalCreate from "./sales-proposal-create";
import SalesDocumentView from "./sales-document";
import { confirmDiscard, count, countOf, DocumentTable, money, SalesEmpty, SalesPagination, shortDate, StatusBadge } from "./sales-ui";

type View = "overview" | "customers" | "proposals" | "orders" | "agenda";
const sections = [{ id: "overview", label: "Visão geral", icon: LayoutDashboard }, { id: "customers", label: "Clientes", icon: UsersRound }, { id: "proposals", label: "Propostas", icon: FileText }, { id: "orders", label: "Pedidos", icon: PackageCheck }] as const;
type ListFilter = { status?: string; due?: boolean };

export default function SalesWorkspace({ catalogs, initialCatalogId, onInitialCatalogConsumed, onBrowseCatalogs, onCatalogCreated, onToast, onDirtyChange }: { catalogs: Catalog[]; initialCatalogId?: string | null; onInitialCatalogConsumed: () => void; onBrowseCatalogs: () => void; onCatalogCreated: (catalog: CatalogDetail) => void; onToast: (message: string) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [view, setView] = useState<View>("overview");
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ListFilter>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [proposal, setProposal] = useState<{ kind?: SalesKind; catalogId?: string | null; customer?: SalesCustomer | null; importFirst?: boolean } | null>(null);
  const [newCustomer, setNewCustomer] = useState(false);
  const dirty = useRef(false);
  const consumedCatalog = useRef<string | null>(null);
  const handleDirty = useCallback((value: boolean) => { dirty.current = value; onDirtyChange?.(value); }, [onDirtyChange]);
  const changed = useCallback(() => setRefreshKey(old => old + 1), []);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!initialCatalogId) { consumedCatalog.current = null; return; }
    if (consumedCatalog.current === initialCatalogId) return;
    consumedCatalog.current = initialCatalogId; setView("proposals"); setDocumentId(null); setProposal({ catalogId: initialCatalogId }); onInitialCatalogConsumed();
  }, [initialCatalogId, onInitialCatalogConsumed]);
  function navigate(next: View, nextFilter: ListFilter = {}) { if (!confirmDiscard(dirty.current)) return; handleDirty(false); setDocumentId(null); setFilter(nextFilter); setView(next); }
  function openDocument(id: string, kind?: SalesKind) { if (!confirmDiscard(dirty.current)) return; handleDirty(false); setDocumentId(id); if (kind) setView(kind === "proposal" ? "proposals" : "orders"); }
  function startProposal(customer?: SalesCustomer, importFirst = false) { if (!confirmDiscard(dirty.current)) return; handleDirty(false); setDocumentId(null); setView("proposals"); setProposal({ customer, importFirst }); }
  function startOrder(importFirst = false) { if (!confirmDiscard(dirty.current)) return; handleDirty(false); setDocumentId(null); setView("orders"); setProposal({ kind: "order", importFirst }); }
  return <div className="sales-workspace">
    <div className="sales-workspace-toolbar"><nav className="sales-tabs" aria-label="Área comercial">{sections.map(section => <button key={section.id} className={view === section.id || (view === "agenda" && section.id === "overview") ? "active" : ""} aria-current={view === section.id || (view === "agenda" && section.id === "overview") ? "page" : undefined} onClick={() => navigate(section.id)}><section.icon size={16}/>{section.label}</button>)}</nav>{(view === "overview" || view === "agenda" || !!documentId) && <div className="sales-toolbar-actions"><button className="button secondary" onClick={() => { if (confirmDiscard(dirty.current)) { handleDirty(false); setDocumentId(null); setView("customers"); setNewCustomer(true); } }}><UsersRound size={16}/>Novo cliente</button><button className="button primary" onClick={() => view === "orders" ? startOrder() : startProposal()}><Plus size={17}/>{view === "orders" ? "Novo pedido" : "Nova proposta"}</button></div>}</div>
    {documentId ? <SalesDocumentView key={documentId} id={documentId} onBack={kind => { handleDirty(false); setDocumentId(null); if (kind) setView(kind === "proposal" ? "proposals" : "orders"); }} onOpen={(id, kind) => openDocument(id, kind)} onChanged={changed} onCatalogCreated={onCatalogCreated} onToast={onToast} onDirtyChange={handleDirty}/> : view === "overview" ? <SalesOverview refreshKey={refreshKey} catalogs={catalogs} onNavigate={navigate} onOpen={openDocument} onCreate={() => startProposal()} onCustomer={() => setNewCustomer(true)} onBrowseCatalogs={onBrowseCatalogs}/> : view === "customers" ? <CustomersPanel refreshKey={refreshKey} onCreate={() => setNewCustomer(true)} onProposal={startProposal} onChanged={changed} onDirtyChange={handleDirty} onToast={onToast}/> : <SalesDocuments key={view} kind={view === "agenda" ? "all" : view === "proposals" ? "proposal" : "order"} refreshKey={refreshKey} initialFilter={filter} onOpen={id => openDocument(id, view === "agenda" ? undefined : view === "proposals" ? "proposal" : "order")} onCreate={() => view === "orders" ? startOrder() : startProposal()} onImport={() => view === "orders" ? startOrder(true) : startProposal(undefined, true)}/>}
    {newCustomer && <CustomerEditor initial={null} onClose={() => { setNewCustomer(false); handleDirty(false); }} onDirtyChange={handleDirty} onSaved={customer => { setNewCustomer(false); handleDirty(false); changed(); onToast("Cliente cadastrado.");  }}/>}
    {proposal && <ProposalCreate kind={proposal.kind} catalogs={catalogs} initialCatalogId={proposal.catalogId} initialCustomer={proposal.customer} initialImport={proposal.importFirst} onDirtyChange={handleDirty} onClose={() => { setProposal(null); handleDirty(false); }} onCreated={document => { setProposal(null); handleDirty(false); setDocumentId(document.id); setView(document.kind === "order" ? "orders" : "proposals"); changed(); onToast(document.kind === "order" ? "Pedido confirmado. Acompanhe as etapas e a previsão de entrega." : "Proposta salva. Agora você pode gerar o catálogo deste atendimento."); }}/>}
  </div>;
}

function SalesOverview({ refreshKey, catalogs, onNavigate, onOpen, onCreate, onCustomer, onBrowseCatalogs }: { refreshKey: number; catalogs: Catalog[]; onNavigate: (view: View, filter?: ListFilter) => void; onOpen: (id: string, kind?: SalesKind) => void; onCreate: () => void; onCustomer: () => void; onBrowseCatalogs: () => void }) {
  const [data, setData] = useState<SalesDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async () => { const seq = ++generation.current; setLoading(true); try { const result = await api<SalesDashboard>("/api/sales/dashboard"); if (seq === generation.current) { setData(result); setError(""); } } catch (e) { if (seq === generation.current) setError(errorText(e)); } finally { if (seq === generation.current) setLoading(false); } }, []);
  useEffect(() => { void load(); return () => { generation.current++; }; }, [load, refreshKey]);
  if (loading && !data) return <Loading label="Preparando a visão comercial…"/>;
  if (!data) return <section className="sales-panel sales-panel-padded"><ErrorNotice>{error || "Não foi possível carregar a área comercial."}</ErrorNotice><button className="button secondary" onClick={() => void load()}><RefreshCw size={16}/>Tentar novamente</button></section>;
  const stages = (["confirmed", "in_production", "ready"] as const).map(status => { const stage = data.ordersByStatus.find(item => item.status === status); return { status, count: stage?.count ?? 0, totalCents: stage?.totalCents ?? 0 }; });
  return <div className="sales-overview">
    {error && <ErrorNotice>{error}</ErrorNotice>}
    <div className="sales-overview-title"><div><h2 className="sr-only">Resumo comercial</h2></div><button className="sales-refresh" disabled={loading} onClick={() => void load()} aria-label="Atualizar visão comercial"><RefreshCw size={16} className={loading ? "spin" : ""}/><span>Atualizar</span></button></div>
    <div className="sales-kpis"><button className="sales-kpi" onClick={() => onNavigate("proposals", { status: "negotiating" })}><span className="sales-kpi-label">Em negociação<TrendingUp size={17}/></span><strong>{money(data.negotiatingCents)}</strong><span>{countOf(data.negotiatingProposals, "proposta", "propostas")} em andamento<ArrowRight size={14}/></span></button><button className="sales-kpi" onClick={() => onNavigate("orders")}><span className="sales-kpi-label">Pedidos em aberto<PackageCheck size={17}/></span><strong>{money(data.openOrdersCents)}</strong><span>{countOf(data.openOrders, "pedido", "pedidos")} para acompanhar<ArrowRight size={14}/></span></button><button className="sales-kpi" onClick={() => onNavigate("customers")}><span className="sales-kpi-label">Clientes ativos<UsersRound size={17}/></span><strong>{count(data.activeCustomers)}</strong><span>Relacionamentos cadastrados<ArrowRight size={14}/></span></button><button className={`sales-kpi ${data.followUpsDue ? "sales-kpi-attention" : ""}`} onClick={() => onNavigate("agenda", { due: true })}><span className="sales-kpi-label">Contatos para retomar<CalendarClock size={17}/></span><strong>{count(data.followUpsDue)}</strong><span>Programados para hoje ou antes<ArrowRight size={14}/></span></button></div>
    <div className="sales-insight-strip"><button onClick={() => onNavigate("proposals", { status: "draft" })}><span className="sales-dot"/><strong>{count(data.draftProposals)}</strong> {data.draftProposals === 1 ? "rascunho" : "rascunhos"} para preparar<ArrowRight size={14}/></button><button onClick={() => onNavigate("proposals", { status: "approved" })}><span className="sales-dot sales-dot-approved"/><strong>{count(data.approvedProposals)}</strong> {data.approvedProposals === 1 ? "proposta aprovada" : "propostas aprovadas"}<ArrowRight size={14}/></button><span className={data.expiredProposals ? "sales-expired-note" : ""}><CalendarClock size={15}/><strong>{count(data.expiredProposals)}</strong> com validade encerrada</span></div>
    <div className="sales-dashboard-grid"><section className="sales-panel"><div className="sales-panel-heading"><div><h3>Próximos contatos</h3></div><button className="button text" onClick={() => onNavigate("agenda", { due: true })}>Ver agenda<ArrowRight size={15}/></button></div>{data.followUps.length ? <div className="sales-followups">{data.followUps.map(item => <button key={item.id} onClick={() => onOpen(item.id, item.kind)}><span className={`sales-followup-date ${item.followUpOn < data.today ? "overdue" : ""}`}><CalendarClock size={17}/><strong>{shortDate(item.followUpOn).slice(0, 5)}</strong></span><span className="sales-followup-copy"><strong>{item.customerName}</strong><span>{item.code} · {item.title}</span><small>{item.followUpOn < data.today ? "Contato pendente" : "Contato programado para hoje"}</small></span><span className="sales-followup-value">{money(item.totals.totalCents)}</span><ChevronRight size={16}/></button>)}</div> : <SalesEmpty title="Agenda em dia">Defina o próximo contato nas propostas para organizar seus retornos.</SalesEmpty>}</section><section className="sales-panel sales-pipeline"><div className="sales-panel-heading"><div><h3>Pedidos em andamento</h3></div><PackageCheck size={20}/></div><div className="sales-order-stages">{stages.map(stage => <button key={stage.status} onClick={() => onNavigate("orders", { status: stage.status })}><span><i className={`sales-stage-dot sales-stage-dot-${stage.status}`}/>{ORDER_STATUS_LABELS[stage.status]}<strong>{count(stage.count)}</strong></span><div className="sales-stage-track"><i style={{ width: `${data.openOrders ? Math.min(100, (stage.count / data.openOrders) * 100) : 0}%` }}/></div><small>{stage.count ? money(stage.totalCents) : "Nenhum pedido"}</small></button>)}</div><div className="sales-pipeline-foot"><span>Total em aberto</span><strong>{money(data.openOrdersCents)}</strong></div></section></div>
    <section className="sales-panel"><div className="sales-panel-heading"><div><h3>Movimentações recentes</h3></div><button className="button text" onClick={() => onNavigate("proposals")}>Ver propostas<ArrowRight size={15}/></button></div>{data.recentDocuments.length ? <DocumentTable items={data.recentDocuments} showKind onOpen={id => onOpen(id, data.recentDocuments.find(item => item.id === id)?.kind)}/> : <SalesEmpty title="Sua primeira negociação começa aqui" action={onCreate} actionLabel="Criar proposta">Digite o nome do cliente e busque as peças diretamente no acervo.</SalesEmpty>}</section>
  </div>;
}

function SalesDocuments({ kind, refreshKey, initialFilter, onOpen, onCreate, onImport }: { kind: SalesKind | "all"; refreshKey: number; initialFilter: ListFilter; onOpen: (id: string) => void; onCreate: () => void; onImport: () => void }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(initialFilter.status || "");
  const [due, setDue] = useState(!!initialFilter.due);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SalesPage<SalesDocumentSummary>>({ items: [], total: 0, page: 1, pageSize: 20 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  useEffect(() => { setStatus(initialFilter.status || ""); setDue(!!initialFilter.due); setPage(1); }, [initialFilter]);
  useEffect(() => { const timer = window.setTimeout(() => { setQuery(search); setPage(1); }, 250); return () => window.clearTimeout(timer); }, [search]);
  const load = useCallback(async () => {
    const seq = ++generation.current; setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (kind !== "all") params.set("kind", kind);
    if (query) params.set("q", query); if (status) params.set("status", status); if (due || kind === "all") params.set("followUp", "due");
    try { const result = await api<SalesPage<SalesDocumentSummary>>(`/api/sales/documents?${params}`); if (seq === generation.current) { setData(result); setError(""); } }
    catch (e) { if (seq === generation.current) setError(errorText(e)); }
    finally { if (seq === generation.current) setLoading(false); }
  }, [kind, page, query, status, due]);
  useEffect(() => { void load(); return () => { generation.current++; }; }, [load, refreshKey]);
  const filtered = !!(query || status || due);
  return <section className="sales-panel"><div className="sales-panel-heading"><div><h2>{kind === "all" ? "Agenda comercial" : kind === "proposal" ? "Propostas comerciais" : "Pedidos de venda"}</h2></div>{kind !== "all" && <div className="sales-proposal-list-actions"><button type="button" className="button secondary" onClick={onImport}><Upload size={16}/>{kind === "order" ? "Importar pedidos" : "Importar planilha"}</button><button type="button" className="button primary" onClick={onCreate}><Plus size={16}/>{kind === "order" ? "Novo pedido" : "Nova proposta"}</button></div>}</div><div className="sales-list-toolbar"><label className="sales-search"><Search size={17}/><input aria-label={kind === "all" ? "Buscar na agenda comercial" : `Buscar ${kind === "proposal" ? "propostas" : "pedidos"}`} placeholder="Buscar cliente, título ou código" value={search} onChange={e => setSearch(e.target.value)}/></label>{kind !== "all" && <select aria-label="Filtrar por etapa" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">Todas as etapas</option>{Object.entries(kind === "proposal" ? PROPOSAL_STATUS_LABELS : ORDER_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}{kind === "proposal" && <label className="sales-check"><input type="checkbox" checked={due} onChange={e => { setDue(e.target.checked); setPage(1); }}/>Contatos pendentes</label>}<span className="sales-result-count">{countOf(data.total, "registro", "registros")}</span></div>{error && <div className="sales-inline-error"><ErrorNotice>{error}</ErrorNotice><button className="button text" onClick={() => void load()}>Tentar novamente</button></div>}{loading ? <Loading label={kind === "all" ? "Carregando agenda…" : `Carregando ${kind === "proposal" ? "propostas" : "pedidos"}…`}/> : data.items.length ? <><DocumentTable items={data.items} onOpen={onOpen} showKind={kind === "all"} dateMode={kind === "all" ? "followup" : "default"}/><SalesPagination {...data} onPage={setPage}/></> : <SalesEmpty title={kind === "all" ? "Nenhum contato pendente nesta seleção" : filtered ? "Nenhum documento encontrado" : kind === "proposal" ? "Prepare sua primeira proposta" : "Prepare seu primeiro pedido"} action={filtered || kind === "all" ? undefined : onCreate} actionLabel={kind === "proposal" ? "Criar proposta" : "Novo pedido"}>{kind === "all" ? "Programe o próximo contato nas propostas ou na agenda dos pedidos." : filtered ? "Ajuste a busca ou os filtros para ver outros resultados." : kind === "proposal" ? "Importe uma planilha preenchida ou escolha as referências no acervo para montar a proposta." : "Digite o nome do cliente e selecione as peças ou importe um pedido por arquivo CSV ou XLSX."}</SalesEmpty>}</section>;
}
