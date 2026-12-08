"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BadgeCheck, BookOpen, CalendarDays, Check, CircleAlert, Clock3, FileCheck2, History, Info, LoaderCircle, PackageCheck, Plus, RefreshCw, Save, Search, Tag, Truck, X } from "lucide-react";
import type { CatalogDetail, Product } from "@/lib/catalog-types";
import type { SalesDocument, SalesKind, SalesLine, SalesLinesPage, SalesStatus, UpdateDocumentInput, UpdateLinesInput } from "@/lib/sales-types";
import { isSalesEditable, SALES_STATUS_TRANSITIONS, salesStatusLabel } from "@/lib/sales-types";
import { calculateLineTotal, formatMoneyInput, parseBRLInput, parsePercentInput, parseQuantityInput } from "@/lib/sales-money";
import { api, errorText } from "@/lib/catalog-client";
import { ErrorNotice, Loading, Modal } from "@/components/catalog/ui";
import SalesExport from "./sales-export";
import { availableColorNames, blankVariation, directLines, draftProduct, liveDocumentTotals, parseLineForm, type DraftProduct } from "./sales-editor-model";
import { DraftProductCard, ProductPhoto, ProductPicker, VariationEditor } from "./sales-products";
import { confirmDiscard, count, countOf, dateTime, money, SalesConfirm, SalesPagination, shortDate, StatusBadge, todayBrazil } from "./sales-ui";

type MetaForm = { customerName: string; title: string; validUntil: string; followUpOn: string; deliveryOn: string; paymentTerms: string; notes: string; discount: string; shipping: string };
type LineForm = { color: string; quantity: string; price: string; notes: string };
const blankMeta: MetaForm = { customerName: "", title: "", validUntil: "", followUpOn: "", deliveryOn: "", paymentTerms: "", notes: "", discount: "0,00", shipping: "0,00" };
function metaFrom(document: SalesDocument): MetaForm { return { customerName: document.customerName, title: document.title, validUntil: document.validUntil, followUpOn: document.followUpOn, deliveryOn: document.deliveryOn, paymentTerms: document.paymentTerms, notes: document.notes, discount: formatMoneyInput(document.discountBps), shipping: formatMoneyInput(document.shippingCents) }; }
function lineFrom(line: SalesLine): LineForm { return { color: line.color, quantity: line.quantity === null ? "" : String(line.quantity), price: formatMoneyInput(line.unitPriceCents), notes: line.notes }; }
function lineAmount(form: LineForm): string { try { return money(calculateLineTotal(parseQuantityInput(form.quantity), parseBRLInput(form.price))); } catch { return "Revisar valor"; } }
const stageActions: Record<string, string> = { draft: "Voltar ao rascunho", negotiating: "Iniciar negociação", approved: "Registrar aprovação", declined: "Registrar recusa", canceled: "Cancelar", in_production: "Iniciar produção", ready: "Marcar como pronto", delivered: "Concluir pedido" };

