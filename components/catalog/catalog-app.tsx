"use client";

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Search, Plus, SlidersHorizontal, LayoutGrid, List, ArrowLeft, ArrowRight, Upload, Download, Check, CheckCircle2, CircleHelp, BookOpen, Images, Shirt, ChevronLeft, ChevronRight, LoaderCircle, Camera, FolderOpen, FolderPlus, ListChecks, Info, Tag, Layers, X, Trash2, FileSpreadsheet, RotateCw, ArrowUpRight, BriefcaseBusiness, BarChart3, Palette, Pencil, Copy, WalletCards, FileCheck2, ChevronDown, PencilRuler, Home } from "lucide-react";
import type { Product, ProductSearch, Catalog, CatalogDetail, CatalogStats } from "@/lib/catalog-types";
import { api, errorText } from "@/lib/catalog-client";
import { CATALOG_LIMITS, catalogSelectionFromProducts } from "@/lib/catalog-commercial";
import { saveCatalogSelection } from "@/lib/catalog-save-client";
import { resolveCatalogPresentation } from "@/lib/catalog-presentation";
import { parseReferenceList } from "./import-utils";
import { ErrorNotice, Loading, GarmentPlaceholder } from "./ui";
import CatalogDeleteDialog from "./catalog-delete-dialog";
import InstallApp from "./install-app";
import { ErpJump, ErpOverview } from "../management/erp-overview";
const ImportPanel = lazy(() => import("./import-panel"));
const CatalogWizard = lazy(() => import("./catalog-wizard"));
const CatalogView = lazy(() => import("./catalog-view"));
const ProductEditor = lazy(() => import("./product-editor"));
const InternalChat = lazy(() => import("../collaboration/internal-chat"));
const SectorIndicators = lazy(() => import("../management/sector-indicators").then(module => ({ default: module.SectorIndicators })));
const SalesWorkspace = lazy(() => import("../sales/sales-workspace"));
const PortfolioWorkspace = lazy(() => import("../portfolio/portfolio-workspace"));
const FinanceWorkspace = lazy(() => import("../finance/finance-workspace"));
const FiscalWorkspace = lazy(() => import("../fiscal/fiscal-workspace"));
const ColorWorkspace = lazy(() => import("../colors/color-workspace"));

type Tab = "home" | "indicators" | "commercial" | "portfolio" | "finance" | "fiscal" | "references" | "catalogs" | "colors" | "import" | "help";
const tabs = [{ id: "home" as const, label: "Início", icon: Home }, { id: "indicators" as const, label: "Indicadores", icon: BarChart3 }, { id: "commercial" as const, label: "Vendas", icon: BriefcaseBusiness }, { id: "portfolio" as const, label: "Carteira", icon: BarChart3 }, { id: "finance" as const, label: "Financeiro", icon: WalletCards }, { id: "fiscal" as const, label: "Fiscal", icon: FileCheck2 }, { id: "references" as const, label: "Referências", icon: Shirt }, { id: "catalogs" as const, label: "Catálogos", icon: BookOpen }, { id: "colors" as const, label: "Tabelas de cores", icon: Palette }, { id: "import" as const, label: "Importar", icon: Upload }];
type NavigationModule = "commercial" | "designer";
const navigationModules = {
  commercial: { label: "Comercial", icon: BriefcaseBusiness, items: tabs.filter(item => item.id === "commercial" || item.id === "portfolio") },
  designer: { label: "Designer", icon: PencilRuler, items: tabs.filter(item => item.id === "references" || item.id === "catalogs" || item.id === "colors") },
};
function moduleForTab(tab: Tab): NavigationModule | null {
  if (tab === "commercial" || tab === "portfolio") return "commercial";
  if (tab === "references" || tab === "catalogs" || tab === "colors") return "designer";
  return null;
}
const headings: Record<Tab, { title: string; subtitle: string }> = {
  home: { title: "Visão geral", subtitle: "Acesse as rotinas da confecção e acompanhe cada setor na base correta." },
  indicators: { title: "Indicadores", subtitle: "Acompanhe cada setor sem misturar carteira, contas e documentos fiscais." },
  commercial: { title: "Vendas", subtitle: "Monte o atendimento com as peças do acervo. Propostas, catálogos e pedidos no mesmo fluxo." },
  portfolio: { title: "Carteira", subtitle: "Vendidos, faturados e saldo a faturar. Acompanhe sua operação pelo mês de entrega." },
  finance: { title: "Financeiro", subtitle: "Contas a pagar e a receber. Sua operação organizada por vencimento." },
  fiscal: { title: "Fiscal", subtitle: "Notas de entrada e saída, empresas e conexões fiscais em um só lugar." },
  references: { title: "Referências", subtitle: "Encontre suas peças e organize a próxima seleção." },
  catalogs: { title: "Catálogos", subtitle: "Suas seleções de peças, organizadas por cliente." },
  colors: { title: "Tabelas de cores", subtitle: "Cores, tecidos e seleções para cada apresentação." },
  import: { title: "Importar acervo", subtitle: "Adicione fotos ou uma planilha e revise tudo antes de importar." },
  help: { title: "Como usar", subtitle: "Do cadastro da primeira peça à apresentação para o cliente." },
};

