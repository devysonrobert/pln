"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen, ChevronDown, Download, FilePlus2, LoaderCircle, Save, Shirt, SlidersHorizontal, Upload } from "lucide-react";
import type { Catalog, CatalogDetail, Product } from "@/lib/catalog-types";
import type { CreateSalesDocumentInput, SalesCustomer, SalesDocument, SalesKind, SalesPage } from "@/lib/sales-types";
import { SALES_PROPOSAL_MAX_BODY_BYTES } from "@/lib/sales-types";
import { proposalCsvTemplate } from "@/lib/sales-proposal-import";
import { parseBRLInput, parsePercentInput } from "@/lib/sales-money";
import { api, errorText } from "@/lib/catalog-client";
import { ErrorNotice, Loading, Modal } from "@/components/catalog/ui";
import { directLines, draftProduct, draftTotals, type DraftProduct } from "./sales-editor-model";
import { DraftProductCard, ProductPicker } from "./sales-products";
import ProposalImport from "./sales-proposal-import";
import { confirmDiscard, count, dateAfter, money, SalesPagination, shortDate } from "./sales-ui";

function sameCustomerName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("pt-BR") === b.trim().toLocaleLowerCase("pt-BR");
}

export default function ProposalCreate({ kind = "proposal", catalogs, initialCatalogId, initialCustomer, initialImport = false, onClose, onCreated, onDirtyChange }: { kind?: SalesKind; catalogs: Catalog[]; initialCatalogId?: string | null; initialCustomer?: SalesCustomer | null; initialImport?: boolean; onClose: () => void; onCreated: (document: SalesDocument) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const isOrder = kind === "order";
  const documentLabel = isOrder ? "pedido" : "proposta";
  const [customerName, setCustomerName] = useState(initialCustomer?.name || "");
  // A typed name only links to a registered customer when it matches one exactly; otherwise it is a walk-in ("avulso") customer.
  const [linkedCustomer, setLinkedCustomer] = useState<SalesCustomer | null>(initialCustomer ?? null);
  const [customerOptions, setCustomerOptions] = useState<SalesCustomer[]>([]);
  const [title, setTitle] = useState(catalogs.find(item => item.id === initialCatalogId)?.name || "");
  const [products, setProducts] = useState<DraftProduct[]>([]);
  const [importOpen, setImportOpen] = useState(initialImport);
  const [importNotice, setImportNotice] = useState("");
  const [validUntil, setValidUntil] = useState(() => isOrder ? "" : dateAfter(15));
  const [followUpOn, setFollowUpOn] = useState("");
  const [deliveryOn, setDeliveryOn] = useState("");
  const [paymentTerms, setPaymentTerms] = useState(initialCustomer?.paymentTerms || "");
  const [notes, setNotes] = useState("");
  const [discount, setDiscount] = useState("0,00");
  const [shipping, setShipping] = useState("0,00");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingSelection, setLoadingSelection] = useState(!!initialCatalogId);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const request = useRef({ fingerprint: "", id: "" });
  const itemsRef = useRef<HTMLElement>(null);
  const pageSize = 4;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(products.length / pageSize)));
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  useEffect(() => {
    if (!initialCatalogId) return;
    let alive = true;
    void api<CatalogDetail>(`/api/catalogs/${initialCatalogId}`).then(catalog => {
      if (!alive) return;
      setProducts(catalog.items.map(draftProduct)); setTitle(catalog.name); setDirty(true);
    }).catch(e => { if (alive) setError(errorText(e)); }).finally(() => { if (alive) setLoadingSelection(false); });
    return () => { alive = false; };
  }, [initialCatalogId]);
  useEffect(() => {
    const query = customerName.trim();
    if (query.length < 2 || (linkedCustomer && sameCustomerName(linkedCustomer.name, query))) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<SalesPage<SalesCustomer>>(`/api/sales/customers?${new URLSearchParams({ q: query, pageSize: "8" })}`, { signal: controller.signal })
        .then(result => { setCustomerOptions(result.items); linkExactCustomer(query, result.items); })
        .catch(() => { /* Suggestions are optional; the name still works as a walk-in customer. */ });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [customerName, linkedCustomer]);
  function linkExactCustomer(value: string, options: SalesCustomer[]) {
    const match = options.filter(option => sameCustomerName(option.name, value));
    if (match.length !== 1) return false;
    const customer = match[0];
    setLinkedCustomer(customer);
    if (customer.paymentTerms) setPaymentTerms(current => current || customer.paymentTerms);
    return true;
  }
  function changeCustomerName(value: string) {
    setCustomerName(value); setDirty(true);
    if (!linkExactCustomer(value, customerOptions) && linkedCustomer && !sameCustomerName(linkedCustomer.name, value)) setLinkedCustomer(null);
  }
  const preview = useMemo(() => {
    try { return { totals: draftTotals(products, parsePercentInput(discount), parseBRLInput(shipping, "Frete") ?? 0), error: "" }; }
    catch (e) { return { totals: null, error: errorText(e) }; }
  }, [products, discount, shipping]);
  function close() { if (!busy && confirmDiscard(dirty)) onClose(); }
  function change(setter: (value: string) => void, value: string) { setter(value); setDirty(true); }
  function addProduct(product: Product) {
    if (products.some(item => item.productId === product.id)) return;
    if (products.length >= 200) { setError(`Cada ${documentLabel} comporta até 200 referências. Salve esta seleção antes de começar outro atendimento.`); return; }
    setProducts(old => [...old, draftProduct(product)]); setPage(Math.ceil((products.length + 1) / pageSize)); setDirty(true); setError("");
  }
  function updateProduct(product: DraftProduct) { setProducts(old => old.map(item => item.productId === product.productId ? product : item)); setDirty(true); }
  async function create() {
    if (busy || loadingSelection || !customerName.trim() || !products.length) return;
    setBusy(true); setError("");
    try {
      if (isOrder && (!preview.totals || preview.totals.missingColorCount || preview.totals.missingQuantityCount || preview.totals.missingPriceCount)) throw new Error("Complete cor, quantidade e preço de todos os itens antes de confirmar o pedido.");
      const input: Omit<CreateSalesDocumentInput, "requestId"> = { ...(isOrder ? { kind: "order" as const } : {}), customerName: customerName.trim(), ...(linkedCustomer && sameCustomerName(linkedCustomer.name, customerName) ? { customerName: linkedCustomer.name, customerId: linkedCustomer.id } : {}), title: title.trim(), lines: directLines(products), ...(!isOrder ? { validUntil } : {}), followUpOn, deliveryOn, paymentTerms, notes, discountBps: parsePercentInput(discount), shippingCents: parseBRLInput(shipping, "Frete") ?? 0 };
      const fingerprint = JSON.stringify(input);
      if (request.current.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      const body = JSON.stringify({ ...input, requestId: request.current.id });
      if (new TextEncoder().encode(body).byteLength > SALES_PROPOSAL_MAX_BODY_BYTES) throw new Error("Este documento excede o tamanho permitido para um envio. Reduza as observações ou divida as referências em outro atendimento. Sua seleção continua nesta tela.");
      const document = await api<SalesDocument>("/api/sales/documents", { method: "POST", body, signal: AbortSignal.timeout(120_000) });
      onDirtyChange?.(false); onCreated(document);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  const totals = preview.totals;
  const orderPending = isOrder && (!totals || !!(totals.missingColorCount + totals.missingQuantityCount + totals.missingPriceCount));
  if (importOpen) return <ProposalImport kind={kind} currentCustomerName={customerName} currentTitle={title} existingCount={products.length} onClose={() => setImportOpen(false)} onApply={result => {
    setProducts(result.products); setCustomerName(result.metadata.customerName); setTitle(result.metadata.title);
    setPage(1); setDirty(true); setError(""); setImportOpen(false);
    setImportNotice(`${result.fileName}: ${count(result.lineCount)} linhas aplicadas ${isOrder ? "ao pedido" : "à proposta"}. Confira os itens e clique em ${isOrder ? "Confirmar pedido" : "Salvar proposta"}.`);
  }}/>;
  return <Modal title={isOrder ? "Novo pedido" : "Nova proposta"} eyebrow="ATENDIMENTO COMERCIAL" onClose={close} wide><div className="sales-composer">
    <div className="sales-composer-scroll"><div className="sales-composer-intro"><span><FilePlus2 size={19}/></span><p>{isOrder ? "Digite o nome do cliente, revise peças, cores, quantidades e preços. Ao confirmar, o pedido entra no acompanhamento comercial." : "Identifique o cliente, escolha as peças e monte a proposta. O catálogo pode ser gerado depois."}</p></div>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="sales-proposal-file-actions"><div><strong>Já tem {isOrder ? "o pedido" : "a proposta"} em uma planilha?</strong><span>Traga referências, cores, quantidades e preços em Excel ou CSV.</span></div><div>{isOrder ? <a className="button secondary" href={`data:text/csv;charset=utf-8,${encodeURIComponent(proposalCsvTemplate("order"))}`} download="modelo_pedido_pln.csv"><Download size={16}/>Modelo CSV</a> : <a className="button secondary" href="/templates/modelo_proposta_pln.xlsx" download><Download size={16}/>Modelo Excel</a>}<button type="button" className="button secondary" disabled={busy || loadingSelection} onClick={() => setImportOpen(true)}><Upload size={16}/>Importar planilha</button></div></div>
      {importNotice && <p className="sales-proposal-import-notice" role="status">{importNotice}</p>}
      <div className="sales-composer-grid"><div className="sales-composer-main">
        <section className="sales-composer-section"><div className="sales-form-grid"><label>Nome do cliente <span aria-hidden="true">*</span><input autoFocus aria-label="Nome do cliente" value={customerName} onChange={e => changeCustomerName(e.target.value)} disabled={busy} maxLength={200} placeholder="Ex.: Tesoura de Ouro" required autoComplete="off" list="sales-customer-options"/><datalist id="sales-customer-options">{customerOptions.map(option => <option key={option.id} value={option.name}>{option.document || option.contactName || "Cliente cadastrado"}</option>)}</datalist><small className={linkedCustomer ? "sales-customer-linked" : undefined}>{linkedCustomer ? `Cliente cadastrado${linkedCustomer.document ? ` · ${linkedCustomer.document}` : ""}. ${isOrder ? "O pedido" : "A proposta"} fica no histórico dele.` : "Escolha um cliente da lista ou digite um nome para um atendimento avulso."}</small></label><label><span className="sales-field-caption">Título {isOrder ? "do pedido" : "da proposta"} <small>opcional</small></span><input value={title} onChange={e => change(setTitle, e.target.value)} disabled={busy} maxLength={200} placeholder="Ex.: Inverno 2027"/><small>Se vazio, usamos o nome do atendimento.</small></label></div></section>
        <section className="sales-composer-section" ref={itemsRef}><div className="sales-composer-section-heading"><div><span className="sales-step-number">01</span><h3>Peças {isOrder ? "do pedido" : "da proposta"}</h3></div><span>{count(products.length)} / 200 referências</span></div>
          <ProductPicker onSelect={addProduct} selectedIds={products.map(product => product.productId)} disabled={busy || loadingSelection}/>
          {loadingSelection ? <Loading label="Trazendo as peças para o atendimento…"/> : products.length ? <div className="sales-composer-products">{products.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(product => <DraftProductCard key={product.productId} product={product} disabled={busy} onChange={updateProduct} onRemove={() => { setProducts(old => old.filter(item => item.productId !== product.productId)); setDirty(true); }}/>) }<SalesPagination total={products.length} page={currentPage} pageSize={pageSize} busy={busy} onPage={next => { setPage(next); itemsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}/></div> : <div className="sales-composer-empty"><span><Shirt size={29} strokeWidth={1.2}/></span><strong>A próxima peça entra por aqui.</strong><p>Busque no acervo para ver a foto e preencher as cores, quantidades e preços.</p></div>}
        </section>
        <details className="sales-composer-conditions"><summary><SlidersHorizontal size={17}/><div><strong>Condições do atendimento</strong><span>{isOrder ? "Previsão de entrega" : `Validade ${shortDate(validUntil)}`}{paymentTerms ? ` · ${paymentTerms}` : " · pagamento, entrega e observações"}</span></div><ChevronDown size={17}/></summary><div className="sales-form-grid">{!isOrder && <label>Validade<input type="date" value={validUntil} onChange={e => change(setValidUntil, e.target.value)} disabled={busy}/></label>}<label>Próximo contato<input type="date" value={followUpOn} onChange={e => change(setFollowUpOn, e.target.value)} disabled={busy}/></label><label>Entrega prevista<input type="date" value={deliveryOn} onChange={e => change(setDeliveryOn, e.target.value)} disabled={busy}/></label><label>Condição de pagamento<input value={paymentTerms} onChange={e => change(setPaymentTerms, e.target.value)} disabled={busy} maxLength={500} placeholder="Ex.: 30 / 60 dias"/></label><label className="sales-span-2">Observações<textarea value={notes} onChange={e => change(setNotes, e.target.value)} disabled={busy} maxLength={2000} rows={2} placeholder={`Condições que acompanham ${isOrder ? "o pedido" : "a proposta"}`}/></label></div></details>
      </div><aside className="sales-composer-aside"><section className="sales-composer-summary"><p className="sales-eyebrow">{isOrder ? "RESUMO DO PEDIDO" : "RESUMO DA PROPOSTA"}</p><div className="sales-live-total"><span>Valor total</span><strong>{preview.error ? "Revisar valores" : totals?.totalCents == null ? "A calcular" : money(totals.totalCents)}</strong><small>{products.length ? `${count(totals?.knownQuantity || 0)} peças informadas · ${count(totals?.lineCount || 0)} ${totals?.lineCount === 1 ? "cor" : "cores"}` : "Adicione as primeiras peças"}</small></div><dl><div><dt>{totals?.subtotalCents == null ? "Itens com valor" : "Subtotal"}</dt><dd>{preview.error || !products.length ? "—" : totals?.subtotalCents == null && !totals?.knownSubtotalCents ? "A calcular" : money(totals?.subtotalCents ?? totals?.knownSubtotalCents ?? 0)}</dd></div><div><dt>Desconto</dt><dd>{totals?.discountCents == null ? "A calcular" : `− ${money(totals.discountCents)}`}</dd></div></dl><div className="sales-form-grid"><label>Desconto (%)<input inputMode="decimal" value={discount} onChange={e => change(setDiscount, e.target.value)} maxLength={7} disabled={busy}/></label><label>Frete (R$)<input inputMode="decimal" value={shipping} onChange={e => change(setShipping, e.target.value)} maxLength={24} disabled={busy}/></label></div>{preview.error ? <p className="sales-composer-value-error" role="status">{preview.error}</p> : totals && (totals.missingColorCount + totals.missingQuantityCount + totals.missingPriceCount > 0) ? <p className="sales-composer-pendency">{isOrder ? "Complete cor, quantidade e preço de todas as linhas para confirmar o pedido." : "Você pode salvar como rascunho e completar os valores depois."}</p> : <p className="sales-composer-pendency">O total acompanha as alterações de quantidade, preço, desconto e frete.</p>}</section><div className="sales-after-save"><BookOpen size={20}/><strong>{isOrder ? "Pedido pronto para acompanhar." : "Seu catálogo, na sequência."}</strong><p>{isOrder ? "Revise os valores antes de confirmar. Depois, acompanhe etapas e previsão de entrega. O pedido não gera cobrança ou recebível automaticamente." : "Após salvar, gere a apresentação com as referências, fotos, cores e quantidades deste atendimento."}</p><span>{isOrder ? "Pedido" : "Proposta"} <ArrowRight size={13}/> {isOrder ? "Acompanhamento" : "Catálogo"}</span></div></aside></div>
    </div><footer className="sales-composer-footer"><span>{dirty ? "Atendimento ainda não salvo" : "Preencha o cliente e selecione as peças"}</span><div><button type="button" className="button secondary" disabled={busy} onClick={close}>Cancelar</button><button type="button" className="button primary" disabled={busy || loadingSelection || !customerName.trim() || !products.length || !!preview.error || orderPending} onClick={() => void create()}>{busy ? <LoaderCircle size={16} className="spin"/> : <Save size={16}/>} {busy ? `Salvando ${documentLabel}…` : isOrder ? "Confirmar pedido" : "Salvar proposta"}</button></div></footer>
  </div></Modal>;
}