export default function SalesDocumentView({ id, onBack, onOpen, onChanged, onCatalogCreated, onToast, onDirtyChange }: { id: string; onBack: (kind?: SalesKind) => void; onOpen: (id: string, kind?: SalesKind) => void; onChanged: () => void; onCatalogCreated: (catalog: CatalogDetail) => void; onToast: (message: string) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [document, setDocument] = useState<SalesDocument | null>(null);
  const [lineData, setLineData] = useState<SalesLinesPage>({ items: [], total: 0, page: 1, pageSize: 50, revision: 0 });
  const [meta, setMeta] = useState<MetaForm>(blankMeta);
  const baselineMeta = useRef(JSON.stringify(blankMeta));
  const [edits, setEdits] = useState<Record<string, LineForm>>({});
  const [additions, setAdditions] = useState<DraftProduct[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [linesNeedRefresh, setLinesNeedRefresh] = useState(false);
  const [loading, setLoading] = useState(true);
  const [linesLoading, setLinesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkScope, setBulkScope] = useState<"reference" | "all">("reference");
  const [bulkReference, setBulkReference] = useState("");
  const [bulkPrice, setBulkPrice] = useState("");
  const [decision, setDecision] = useState<{ type: "status"; status: SalesStatus } | { type: "convert" } | { type: "bulk" } | null>(null);
  const [nextStatus, setNextStatus] = useState<SalesStatus | "">("");
  const [lineQuery, setLineQuery] = useState("");
  const [lineSearch, setLineSearch] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const generation = useRef(0);
  const lineGeneration = useRef(0);
  const itemsRef = useRef<HTMLElement>(null);
  const metaDirty = JSON.stringify(meta) !== baselineMeta.current;
  const dirty = metaDirty || Object.keys(edits).length > 0 || additions.length > 0 || removed.size > 0;
  const mutationCount = Object.keys(edits).filter(key => !removed.has(key)).length + removed.size + additions.reduce((total, product) => total + product.variations.length, 0);
  const livePreview = useMemo(() => {
    if (!document) return { totals: null, error: "" };
    try { return { totals: liveDocumentTotals(document.totals, lineData.items, edits, removed, additions, parsePercentInput(meta.discount), parseBRLInput(meta.shipping, "Frete") ?? 0), error: "" }; }
    catch (e) { return { totals: null, error: errorText(e) }; }
  }, [document, lineData.items, edits, removed, additions, meta.discount, meta.shipping]);
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);

  const getLines = useCallback(async (doc: SalesDocument, page: number, query = "", pending = false) => {
    const params = new URLSearchParams({ page: String(page), pageSize: "50", revision: String(doc.revision) });
    if (query) params.set("q", query);
    if (pending) params.set("pending", "true");
    return api<SalesLinesPage>(`/api/sales/documents/${doc.id}/lines?${params}`);
  }, []);
  const load = useCallback(async () => {
    const seq = ++generation.current; lineGeneration.current++; setLoading(true); setError("");
    try {
      const next = await api<SalesDocument>(`/api/sales/documents/${id}`);
      const lines = await getLines(next, 1);
      if (seq !== generation.current) return;
      const form = metaFrom(next); baselineMeta.current = JSON.stringify(form);
      setDocument(next); setMeta(form); setEdits({}); setAdditions([]); setRemoved(new Set()); setLinesNeedRefresh(false); setLineData(lines); setNextStatus(""); setLineQuery(""); setLineSearch(""); setPendingOnly(false);
    } catch (e) { if (seq === generation.current) setError(errorText(e)); }
    finally { if (seq === generation.current) setLoading(false); }
  }, [getLines, id]);
  useEffect(() => { void load(); return () => { generation.current++; lineGeneration.current++; }; }, [load]);

  async function changePage(page: number, query = lineQuery, pending = pendingOnly) {
    if (!document || !confirmDiscard(dirty)) return;
    const seq = ++lineGeneration.current; setLinesLoading(true); setError("");
    try {
      const result = await getLines(document, page, query, pending);
      if (seq !== lineGeneration.current) return;
      setLineData(result); setEdits({}); setAdditions([]); setRemoved(new Set()); setLinesNeedRefresh(false); const saved = metaFrom(document); baselineMeta.current = JSON.stringify(saved); setMeta(saved); setLineQuery(query); setPendingOnly(pending);
    } catch (e) { if (seq === lineGeneration.current) setError(errorText(e)); }
    finally { if (seq === lineGeneration.current) setLinesLoading(false); }
  }
  function changeLine(line: SalesLine, field: keyof LineForm, value: string) {
    setEdits(old => { const form = { ...(old[line.id] || lineFrom(line)), [field]: value }; const next = { ...old }; if (JSON.stringify(form) === JSON.stringify(lineFrom(line))) delete next[line.id]; else next[line.id] = form; return next; });
  }
  function changeMeta(field: keyof MetaForm, value: string) { setMeta(old => ({ ...old, [field]: value })); }

  function queueProduct(product: Product) {
    if (mutationCount >= 100) { setError("Salve as alterações atuais antes de adicionar mais itens. Cada gravação aceita até 100 mudanças."); return; }
    if (additions.some(item => item.productId === product.id)) return;
    setAdditions(old => [...old, draftProduct(product)]); setPickerOpen(false);
  }
  function queueColor(line: SalesLine) {
    if (!line.productId) { setError("Esta referência não está mais vinculada ao acervo."); return; }
    if (mutationCount >= 100) { setError("Salve as alterações atuais antes de adicionar mais cores."); return; }
    const added = additions.find(item => item.productId === line.productId);
    if (added?.variations.some(item => !item.color.trim()) || lineData.items.some(item => item.productId === line.productId && !removed.has(item.id) && !(edits[item.id]?.color ?? item.color).trim())) { setError(`Preencha a cor já aberta de ${line.reference} antes de incluir outra.`); return; }
    setAdditions(old => added ? old.map(item => item.productId === line.productId ? { ...item, variations: [...item.variations, blankVariation()] } : item) : [...old, { productId: line.productId!, reference: line.reference, name: line.name, fabric: line.fabric, sizes: line.sizes, coverUrl: line.coverUrl || null, availableColors: line.availableColors || "", variations: [blankVariation()] }]);
  }
  function updateAddition(product: DraftProduct) {
    const next = additions.map(item => item.productId === product.productId ? product : item);
    if (Object.keys(edits).filter(key => !removed.has(key)).length + removed.size + next.reduce((total, item) => total + item.variations.length, 0) > 100) { setError("Salve as alterações atuais antes de adicionar mais cores. Cada gravação aceita até 100 mudanças."); return; }
    setAdditions(next);
  }
  async function save() {
    if (!document || busy || !dirty || linesNeedRefresh) return;
    setBusy(true); setError("");
    try {
      if (mutationCount > 100) throw new Error("Cada gravação aceita até 100 alterações de itens. Revise a seleção antes de salvar.");
      if (document.kind === "proposal" && (!meta.customerName.trim() || !meta.title.trim())) throw new Error("Informe o nome do cliente e o título da proposta.");
      const changedLines = lineData.items.filter(line => edits[line.id] && !removed.has(line.id)).map(line => ({ id: line.id, ...parseLineForm(edits[line.id], line.reference) }));
      const addLines = directLines(additions);
      const patch: Omit<UpdateDocumentInput, "expectedRevision"> = document.kind === "order" ? { followUpOn: meta.followUpOn, deliveryOn: meta.deliveryOn } : { customerName: meta.customerName, title: meta.title, validUntil: meta.validUntil, followUpOn: meta.followUpOn, deliveryOn: meta.deliveryOn, paymentTerms: meta.paymentTerms, notes: meta.notes, discountBps: parsePercentInput(meta.discount), shippingCents: parseBRLInput(meta.shipping, "Frete") ?? 0 };
      if (livePreview.error) throw new Error(livePreview.error);
      let current = document;
      if (changedLines.length || addLines.length || removed.size) {
        current = await api<SalesDocument>(`/api/sales/documents/${id}/lines`, { method: "PATCH", body: JSON.stringify({ expectedRevision: current.revision, ...(changedLines.length ? { lines: changedLines } : {}), ...(addLines.length ? { addLines } : {}), ...(removed.size ? { removeIds: [...removed] } : {}) } satisfies UpdateLinesInput) });
        setDocument(current); setEdits({}); setAdditions([]); setRemoved(new Set());
        setLinesNeedRefresh(true);
        const nextPage = Math.max(1, Math.min(lineData.page, Math.ceil(current.totals.lineCount / lineData.pageSize)));
        const refreshed = await getLines(current, nextPage, lineQuery, pendingOnly);
        setLineData(refreshed); setLinesNeedRefresh(false);
      }
      if (metaDirty) {
        current = await api<SalesDocument>(`/api/sales/documents/${id}`, { method: "PATCH", body: JSON.stringify({ ...patch, expectedRevision: current.revision } satisfies UpdateDocumentInput) });
        setDocument(current); const form = metaFrom(current); baselineMeta.current = JSON.stringify(form); setMeta(form); setLineData(old => ({ ...old, revision: current.revision }));
      }
      onChanged(); onToast(document.kind === "order" ? "Agenda do pedido atualizada." : "Proposta salva. O catálogo pode ser gerado quando você quiser.");
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  async function executeDecision() {
    if (!document || !decision || dirty) return;
    setBusy(true); setError("");
    try {
      if (decision.type === "convert") {
        const order = await api<SalesDocument>(`/api/sales/documents/${id}/convert`, { method: "POST", body: JSON.stringify({ expectedRevision: document.revision }), signal: AbortSignal.timeout(120_000) });
        setDecision(null); onChanged(); onToast(`Pedido ${order.code} criado.`); onOpen(order.id, "order"); return;
      }
      if (decision.type === "bulk") {
        const price = parseBRLInput(bulkPrice, "Preço unitário");
        if (price === null) throw new Error("Informe o preço unitário para aplicar.");
        const priceScope = bulkScope === "all" ? { all: true as const, unitPriceCents: price } : { reference: bulkReference.trim(), unitPriceCents: price };
        const next = await api<SalesDocument>(`/api/sales/documents/${id}/lines`, { method: "PATCH", body: JSON.stringify({ expectedRevision: document.revision, priceScope } satisfies UpdateLinesInput), signal: AbortSignal.timeout(120_000) });
        setDocument(next); setDecision(null); setBulkOpen(false); onChanged();
        // Refresh the same selection against the new saved revision.
        setLineData(await getLines(next, pendingOnly ? 1 : lineData.page, lineQuery, pendingOnly));
        onToast("Preços aplicados à proposta.");
      } else {
        const next = await api<SalesDocument>(`/api/sales/documents/${id}/status`, { method: "POST", body: JSON.stringify({ expectedRevision: document.revision, status: decision.status }) });
        setDocument(next); setNextStatus(""); setDecision(null); setLineData(old => ({ ...old, revision: next.revision })); onChanged(); onToast(`${next.kind === "proposal" ? "Proposta" : "Pedido"}: ${salesStatusLabel(next.kind, next.status).toLocaleLowerCase("pt-BR")}.`);
      }
    } catch (e) { setError(errorText(e)); setDecision(null); } finally { setBusy(false); }
  }

  if (loading) return <Loading label="Abrindo documento comercial…"/>;
  if (!document) return <div className="sales-panel sales-panel-padded"><ErrorNotice>{error || "Não foi possível abrir este documento."}</ErrorNotice><div className="button-row"><button className="button secondary" onClick={() => onBack()}><ArrowLeft size={16}/>Voltar</button><button className="button primary" onClick={() => void load()}>Tentar novamente</button></div></div>;
  const editable = isSalesEditable(document);
  const totals = livePreview.totals || document.totals;
  const editingDisabled = busy || linesNeedRefresh;
  const groups = new Map<string, SalesLine[]>();
  for (const line of lineData.items) { if (removed.has(line.id)) continue; const key = line.productId || line.reference; const group = groups.get(key) || []; group.push(line); groups.set(key, group); }
  const agendaEditable = document.kind === "order" && ["confirmed", "in_production", "ready"].includes(document.status);
  const pending = totals.missingPriceCount + totals.missingQuantityCount + totals.missingColorCount;
  const expired = document.kind === "proposal" && !!document.validUntil && document.validUntil < todayBrazil() && ["draft", "negotiating"].includes(document.status);
  const transitions = (SALES_STATUS_TRANSITIONS[document.kind][document.status] || []).filter(status => !document.convertedOrderId || status !== "canceled");
  const stageDisabled = dirty || busy || linesNeedRefresh || !nextStatus || ((nextStatus === "negotiating" || nextStatus === "approved") && !!pending) || (nextStatus === "approved" && expired);
  const references = Array.from(new Set(lineData.items.map(line => line.reference)));
  const customer = document.customerSnapshot;
  return <div className="sales-document">
    <div className="sales-document-nav"><button className="button text" onClick={() => { if (confirmDiscard(dirty)) onBack(document.kind); }}><ArrowLeft size={16}/>Voltar para {document.kind === "proposal" ? "propostas" : "pedidos"}</button><span>Atualizado em {dateTime(document.updatedAt)}</span></div>
    <header className="sales-doc-header"><div><div className="sales-doc-eyebrow"><span>{document.code}</span><StatusBadge kind={document.kind} status={document.status}/>{expired && <span className="sales-status sales-status-expired">Validade encerrada</span>}</div><h2>{document.title}</h2><p>{customer.name}<span>·</span>{countOf(document.totals.referenceCount, "referência", "referências")}{additions.length || removed.size ? " salvas" : ""}<span>·</span>{countOf(totals.lineCount, "variação", "variações")}</p></div><div className="sales-doc-header-actions">{document.kind === "proposal" && <button className="button secondary" disabled={dirty || busy || linesNeedRefresh} title={dirty ? "Salve as alterações para gerar o catálogo" : "Gerar catálogo com as referências deste atendimento"} onClick={() => setCatalogOpen(true)}><BookOpen size={17}/>Gerar catálogo</button>}{document.kind === "order" && document.sourceProposalId && <button className="button secondary" onClick={() => onOpen(document.sourceProposalId!, "proposal")}><FileCheck2 size={16}/>Abrir proposta de origem</button>}{document.convertedOrderId ? <button className="button primary" onClick={() => onOpen(document.convertedOrderId!, "order")}><PackageCheck size={17}/>Abrir pedido gerado<ArrowRight size={16}/></button> : document.kind === "proposal" && document.status === "approved" ? <button className="button primary" disabled={dirty || busy || linesNeedRefresh} onClick={() => setDecision({ type: "convert" })}><PackageCheck size={17}/>Gerar pedido</button> : editable && <button className="button primary" disabled={!dirty || editingDisabled} onClick={() => void save()}>{busy ? <LoaderCircle size={16} className="spin"/> : <Save size={16}/>}Salvar alterações</button>}</div></header>
    {error && <div className="sales-inline-error"><ErrorNotice>{error}</ErrorNotice><button className="button text" disabled={busy} onClick={() => { if (confirmDiscard(dirty)) void load(); }}><RefreshCw size={15}/>Recarregar versão salva</button></div>}
    {dirty && <div className="sales-notice"><Info size={17}/><p>Os totais acompanham sua edição. Salve as alterações para gerar o catálogo, baixar documentos ou mudar de etapa.</p></div>}
    {!!pending && <div className="sales-notice sales-notice-warning"><CircleAlert size={18}/><div><strong>Complete os dados para avançar a negociação</strong><p>{[totals.missingColorCount ? countOf(totals.missingColorCount, "cor", "cores") : "", totals.missingQuantityCount ? countOf(totals.missingQuantityCount, "quantidade", "quantidades") : "", totals.missingPriceCount ? countOf(totals.missingPriceCount, "preço", "preços") : ""].filter(Boolean).join(" · ")} a informar.</p></div><button className="button text" onClick={() => itemsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>Revisar itens<ArrowRight size={15}/></button></div>}
    <div className="sales-doc-layout">
      <div className="sales-doc-main">
        <section className="sales-panel sales-panel-padded"><div className="sales-section-heading"><div><span className="sales-section-icon"><FileCheck2 size={18}/></span><h3>{document.kind === "proposal" ? "Dados do atendimento" : "Condições da venda"}</h3></div>{!editable && <span className="sales-readonly-label"><BadgeCheck size={14}/>Dados preservados</span>}</div>
          {editable ? <form className="sales-form-grid" onSubmit={e => { e.preventDefault(); void save(); }}><label>Nome do cliente<input value={meta.customerName} onChange={e => changeMeta("customerName", e.target.value)} maxLength={200} required disabled={busy}/><small className={document.customerId && meta.customerName.trim() === document.customerName ? "sales-customer-linked" : undefined}>{!document.customerId ? "O nome é salvo neste atendimento. Você pode preenchê-lo livremente." : meta.customerName.trim() === document.customerName ? "Vinculado ao cadastro do cliente. Alterar o nome torna o atendimento avulso." : "Ao salvar, o atendimento deixa de ficar vinculado ao cadastro do cliente."}</small></label><label>Título<input value={meta.title} onChange={e => changeMeta("title", e.target.value)} maxLength={200} required disabled={busy}/></label><details className="sales-span-2 sales-saved-conditions"><summary>Pagamento, prazos e condições<span>{meta.paymentTerms || "Detalhes do atendimento"}</span></summary><div className="sales-form-grid"><label>Validade<input type="date" value={meta.validUntil} onChange={e => changeMeta("validUntil", e.target.value)} disabled={busy}/></label><label>Próximo contato<input type="date" value={meta.followUpOn} onChange={e => changeMeta("followUpOn", e.target.value)} disabled={busy}/></label><label>Entrega prevista<input type="date" value={meta.deliveryOn} onChange={e => changeMeta("deliveryOn", e.target.value)} disabled={busy}/></label><label>Pagamento<input value={meta.paymentTerms} onChange={e => changeMeta("paymentTerms", e.target.value)} maxLength={500} placeholder="Condição negociada" disabled={busy}/></label><label>Desconto sobre os itens (%)<input inputMode="decimal" value={meta.discount} onChange={e => changeMeta("discount", e.target.value)} placeholder="0,00" maxLength={7} disabled={busy}/></label><label>Frete (R$)<input inputMode="decimal" value={meta.shipping} onChange={e => changeMeta("shipping", e.target.value)} placeholder="0,00" maxLength={24} disabled={busy}/></label><label className="sales-span-2">Observações do documento<textarea rows={2} value={meta.notes} onChange={e => changeMeta("notes", e.target.value)} maxLength={2000} placeholder="Condições e orientações para o cliente" disabled={busy}/></label></div></details><button type="submit" className="sr-only" tabIndex={-1}>Salvar condições</button></form> : <dl className="sales-info-grid">{document.kind === "proposal" && <div><dt>Validade da proposta</dt><dd>{shortDate(document.validUntil)}</dd></div>}<div><dt>Entrega prevista</dt><dd>{shortDate(document.deliveryOn)}</dd></div><div><dt>Pagamento</dt><dd>{document.paymentTerms || "Não informado"}</dd></div>{document.notes && <div className="sales-span-2"><dt>Observações</dt><dd className="sales-preserve-lines">{document.notes}</dd></div>}</dl>}
        </section>
        <section className="sales-panel" ref={itemsRef}><div className="sales-panel-heading"><div><h3>Peças, cores e valores</h3><p>{count(totals.knownQuantity)} peças informadas{totals.missingQuantityCount ? " · quantidade parcial" : ""}</p></div>{editable && <div className="sales-doc-item-actions"><button className="button secondary" disabled={editingDisabled} onClick={() => setPickerOpen(old => !old)}><Plus size={15}/>Adicionar referência</button><button className="button secondary" disabled={editingDisabled || dirty} onClick={() => setBulkOpen(old => !old)}><Tag size={15}/>Preços em lote</button></div>}</div>
          {editable && pickerOpen && <div className="sales-doc-add-products"><p>Escolha uma peça do acervo para incluir no atendimento.</p><ProductPicker onSelect={queueProduct} selectedIds={[...lineData.items.filter(line => !removed.has(line.id)).map(line => line.productId || ""), ...additions.map(item => item.productId)]} disabled={editingDisabled}/></div>}
          {bulkOpen && <div className="sales-bulk-panel"><div className="sales-bulk-heading"><strong>Aplicar um preço unitário</strong><button className="icon-button" aria-label="Fechar preços em lote" onClick={() => setBulkOpen(false)}><X size={16}/></button></div><div className="sales-bulk-fields"><label>Aplicar em<select value={bulkScope} onChange={e => setBulkScope(e.target.value as "reference" | "all")}><option value="reference">Uma referência</option><option value="all">Todas as referências</option></select></label>{bulkScope === "reference" && <label>Referência<input list="sales-current-references" value={bulkReference} onChange={e => setBulkReference(e.target.value)} placeholder="Código exato" maxLength={180}/><datalist id="sales-current-references">{references.map(reference => <option value={reference} key={reference}/>)}</datalist></label>}<label>Preço unitário (R$)<input inputMode="decimal" value={bulkPrice} onChange={e => setBulkPrice(e.target.value)} placeholder="Ex.: 39,90" maxLength={24}/></label><button className="button primary" disabled={busy || dirty || !bulkPrice.trim() || (bulkScope === "reference" && !bulkReference.trim())} onClick={() => { try { if (parseBRLInput(bulkPrice) === null) return; setDecision({ type: "bulk" }); } catch (e) { setError(errorText(e)); } }}>Revisar aplicação<ArrowRight size={16}/></button></div><p>O preço será aplicado a todas as cores do escopo escolhido, inclusive em outras páginas.</p></div>}
          <div className="sales-items-toolbar"><form className="sales-search" onSubmit={e => { e.preventDefault(); void changePage(1, lineSearch, pendingOnly); }}><Search size={16}/><input aria-label="Buscar nos itens" value={lineSearch} onChange={e => setLineSearch(e.target.value)} placeholder="Referência, nome ou cor"/><button type="submit" aria-label="Filtrar itens"><ArrowRight size={16}/></button></form><label className="sales-check"><input type="checkbox" checked={pendingOnly} onChange={e => void changePage(1, lineQuery, e.target.checked)} disabled={linesLoading}/>Somente pendências</label></div>
          {linesNeedRefresh ? <div className="sales-small-empty">Os itens foram salvos. Recarregue a versão salva para atualizar a visualização.</div> : linesLoading ? <Loading label="Carregando itens…"/> : <div className="sales-doc-product-list">{[...groups.values()].map(group => { const first = group[0]; const colors = availableColorNames(first.availableColors || ""); const added = additions.find(item => item.productId === first.productId); return <article className="sales-product-card" key={first.productId || first.reference}><div className="sales-product-identity"><ProductPhoto url={first.coverUrl} reference={first.reference}/><div className="sales-product-description"><strong>{first.reference}</strong><h4>{first.name || "Peça do acervo"}</h4><p>{[first.fabric, first.sizes].filter(Boolean).join(" · ")}</p><span>Foto da referência</span></div></div><div className="sales-product-variations">{group.map(line => { const form = edits[line.id] || lineFrom(line); return editable ? <VariationEditor key={line.id} reference={line.reference} form={form} colorOptions={colors} position={line.position} disabled={editingDisabled} canRemove={totals.lineCount > 1} onChange={(field, value) => changeLine(line, field, value)} onRemove={() => { setRemoved(old => new Set([...old, line.id])); setEdits(old => { const next = { ...old }; delete next[line.id]; return next; }); }}/> : <div className="sales-readonly-variation" key={line.id}><div><span>Cor</span><strong>{line.color || "A definir"}</strong></div><div><span>Quantidade</span><strong>{line.quantity === null ? "A definir" : `${count(line.quantity)} peças`}</strong></div><div><span>Preço unitário</span><strong>{money(line.unitPriceCents)}</strong></div><div><span>Total</span><strong>{lineAmount(form)}</strong></div>{line.notes && <p>{line.notes}</p>}</div>; })}{added?.variations.map((form, index) => <VariationEditor key={form.key} reference={first.reference} form={form} colorOptions={colors} position={first.position + group.length + index} disabled={editingDisabled} onChange={(field, value) => updateAddition({ ...added, variations: added.variations.map(item => item.key === form.key ? { ...item, [field]: value } : item) })} onRemove={() => { const variations = added.variations.filter(item => item.key !== form.key); if (variations.length) updateAddition({ ...added, variations }); else setAdditions(old => old.filter(item => item.productId !== added.productId)); }}/>) }{editable && <div className="sales-product-color-actions"><button type="button" className="button text" disabled={editingDisabled || mutationCount >= 100} onClick={() => queueColor(first)}><Plus size={14}/>Adicionar cor</button>{colors.length > 0 && <div className="sales-color-suggestions"><span>Cores no acervo:</span>{colors.slice(0, 8).map(color => <span key={color}>{color}</span>)}</div>}</div>}</div></article>; })}{additions.filter(product => !groups.has(product.productId)).map(product => <DraftProductCard key={product.productId} product={product} onChange={updateAddition} onRemove={() => setAdditions(old => old.filter(item => item.productId !== product.productId))} disabled={editingDisabled}/>)}{!groups.size && !additions.length && <div className="sales-small-empty"><Check size={19}/>{removed.size ? "Itens marcados para remoção. Adicione uma referência antes de salvar." : pendingOnly ? "Nenhuma pendência nesta seleção." : "Nenhum item corresponde à busca."}</div>}</div>}
          {removed.size > 0 && <div className="sales-removed-items"><span>{removed.size} variação(ões) será(ão) removida(s) ao salvar.</span><button type="button" disabled={editingDisabled} onClick={() => setRemoved(new Set())}>Desfazer remoções</button></div>}

          <SalesPagination {...lineData} busy={busy || linesLoading} onPage={page => void changePage(page)}/>
          {editable && dirty && <div className="sales-save-bar"><span><CircleAlert size={16}/>Alterações aguardando gravação</span><button className="button primary" disabled={editingDisabled} onClick={() => void save()}>{busy ? <LoaderCircle size={16} className="spin"/> : <Save size={16}/>}Salvar alterações</button></div>}
        </section>
      </div>
      <aside className="sales-doc-aside">
        <section className="sales-panel sales-summary"><p className="sales-eyebrow">RESUMO COMERCIAL</p><div className="sales-summary-total"><span>{document.kind === "order" ? "Valor do pedido" : "Valor da proposta"}</span><strong>{livePreview.error ? "Revisar valores" : totals.totalCents === null ? "A calcular" : money(totals.totalCents)}</strong>{totals.totalCents === null && <small>Complete quantidades e preços para calcular o total.</small>}</div><dl><div><dt>Itens{totals.subtotalCents === null ? " com valor informado" : ""}</dt><dd>{livePreview.error ? "—" : totals.subtotalCents === null && !totals.knownSubtotalCents ? "A calcular" : money(totals.subtotalCents ?? totals.knownSubtotalCents)}</dd></div><div><dt>Desconto ({meta.discount}%)</dt><dd>{livePreview.error ? "—" : totals.discountCents === null ? "A calcular" : `− ${money(totals.discountCents)}`}</dd></div><div><dt>Frete</dt><dd>{livePreview.error ? "—" : money(parseBRLInput(meta.shipping, "Frete") ?? 0)}</dd></div><div className="sales-summary-quantity"><dt>Quantidade{totals.missingQuantityCount ? " informada" : " total"}</dt><dd>{count(totals.knownQuantity)} peças</dd></div></dl>{dirty && <span className="sales-live-indicator">Prévia atualizada · ainda não salva</span>}{livePreview.error && <p className="sales-composer-value-error">{livePreview.error}</p>}<div className="sales-summary-footnote"><Info size={14}/><span>Desconto sobre os itens. Frete acrescentado ao valor líquido.</span></div></section>
        <section className="sales-panel sales-panel-padded"><div className="sales-section-heading"><div><Clock3 size={17}/><h3>Andamento</h3></div></div><StatusBadge kind={document.kind} status={document.status}/>{transitions.length > 0 ? <div className="sales-stage-controls"><label htmlFor="sales-next-stage">Próxima etapa</label><select id="sales-next-stage" value={nextStatus} disabled={busy || dirty} onChange={e => setNextStatus(e.target.value as SalesStatus | "")}><option value="">Selecione a etapa</option>{transitions.map(status => <option key={status} value={status} disabled={((status === "negotiating" || status === "approved") && !!pending) || (status === "approved" && expired)}>{stageActions[status] || salesStatusLabel(document.kind, status)}</option>)}</select><button className="button secondary" disabled={stageDisabled} onClick={() => { if (nextStatus) setDecision({ type: "status", status: nextStatus }); }}>{stageActions[nextStatus] || "Registrar etapa"}<ArrowRight size={15}/></button>{expired && <p className="sales-help-text">Atualize a validade antes de registrar a aprovação.</p>}{document.status === "negotiating" && <p className="sales-help-text">Para deixar cor, quantidade ou preço em branco, volte ao rascunho antes de editar.</p>}{dirty && <p className="sales-help-text">Salve as alterações para mudar de etapa.</p>}</div> : <p className="sales-help-text">{document.convertedOrderId ? "Esta proposta já está vinculada ao pedido gerado." : "Etapa final registrada no histórico."}</p>}</section>
        {agendaEditable && <section className="sales-panel sales-panel-padded"><div className="sales-section-heading"><div><CalendarDays size={17}/><h3>Agenda do pedido</h3></div></div><form className="sales-form-grid sales-form-single" onSubmit={e => { e.preventDefault(); void save(); }}><label>Próximo contato<input type="date" value={meta.followUpOn} onChange={e => changeMeta("followUpOn", e.target.value)} disabled={busy}/></label><label>Entrega prevista<input type="date" value={meta.deliveryOn} onChange={e => changeMeta("deliveryOn", e.target.value)} disabled={busy}/></label><button className="button secondary" type="submit" disabled={busy || !metaDirty}>{busy ? <LoaderCircle size={15} className="spin"/> : <Save size={15}/>}Salvar agenda</button></form></section>}
        <section className="sales-panel sales-panel-padded"><div className="sales-section-heading"><div><Truck size={17}/><h3>Cliente e entrega</h3></div></div><div className="sales-customer-summary"><strong>{customer.name}</strong>{customer.document && <span>{customer.document}</span>}{customer.contactName && <span>{customer.contactName}</span>}{customer.phone && <span>{customer.phone}</span>}{customer.email && <span>{customer.email}</span>}{customer.address && <p>{customer.address}</p>}</div><div className="sales-delivery-date"><CalendarDays size={16}/><span>Entrega prevista<strong>{shortDate(document.deliveryOn)}</strong></span></div></section>
        <section className="sales-panel sales-panel-padded"><div className="sales-section-heading"><div><FileCheck2 size={17}/><h3>Documentos</h3></div></div><SalesExport document={document} disabled={dirty || busy || linesNeedRefresh}/>{document.kind === "proposal" && <div className="sales-generated-catalog-action"><BookOpen size={18}/><p>{dirty ? "Salve as alterações para gerar o catálogo desta proposta." : "Use “Gerar catálogo” para criar a apresentação com as referências, fotos, cores e quantidades salvas. Os preços ficam na proposta comercial."}</p></div>}</section>
      </aside>
    </div>
    <section className="sales-panel sales-panel-padded"><details className="sales-history"><summary><History size={17}/><span>Histórico do documento</span><small>{countOf(document.events.length, "registro", "registros")}</small></summary><ol>{[...document.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(event => <li key={event.id}><span className="sales-event-dot"/><div><strong>{event.label}</strong><time dateTime={event.createdAt}>{dateTime(event.createdAt)}</time></div></li>)}</ol></details></section>
    {catalogOpen && <ProposalCatalogCreate document={document} onClose={() => setCatalogOpen(false)} onCreated={catalog => { setCatalogOpen(false); onCatalogCreated(catalog); }}/> }
    {decision && <SalesConfirm title={decision.type === "convert" ? "Gerar pedido comercial?" : decision.type === "bulk" ? "Aplicar preço aos itens?" : `${stageActions[decision.status] || "Alterar etapa"}?`} actionLabel={decision.type === "convert" ? "Gerar pedido" : decision.type === "bulk" ? "Aplicar preço" : "Confirmar etapa"} busy={busy} onClose={() => setDecision(null)} onConfirm={() => void executeDecision()}>{decision.type === "convert" ? <><p>A proposta <strong>{document.code}</strong> será registrada como pedido para <strong>{customer.name}</strong>.</p><p>O pedido preservará os itens, valores e condições aprovados. Total: <strong>{money(document.totals.totalCents)}</strong>.</p></> : decision.type === "bulk" ? <><p>Aplicar <strong>{money(parseBRLInput(bulkPrice))}</strong> por peça {bulkScope === "all" ? <strong>a todas as {count(document.totals.lineCount)} variações</strong> : <>a todas as cores da referência <strong>{bulkReference.trim()}</strong></>}.</p><p>Os preços existentes nesse escopo serão substituídos. As quantidades permanecem iguais.</p></> : <><p><strong>{document.code}</strong>: {salesStatusLabel(document.kind, document.status)} → <strong>{salesStatusLabel(document.kind, decision.status)}</strong>.</p><p>{decision.status === "approved" ? "A aprovação preserva os itens e valores. Depois, você poderá gerar o pedido." : decision.status === "canceled" ? "O documento será encerrado e continuará disponível no histórico." : decision.status === "delivered" ? "O pedido será registrado como concluído." : "A alteração ficará registrada no histórico comercial."}</p></>}</SalesConfirm>}
  </div>;
}

function ProposalCatalogCreate({ document, onClose, onCreated }: { document: SalesDocument; onClose: () => void; onCreated: (catalog: CatalogDetail) => void }) {
  const [name, setName] = useState(document.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef({ fingerprint: "", id: "" });
  async function generate(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true); setError("");
    try {
      const input = { expectedRevision: document.revision, name: name.trim() };
      const fingerprint = JSON.stringify(input);
      if (request.current.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const catalog = await api<CatalogDetail>(`/api/sales/documents/${document.id}/catalog`, { method: "POST", body: JSON.stringify({ ...input, requestId: request.current.id }), signal: AbortSignal.timeout(120_000) });
      onCreated(catalog);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <Modal title="Gerar catálogo da proposta" eyebrow="DO ATENDIMENTO À APRESENTAÇÃO" onClose={() => { if (!busy) onClose(); }}><form onSubmit={generate}><div className="sales-modal-body">{error && <ErrorNotice>{error}</ErrorNotice>}<div className="sales-confirm-copy"><p>Crie a apresentação de <strong>{document.customerName}</strong> com {document.totals.referenceCount === 1 ? "a" : "as"} <strong>{countOf(document.totals.referenceCount, "referência", "referências")}</strong> salvas neste atendimento.</p><p>O catálogo reúne as fotos do acervo, as cores e as quantidades da seleção. Os preços e condições continuam registrados na proposta comercial.</p></div><div className="sales-form-grid sales-form-single" style={{ marginTop: 22 }}><label>Nome do catálogo<input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={200} required disabled={busy}/></label></div><div className="sales-form-actions"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Voltar</button><button type="submit" className="button primary" disabled={busy || !name.trim()}>{busy ? <LoaderCircle size={16} className="spin"/> : <BookOpen size={16}/>} {busy ? "Gerando catálogo…" : "Gerar e abrir catálogo"}</button></div></div></form></Modal>;
}