export default function CatalogApp() {
  const [tab, setTab] = useState<Tab>("home");
  const [statsFailed, setStatsFailed] = useState(false);
  const [catalogsState, setCatalogsState] = useState<"loading" | "ready" | "error">("loading");
  const [expandedModule, setExpandedModule] = useState<NavigationModule | null>(null);
  const [initialSalesCatalogId, setInitialSalesCatalogId] = useState<string | null>(null);
  const [salesDirty, setSalesDirty] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importDirty, setImportDirty] = useState(false);
  const [portfolioBusy, setPortfolioBusy] = useState(false);
  const [portfolioDirty, setPortfolioDirty] = useState(false);
  const [financeBusy, setFinanceBusy] = useState(false);
  const [financeDirty, setFinanceDirty] = useState(false);
  const [fiscalBusy, setFiscalBusy] = useState(false);
  const [fiscalDirty, setFiscalDirty] = useState(false);
  const [colorsDirty, setColorsDirty] = useState(false);
  const [colorsBusy, setColorsBusy] = useState(false);
  const [catalogAction, setCatalogAction] = useState<string | null>(null);
  const consumeSalesCatalog = useCallback(() => setInitialSalesCatalogId(null), []);
  const [stats, setStats] = useState<CatalogStats | null>(null);
  const [result, setResult] = useState<ProductSearch>({ products: [], total: 0, page: 1, pageSize: 48 });
  const [catalogs, setCatalogs] = useState<Catalog[]>([]);
  const [catalogOrder, setCatalogOrder] = useState<"recent" | "client">("recent");
  const [catalogDetail, setCatalogDetail] = useState<CatalogDetail | null>(null);
  const [catalogToDelete, setCatalogToDelete] = useState<Catalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [fabric, setFabric] = useState("");
  const [collection, setCollection] = useState("");
  const [photo, setPhoto] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [references, setReferences] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [selection, setSelection] = useState<Map<string, Product>>(new Map());
  const [editor, setEditor] = useState<Product | "new" | null>(null);
  const [opening, setOpening] = useState(false);
  const [catalogModal, setCatalogModal] = useState(false);
  const [editingCatalog, setEditingCatalog] = useState<CatalogDetail | null>(null);
  const generation = useRef(0);
  const openingGeneration = useRef(0);
  const overviewGeneration = useRef(0);
  const catalogReadGeneration = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);

  const loadProducts = useCallback(async () => {
    const version = ++generation.current; setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: "48" });
    if (q) params.set("q", q);
    if (category) params.set("category", category);
    if (fabric) params.set("fabric", fabric);
    if (collection) params.set("collection", collection);
    if (photo) params.set("photo", photo);
    if (references.length) params.set("references", references.join(","));
    try { const data = await api<ProductSearch>(`/api/products?${params}`); if (version === generation.current) { setResult(data); setError(""); } }
    catch (e) { if (version === generation.current) { setError(errorText(e)); setResult({ products: [], total: 0, page, pageSize: 48 }); } }
    finally { if (version === generation.current) setLoading(false); }
  }, [page, q, category, fabric, collection, photo, references]);

  const loadOverview = useCallback(async () => {
    const version = ++overviewGeneration.current;
    setStatsFailed(false);
    setCatalogsState(current => current === "ready" ? current : "loading");
    await Promise.all([
      api<CatalogStats>("/api/stats").then(numbers => {
        if (version === overviewGeneration.current) setStats(numbers);
      }).catch(() => {
        if (version === overviewGeneration.current) { setStats(null); setStatsFailed(true); }
      }),
      api<{ catalogs: Catalog[] }>("/api/catalogs").then(list => {
        if (version === overviewGeneration.current) { setCatalogs(list.catalogs); setCatalogsState("ready"); }
      }).catch(() => {
        if (version === overviewGeneration.current) setCatalogsState("error");
      }),
    ]);
  }, []);
  const refreshAll = useCallback(() => { void loadOverview(); void loadProducts(); }, [loadOverview, loadProducts]);
  useEffect(() => { if (tab === "references") void loadProducts(); }, [loadProducts, tab]);
  useEffect(() => { void loadOverview(); }, [loadOverview]);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 5000); return () => window.clearTimeout(timer); }, [toast]);
  function activateTab(next: Tab) {
    setTab(next);
    const group = moduleForTab(next);
    setExpandedModule(group);
  }
  function navigate(next: Tab) {
    if (next !== tab && fiscalBusy) { setToast("Aguarde a operação fiscal em andamento antes de sair."); return; }
    if (next !== tab && fiscalDirty && !window.confirm("Há um cadastro ou documento fiscal em edição. Deseja sair e descartar as alterações não salvas?")) return;
    if (next !== tab && financeBusy) { setToast("Pause o envio financeiro e aguarde a parte em andamento antes de sair."); return; }
    if (next !== tab && financeDirty && !window.confirm("Há uma edição ou importação financeira em revisão. Deseja sair e descartar as alterações não salvas?")) return;
    if (next !== tab && colorsBusy) { setToast("Aguarde a operação da tabela de cores terminar antes de sair."); return; }
    if (next !== tab && colorsDirty && !window.confirm("Há alterações na tabela de cores ainda não salvas. Deseja sair desta tela?")) return;
    if (next !== tab && portfolioBusy) { setToast("Pause o envio da carteira e aguarde a parte em andamento antes de sair."); return; }
    if (next !== tab && portfolioDirty && !window.confirm("Há um CSV da carteira ainda não confirmado. Sair fecha esta revisão; a posição atual permanece disponível. Deseja sair?")) return;
    if (next !== tab && importBusy) { setToast("Pause a importação e aguarde os envios em andamento antes de sair desta tela."); return; }
    if (next !== tab && importDirty && !window.confirm("Há arquivos ou linhas ainda não confirmados. Sair desta tela descarta o lote pendente e sua revisão. Deseja sair?")) return;
    if (next !== tab && salesDirty && !window.confirm("Há alterações comerciais não salvas. Deseja sair e descartá-las?")) return;
    if (next !== tab || catalogDetail || catalogLoading) {
      catalogReadGeneration.current++;
      setCatalogLoading(false);
      setError("");
      activateTab(next); setCatalogDetail(null);
      window.requestAnimationFrame(() => headingRef.current?.focus());
    }
  }
  function startProposal(catalogId: string) { setInitialSalesCatalogId(catalogId); setCatalogDetail(null); activateTab("commercial"); }
  function openGeneratedCatalog(catalog: CatalogDetail) {
    setSalesDirty(false); setInitialSalesCatalogId(null); setCatalogDetail(catalog); activateTab("catalogs");
    setCatalogs(current => [catalog, ...current.filter(item => item.id !== catalog.id)]);
    void loadOverview(); setToast("Catálogo gerado a partir da proposta. Confira as fotos e baixe o PDF.");
  }
  function startCatalog(initial: CatalogDetail | null = null) { setEditingCatalog(initial); setCatalogModal(true); }
  function requestCatalogDelete(catalog: Catalog) {
    deleteTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCatalogToDelete(catalog);
  }
  function closeCatalogDelete() {
    setCatalogToDelete(null);
    void loadOverview();
    window.requestAnimationFrame(() => deleteTriggerRef.current?.focus());
  }
  function handleCatalogDeleted(catalog: Catalog) {
    overviewGeneration.current++;
    setCatalogs(current => current.filter(item => item.id !== catalog.id));
    setStats(current => current ? { ...current, catalogs: Math.max(0, current.catalogs - 1) } : current);
    setCatalogDetail(current => current?.id === catalog.id ? null : current);
    setEditingCatalog(current => current?.id === catalog.id ? null : current);
    setInitialSalesCatalogId(current => current === catalog.id ? null : current);
    setCatalogToDelete(null);
    setToast(`Catálogo “${catalog.name}” excluído.`);
    void loadOverview();
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }
  function clearFilters() { setQ(""); setQInput(""); setCategory(""); setFabric(""); setCollection(""); setPhoto(""); setReferences([]); setBulkText(""); setPage(1); }
  function select(product: Product) { setSelection(old => { const next = new Map(old); if (next.has(product.id)) next.delete(product.id); else next.set(product.id, product); return next; }); }
  async function openProduct(id: string) { const version = ++openingGeneration.current; setOpening(true); try { const product = await api<Product>(`/api/products/${id}`); if (version === openingGeneration.current) setEditor(product); } catch (e) { if (version === openingGeneration.current) setError(errorText(e)); } finally { if (version === openingGeneration.current) setOpening(false); } }
  async function openCatalog(id: string) {
    const version = ++catalogReadGeneration.current;
    activateTab("catalogs"); setCatalogLoading(true); setError("");
    try {
      const detail = await api<CatalogDetail>(`/api/catalogs/${encodeURIComponent(id)}`);
      if (version === catalogReadGeneration.current) setCatalogDetail(detail);
    } catch (e) { if (version === catalogReadGeneration.current) setError(errorText(e)); }
    finally { if (version === catalogReadGeneration.current) setCatalogLoading(false); }
  }
  async function editCatalog(id: string) {
    setCatalogAction(id); setError("");
    try { startCatalog(await api<CatalogDetail>(`/api/catalogs/${encodeURIComponent(id)}`)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setCatalogAction(null); }
  }
  async function duplicateCatalog(id: string) {
    setCatalogAction(id); setError("");
    try {
      const original = await api<CatalogDetail>(`/api/catalogs/${encodeURIComponent(id)}`);
      const copy = await saveCatalogSelection({ name: `${original.name.slice(0, CATALOG_LIMITS.name - 8)} · cópia`, client: original.client, notes: original.notes, presentation: resolveCatalogPresentation(original.presentation), items: catalogSelectionFromProducts(original.items) }, { idempotencyKey: crypto.randomUUID() });
      setCatalogs(current => [copy, ...current]); setCatalogDetail(copy); setToast("Cópia independente criada."); void loadOverview();
    } catch (cause) { setError(errorText(cause)); }
    finally { setCatalogAction(null); }
  }
  const hasFilters = !!(q || category || fabric || collection || photo || references.length);
  const noAcervo = stats?.products === 0 && !hasFilters && !loading && !error;
  const title = catalogDetail ? catalogDetail.name : headings[tab].title;
  const orderedCatalogs = [...catalogs].sort((a, b) => catalogOrder === "client" ? (a.client || "").localeCompare(b.client || "", "pt-BR") || a.name.localeCompare(b.name, "pt-BR") : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const activeModule = moduleForTab(catalogDetail ? "catalogs" : tab);
  function renderModule(id: NavigationModule) {
    const group = navigationModules[id];
    const expanded = expandedModule === id;
    return <div className="nav-module" key={id}>
      <button type="button" className={`nav-item nav-module-trigger ${activeModule === id ? "module-active" : ""}`} aria-expanded={expanded} aria-controls={`nav-module-${id}`} onClick={() => setExpandedModule(expanded ? null : id)}>
        <group.icon size={19} strokeWidth={1.6} aria-hidden="true"/><span>{group.label}</span><ChevronDown size={14} className="nav-module-chevron" aria-hidden="true"/>
      </button>
      <div className="nav-submenu" id={`nav-module-${id}`} hidden={!expanded}>
        {group.items.map(item => <button type="button" key={item.id} className={`nav-item ${tab === item.id ? "active" : ""}`} aria-current={tab === item.id ? "page" : undefined} onClick={() => navigate(item.id)}><item.icon size={16} strokeWidth={1.6} aria-hidden="true"/><span>{item.label}</span>{item.id === "references" && stats !== null && <span className="nav-count">{stats.products.toLocaleString("pt-BR")}</span>}</button>)}
      </div>
    </div>;
  }
  function renderNavigationItem(id: "home" | "indicators" | "finance" | "fiscal" | "import") {
    const item = tabs.find(item => item.id === id)!;
    return <button type="button" key={id} className={`nav-item ${tab === id ? "active" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => navigate(id)}><item.icon size={19} strokeWidth={1.6} aria-hidden="true"/><span>{item.label}</span></button>;
  }

  return <div className="app-shell erp-shell">
    <aside className="sidebar no-print">
      <button className="brand" onClick={() => navigate("home")} aria-label="PLN, visão geral"><Logo/><span className="brand-label">ERP PLN<span>Gestão têxtil</span></span></button>
      <span className="sidebar-section">ESPAÇO DE TRABALHO</span>
      <nav className="main-nav" aria-label="Navegação principal">{renderNavigationItem("home")}{renderModule("commercial")}{renderModule("designer")}{renderNavigationItem("finance")}{renderNavigationItem("fiscal")}</nav>
      <div className="sidebar-bottom">{renderNavigationItem("indicators")}{renderNavigationItem("import")}<button className={`nav-item help-nav ${tab === "help" ? "active" : ""}`} aria-label="Como usar" aria-current={tab === "help" ? "page" : undefined} onClick={() => navigate("help")}><CircleHelp size={19}/><span>Como usar</span></button><InstallApp/><div className="sidebar-footnote"><span className="small-dot"/>ESPAÇO PRIVADO</div></div>
    </aside>
    <div className="app-main">
      <header className="topbar no-print"><nav className="breadcrumb" aria-label="Caminho da página"><FolderOpen size={16} aria-hidden="true"/><span>Operação PLN</span><ChevronRight size={13} aria-hidden="true"/>{activeModule && <><span>{navigationModules[activeModule].label}</span><ChevronRight size={13} aria-hidden="true"/></>}<strong aria-current="page">{catalogDetail ? "Catálogos" : tabs.find(item => item.id === tab)?.label || "Como usar"}</strong></nav><ErpJump onNavigate={navigate}/><div className="workspace-tag"><span className="workspace-avatar">PLN</span><span>Espaço PLN</span></div></header>
      <main className={`content ${catalogDetail ? "catalog-content" : ""}`}>
        {tab !== "colors" && <div className="page-heading no-print"><div><p className="eyebrow">{catalogDetail ? "CATÁLOGO POR CLIENTE" : (tab === "commercial" || tab === "portfolio") ? "GESTÃO COMERCIAL PLN" : tab === "finance" ? "GESTÃO FINANCEIRA PLN" : tab === "fiscal" ? "GESTÃO FISCAL PLN" : tab === "home" || tab === "indicators" ? "OPERAÇÃO PLN" : "DESIGNER PLN"}</p><h1 ref={headingRef} tabIndex={-1}>{title}</h1><p>{catalogDetail ? [catalogDetail.client, `${catalogDetail.itemCount} referência(s)`].filter(Boolean).join(" · ") : headings[tab].subtitle}</p></div><div className="heading-actions">{tab === "references" && <><button className="button secondary" onClick={() => navigate("import")}><Upload size={17}/>Importar</button><button className="button primary" onClick={() => setEditor("new")}><Plus size={18}/>Nova referência</button></>}{tab === "catalogs" && !catalogDetail && <button className="button primary" onClick={() => startCatalog()}><Plus size={18}/>Novo catálogo</button>}</div></div>}
        {error && <div className="error-wrapper no-print"><ErrorNotice>{error}</ErrorNotice><div className="button-row"><button className="text-button" onClick={refreshAll}><RotateCw size={15}/>Tentar novamente</button>{error.includes("Entre com") && <a className="text-button" href="/signin-with-chatgpt?return_to=%2F" target="_top">Entrar com ChatGPT <ArrowUpRight size={15}/></a>}</div></div>}
        {tab === "home" && <ErpOverview stats={stats} failed={statsFailed} onNavigate={navigate}/>}
        {tab === "home" && statsFailed && <div className="erp-data-notice"><button type="button" onClick={() => void loadOverview()}>Tentar novamente</button></div>}
        {(tab === "catalogs" || tab === "commercial") && catalogsState === "error" && <div className="erp-data-notice" role="status">Lista de catálogos indisponível nesta consulta.<button type="button" onClick={() => void loadOverview()}>Tentar novamente</button></div>}
        {tab === "references" && <>
          <section className="overview-strip no-print" aria-label="Resumo do acervo">{[{ label: "Referências", value: stats?.products, icon: Shirt }, { label: "Fotos no acervo", value: stats?.photos, icon: Images }, { label: "Catálogos", value: stats?.catalogs, icon: BookOpen }, { label: "Sem foto", value: stats?.withoutPhotos, icon: Camera }].map(item => <div className="overview-item" key={item.label}><div><span>{item.label}</span><strong>{item.value?.toLocaleString("pt-BR") ?? "—"}</strong></div><span className="overview-icon"><item.icon size={21} strokeWidth={1.4}/></span></div>)}</section>
          <section className="search-section no-print" aria-label="Buscar referências">
            <form className="search-row" onSubmit={e => { e.preventDefault(); setQ(qInput.trim()); setReferences([]); setPage(1); }}><label className="search-input"><Search size={20}/><span className="sr-only">Buscar por código, nome ou tecido</span><input value={qInput} onChange={e => setQInput(e.target.value)} placeholder="Buscar referência, nome, tecido ou cor…"/></label><button className="button primary search-submit">Buscar</button><button type="button" className={`button secondary ${filtersOpen ? "is-active" : ""}`} aria-expanded={filtersOpen} aria-controls="reference-filters" onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={17}/><span>Filtros</span>{(category || fabric || collection || photo) && <span className="filter-dot"/>}</button><button type="button" className={`button secondary ${bulkOpen ? "is-active" : ""}`} aria-expanded={bulkOpen} aria-controls="reference-list-search" onClick={() => setBulkOpen(!bulkOpen)}><ListChecks size={18}/><span>Buscar por lista</span></button></form>
            {filtersOpen && <div className="filters-panel" id="reference-filters"><label>Categoria<select value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="">Todas as categorias</option>{["Polo", "Camiseta", "Bermuda", "Calça", "Manga longa"].map(value => <option key={value}>{value}</option>)}</select></label><label>Tecido<input value={fabric} onChange={e => { setFabric(e.target.value); setPage(1); }} placeholder="Nome do tecido"/></label><label>Coleção<input value={collection} onChange={e => { setCollection(e.target.value); setPage(1); }} placeholder="Nome da coleção"/></label><label>Fotos<select value={photo} onChange={e => { setPhoto(e.target.value); setPage(1); }}><option value="">Todas as referências</option><option value="with">Com fotos</option><option value="without">Sem fotos</option></select></label></div>}
            {bulkOpen && <div className="bulk-panel" id="reference-list-search"><label>Quais referências você procura?<textarea rows={3} value={bulkText} onChange={e => setBulkText(e.target.value)} placeholder="Cole os códigos separados por espaço, vírgula ou uma referência por linha."/></label><div><p>A busca em lista procura os códigos exatos e informa o que falta no acervo.</p><button className="button primary" disabled={!bulkText.trim()} onClick={() => { const refs = parseReferenceList(bulkText); if (refs.length > 500) { setError("Busque até 500 referências por vez."); return; } setReferences(refs); setQ(""); setQInput(""); setCategory(""); setFabric(""); setCollection(""); setPhoto(""); setPage(1); }}>Buscar lista <ArrowRight size={16}/></button></div></div>}
          </section>
          <div className="results-toolbar no-print"><div><div className="filter-tabs" role="group" aria-label="Filtrar referências por foto">{[{ value: "", label: "Todas" }, { value: "with", label: "Com fotos" }, { value: "without", label: "Sem foto" }].map(item => <button key={item.value} className={photo === item.value ? "active" : ""} aria-pressed={photo === item.value} onClick={() => { setPhoto(item.value); setPage(1); }}>{item.label}{photo === item.value && <span>{loading ? "…" : result.total}</span>}</button>)}</div>{hasFilters && <button className="text-button clear-search" onClick={clearFilters}>Limpar <X size={14}/></button>}</div><div className="results-tools"><span className="results-label">{references.length ? "Resultado da lista" : "Seu acervo"}</span><div className="view-switch" aria-label="Visualização"><button aria-label="Ver em grade" aria-pressed={layout === "grid"} className={layout === "grid" ? "active" : ""} onClick={() => setLayout("grid")}><LayoutGrid size={17}/></button><button aria-label="Ver em lista" aria-pressed={layout === "list"} className={layout === "list" ? "active" : ""} onClick={() => setLayout("list")}><List size={18}/></button></div></div></div>
          {!!result.missing?.length && !loading && <div className="missing-notice"><Info size={18}/><div><strong>{result.missing.length} referência(s) não encontrada(s) nesta busca</strong><p>{result.missing.join(" · ")}</p></div></div>}
          {loading ? <Loading/> : noAcervo ? <EmptyAcervo onImport={() => navigate("import")} onNew={() => setEditor("new")}/> : !result.products.length ? <div className="empty-results"><Search size={34} strokeWidth={1.3}/><h3>Nenhuma referência encontrada</h3><p>Tente outro código ou ajuste os filtros da busca.</p><button className="button secondary" onClick={clearFilters}>Limpar filtros</button></div> : <>
            <div className="select-page no-print"><label><input type="checkbox" checked={result.products.every(product => selection.has(product.id))} onChange={e => setSelection(old => { const next = new Map(old); result.products.forEach(product => { if (e.target.checked) next.set(product.id, product); else next.delete(product.id); }); return next; })}/>Selecionar esta página</label><span>{references.length ? `${references.length} códigos consultados` : "Clique na peça para ver e editar os detalhes"}</span></div>
            <div className={layout === "grid" ? "product-grid" : "product-list"}>{result.products.map(product => <ProductCard key={product.id} product={product} selected={selection.has(product.id)} onSelect={() => select(product)} onOpen={() => openProduct(product.id)}/>)}</div>
            {result.total > result.pageSize && <div className="list-footer"><p>Exibindo {(page - 1) * result.pageSize + 1}–{Math.min(page * result.pageSize, result.total)} de {result.total}</p><div className="pagination"><button className="button secondary" disabled={page === 1} onClick={() => setPage(old => old - 1)}><ChevronLeft size={16}/>Anterior</button><span>{page} de {Math.ceil(result.total / result.pageSize)}</span><button className="button secondary" disabled={page * result.pageSize >= result.total} onClick={() => setPage(old => old + 1)}>Próxima<ChevronRight size={16}/></button></div></div>}
          </>}
          {selection.size > 0 && <div className="selection-bar no-print"><div><span className="selection-count">{selection.size}</span><div><strong>{selection.size === 1 ? "Referência selecionada" : "Referências selecionadas"}</strong><p>{Array.from(selection.values()).slice(0, 4).map(product => product.reference).join(" · ")}{selection.size > 4 ? "…" : ""}</p></div></div><div><button className="button selection-clear" onClick={() => setSelection(new Map())}>Limpar</button><button className="button light" onClick={() => startCatalog()}><FolderPlus size={17}/>Montar catálogo <ArrowRight size={17}/></button></div></div>}
        </>}
        {tab === "commercial" && <Suspense fallback={<Loading label="Abrindo área comercial…"/>}><SalesWorkspace catalogs={catalogs} initialCatalogId={initialSalesCatalogId} onInitialCatalogConsumed={consumeSalesCatalog} onBrowseCatalogs={() => { setSalesDirty(false); setCatalogDetail(null); activateTab("catalogs"); }} onCatalogCreated={openGeneratedCatalog} onToast={setToast} onDirtyChange={setSalesDirty}/></Suspense>}
        {tab === "indicators" && <Suspense fallback={<Loading label="Abrindo indicadores."/>}><SectorIndicators/></Suspense>}
        {tab === "portfolio" && <Suspense fallback={<Loading label="Abrindo carteira comercial…"/>}><PortfolioWorkspace onToast={setToast} onBusyChange={setPortfolioBusy} onDirtyChange={setPortfolioDirty}/></Suspense>}
        {tab === "finance" && <Suspense fallback={<Loading label="Abrindo financeiro…"/>}><FinanceWorkspace onToast={setToast} onBusyChange={setFinanceBusy} onDirtyChange={setFinanceDirty} onOpenFiscal={() => navigate("fiscal")}/></Suspense>}
        {tab === "fiscal" && <Suspense fallback={<Loading label="Abrindo módulo fiscal…"/>}><FiscalWorkspace onToast={setToast} onBusyChange={setFiscalBusy} onDirtyChange={setFiscalDirty}/></Suspense>}
        {tab === "import" && <Suspense fallback={<Loading label="Abrindo importação…"/>}><ImportPanel onChanged={refreshAll} onReferences={() => navigate("references")} onBusyChange={setImportBusy} onDirtyChange={setImportDirty}/></Suspense>}
        {tab === "colors" && <Suspense fallback={<Loading label="Abrindo tabelas de cores…"/>}><ColorWorkspace onDirtyChange={setColorsDirty} onBusyChange={setColorsBusy}/></Suspense>}
        {tab === "catalogs" && (catalogLoading ? <Loading label="Abrindo catálogo…"/> : catalogDetail ? <Suspense fallback={<Loading label="Abrindo catálogo…"/>}><CatalogView catalog={catalogDetail} onBack={() => setCatalogDetail(null)} onOpen={openProduct} onEdit={() => startCatalog(catalogDetail)} onDelete={() => requestCatalogDelete(catalogDetail)} onCreateProposal={() => startProposal(catalogDetail.id)}/></Suspense> : <>
          {catalogsState === "ready" && <div className="results-toolbar"><div><div className="filter-tabs" role="group" aria-label="Ordenar catálogos"><button className={catalogOrder === "recent" ? "active" : ""} aria-pressed={catalogOrder === "recent"} onClick={() => setCatalogOrder("recent")}>Recentes{catalogOrder === "recent" && <span>{catalogs.length}</span>}</button><button className={catalogOrder === "client" ? "active" : ""} aria-pressed={catalogOrder === "client"} onClick={() => setCatalogOrder("client")}>Por cliente{catalogOrder === "client" && <span>{catalogs.length}</span>}</button></div></div><span className="muted">{catalogs.length} catálogo{catalogs.length !== 1 ? "s" : ""}</span></div>}
          {catalogsState === "loading" && !catalogs.length ? <Loading label="Consultando catálogos…"/> : catalogsState === "error" && !catalogs.length ? null : catalogs.length ? <div className="catalog-grid">{orderedCatalogs.map(catalog => <article className="catalog-card" key={catalog.id}><button type="button" className="catalog-card-open" aria-label={`Abrir catálogo ${catalog.name}`} onClick={() => openCatalog(catalog.id)}><div className="catalog-cover">{catalog.coverUrl ? <img src={catalog.coverUrl} alt={`Capa de ${catalog.name}`}/> : <BookOpen size={50} strokeWidth={1}/>}<span className="catalog-count">{catalog.itemCount} referência(s)</span></div><div className="catalog-card-body"><span className="eyebrow">{catalog.client || "SELEÇÃO DE PRODUTOS"}</span><div className="catalog-card-title"><h3>{catalog.name}</h3><ArrowUpRight size={19}/></div></div></button><footer className="catalog-card-footer"><time dateTime={catalog.createdAt}>{new Date(catalog.createdAt).toLocaleDateString("pt-BR")}</time><div className="catalog-card-actions"><button type="button" className="text-button" disabled={catalogAction !== null} aria-label={`Editar catálogo ${catalog.name}`} onClick={() => void editCatalog(catalog.id)}><Pencil size={14}/>Editar</button><button type="button" className="icon-button" disabled={catalogAction !== null} title="Duplicar catálogo" aria-label={`Duplicar catálogo ${catalog.name}`} onClick={() => void duplicateCatalog(catalog.id)}><Copy size={14}/></button><button type="button" className="catalog-delete-trigger" disabled={catalogAction !== null} aria-label={`Excluir catálogo ${catalog.name}`} onClick={() => requestCatalogDelete(catalog)}><Trash2 size={15}/><span className="sr-only">Excluir</span></button></div></footer></article>)}</div> : <section className="empty-acervo empty-catalogs-premium"><div className="empty-main"><div className="empty-copy"><span className="empty-kicker"><span/>SELEÇÕES PARA CADA CLIENTE</span><h2>Um catálogo.<br/><span>A sua próxima apresentação.</span></h2><p>Reúna as referências certas em uma seleção.<br/>Adicione o cliente e prepare tudo para apresentar.</p><div className="button-row"><button className="button primary" onClick={() => navigate("references")}>Escolher referências <ArrowRight size={17}/></button><button className="button text" onClick={() => startCatalog()}><Plus size={16}/>Criar catálogo</button></div></div><CatalogSculpture catalog/></div><div className="catalog-empty-note"><BookOpen size={16}/><span>Seus catálogos aparecerão aqui. Abra uma seleção para baixar o PDF, imprimir o arquivo ou exportar os dados.</span></div></section>}
        </>)}
        {tab === "help" && <HelpPanel onImport={() => navigate("import")}/>}
        <footer className="content-footer no-print"><span>PLN Confecções Ltda.</span><span>Comercial · Designer · Financeiro · Fiscal</span></footer>
      </main>
    </div>
    <Suspense fallback={null}><InternalChat/></Suspense>
    {editor !== null && <Suspense fallback={<Loading label="Abrindo editor de referência…"/>}><ProductEditor key={editor === "new" ? "new" : editor.id} initial={editor === "new" ? null : editor} onClose={() => { openingGeneration.current++; setEditor(null); }} onChanged={() => { refreshAll(); if (catalogDetail) void openCatalog(catalogDetail.id); }}/></Suspense>}
    {catalogModal && <Suspense fallback={<Loading label="Abrindo editor de catálogo…"/>}><CatalogWizard key={editingCatalog?.id || "new"} initial={editingCatalog} catalogs={catalogs} selected={editingCatalog ? [] : Array.from(selection.values())} onOpenMaster={openProduct} onClose={() => setCatalogModal(false)} onSaved={catalog => { setCatalogModal(false); setSelection(new Map()); setCatalogDetail(catalog); activateTab("catalogs"); void loadOverview(); setToast("Catálogo salvo."); }}/></Suspense>}
    {catalogToDelete && <CatalogDeleteDialog key={catalogToDelete.id} catalog={catalogToDelete} onClose={closeCatalogDelete} onDeleted={handleCatalogDeleted}/>}
    {opening && <div className="opening-indicator" role="status"><LoaderCircle size={17} className="spin"/>Abrindo referência…</div>}
    {toast && <div className="toast" role="status"><CheckCircle2 size={18}/><span>{toast}</span><button className="icon-button" aria-label="Fechar aviso" onClick={() => setToast("")}><X size={16}/></button></div>}
  </div>;
}

function ProductCard({ product, selected, onSelect, onOpen }: { product: Product; selected: boolean; onSelect: () => void; onOpen: () => void }) {
  return <article className={`product-card ${selected ? "selected" : ""}`}><div className="product-image"><button className="product-image-button" onClick={onOpen} aria-label={`Abrir referência ${product.reference}`}>{product.coverUrl ? <img src={product.coverUrl} alt={`${product.reference}${product.name ? ` — ${product.name}` : ""}`} loading="lazy"/> : <GarmentPlaceholder/>}</button><label className="product-checkbox"><input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Selecionar ${product.reference}`}/><span><Check size={14}/></span></label>{product.photoCount > 0 && <span className="photo-count"><Images size={12}/>{product.photoCount}</span>}</div><button className="product-info" onClick={onOpen}><div className="product-code"><strong>{product.reference}</strong>{product.category && <span className="tag">{product.category}</span>}</div><h3>{product.name || "Referência sem descrição"}</h3>{product.fabric ? <p>{product.fabric}</p> : <p className="muted">Tecido não informado</p>}<div className="product-meta"><span>{product.colors || "Cores não informadas"}</span><ArrowUpRight size={16}/></div></button></article>;
}

function Logo() {
  return <span className="pln-logo"><img src="/pln-logo.svg" alt="PLN Confecções Ltda." width={552} height={148}/></span>;
}

function EmptyAcervo({ onImport, onNew }: { onImport: () => void; onNew: () => void }) {
  return <section className="empty-acervo">
    <div className="empty-main">
      <div className="empty-copy"><span className="empty-kicker"><span/>SEU ACERVO COMEÇA AQUI</span><h2>Suas peças.<br/><span>Novas possibilidades.</span></h2><p>Reúna fotos e informações em um só lugar.<br/>Encontre referências e crie seleções para cada cliente.</p><div className="button-row"><button className="button primary" onClick={onImport}><Upload size={17}/>Importar meu acervo<ArrowUpRight size={16}/></button><button className="button text" onClick={onNew}>Cadastrar uma peça<ArrowRight size={15}/></button></div></div>
      <CatalogSculpture/>
    </div>
    <div className="quick-guide" aria-label="Como organizar o acervo">
      <div><span className="guide-number">01</span><div><strong>Adicione suas peças</strong><p>Fotos, pastas ou planilha CSV.</p></div><Upload size={17}/></div>
      <div><span className="guide-number">02</span><div><strong>Encontre a referência</strong><p>Busque por código, tecido ou cor.</p></div><Search size={17}/></div>
      <div><span className="guide-number">03</span><div><strong>Monte seu catálogo</strong><p>Uma seleção para cada cliente.</p></div><BookOpen size={17}/></div>
    </div>
  </section>;
}

function CatalogSculpture({ catalog = false }: { catalog?: boolean }) {
  return <div className={`catalog-sculpture ${catalog ? "is-catalog" : ""}`} aria-hidden="true"><div className="sculpture-orbit"/><div className="sculpture-ground"/><div className="sculpture-card sculpture-card-back"><span/><i/><i/></div><div className="sculpture-card sculpture-card-middle"><div className="sculpture-inner"><Shirt size={84} strokeWidth={.8}/></div></div><div className="sculpture-card sculpture-card-front"><div className="sculpture-card-heading"><span>PLN</span><i/></div><div className="sculpture-garment">{catalog ? <BookOpen size={93} strokeWidth={.8}/> : <Shirt size={105} strokeWidth={.8}/>}</div><div className="sculpture-card-footer"><div><i/><i/></div><span><Check size={12}/></span></div></div><div className="sculpture-float"><Layers size={18}/><span>{catalog ? "Sua próxima seleção" : "Acervo organizado"}</span><CheckCircle2 size={15}/></div><div className="sculpture-spark"><Plus size={19}/></div></div>;
}

function HelpPanel({ onImport }: { onImport: () => void }) {
  return <div className="help-area"><section className="help-steps">{[{ number: "01", icon: Upload, title: "Traga o acervo", text: "Escolha fotos ou uma pasta no computador. Revise o código de cada peça e indique frente, costas, lateral ou detalhe. Você também pode importar os dados por CSV." }, { number: "02", icon: Search, title: "Encontre e selecione", text: "Busque por referência, nome, tecido ou cor. Para uma seleção pronta, cole uma lista de códigos: o painel mostra as peças encontradas e as referências que faltam." }, { number: "03", icon: BookOpen, title: "Apresente ao cliente", text: "Monte uma seleção manual ou importe o modelo CSV com referência, cor e quantidade. Revise as linhas, organize as fotos e salve. O catálogo gera um PDF com fichas e resumo comercial, além do CSV da seleção." }].map(step => <article className="panel help-step" key={step.number}><div className="step-top"><span>{step.number}</span><step.icon size={26} strokeWidth={1.2}/></div><h2>{step.title}</h2><p>{step.text}</p></article>)}</section><section className="panel help-details"><h2>Alguns detalhes que fazem diferença</h2><div className="help-detail-grid"><div><Tag size={20}/><h3>O código é a chave</h3><p>Os códigos são salvos em maiúsculas. Sufixos como @ e # são preservados: B1018 e B1018@ são referências diferentes.</p></div><div><Camera size={20}/><h3>Frente como capa</h3><p>Importe fotos de até 1.000 peças por lote, com até 4.000 imagens. Cada referência recebe até 4 fotos, com até 15 MB por arquivo. Você pode pausar e continuar enquanto a tela estiver aberta. A foto de frente é priorizada como capa.</p></div><div><FolderOpen size={20}/><h3>Pastas escolhidas por você</h3><p>O plugin consulta as referências importadas. Ele não acessa sozinho pastas da rede ou do computador. Selecione a pasta no painel para importar as imagens.</p></div><div><FileSpreadsheet size={20}/><h3>Planilhas sem complicação</h3><p>Use o modelo CSV ou exporte seu Excel como CSV UTF-8. A coluna Referência é obrigatória. Dados de códigos existentes são atualizados somente nos campos enviados.</p></div></div></section><section className="panel help-details"><h2>Da seleção ao pedido</h2><div className="help-detail-grid"><div><BriefcaseBusiness size={20}/><h3>Prepare a proposta</h3><p>Em Comercial, abra Nova proposta ou Importar planilha. Baixe o modelo Excel ou CSV, preencha cliente, referências, cores, quantidades e preços e confira os itens antes de salvar. As fotos vêm do acervo e o cadastro de cliente é opcional.</p></div><div><BookOpen size={20}/><h3>Gere o catálogo depois</h3><p>Depois de salvar a proposta, use Gerar catálogo. A seleção leva as referências, cores e quantidades do atendimento, com as fotos disponíveis no acervo. Confira o catálogo e baixe o PDF; os preços ficam na proposta comercial.</p></div><div><CheckCircle2 size={20}/><h3>Acompanhe a negociação</h3><p>Registre a etapa comercial e a aprovação. Uma proposta aprovada pode gerar um único pedido, acompanhado até a conclusão. O histórico registra as alterações e os documentos guardam os dados da negociação.</p></div></div></section><section className="chat-help"><div><span className="eyebrow">TAMBÉM NA CONVERSA</span><h2>Encontre as peças usando suas palavras.</h2><p>Depois de conectar o plugin e importar o acervo, peça ao ChatGPT para buscar as referências, conferir as fotos e criar uma seleção para um cliente.</p><div className="sample-prompt">“Busque as referências da minha lista e mostre quais estão sem foto.”</div></div><button className="button primary" onClick={onImport}>Começar pelo acervo <ArrowRight size={17}/></button></section></div>;
}
