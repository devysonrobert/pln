"use client";

import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock3, FileCheck2, FileCode2, FileText, Inbox, Info, LoaderCircle, Plus, RefreshCw, Search, Trash2, Upload, Wallet, X } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import { formatBRL, formatMoneyInput, parseBRLInput, salesToday } from "@/lib/sales-money";
import type { FinanceCommandResult, FinanceDirection, FinanceDocument, FinancePage, FinanceSummary, FinanceTitle } from "@/lib/finance-types";
import { FINANCE_LIMITS } from "@/lib/finance-types";
import { Modal } from "@/components/catalog/ui";

const ReceivablesWorkspace = lazy(() => import("../receivables/receivables-workspace"));
type Section = "legacy" | "receivable" | "payable" | "documents";
type DialogState = { kind: "create" } | { kind: "import" } | { kind: "settle"; title: FinanceTitle } | { kind: "cancel"; title: FinanceTitle } | { kind: "document"; document: FinanceDocument };
type Props = { onToast: (message: string) => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void; mode?: "finance" | "documents"; companyCnpj?: string; onOpenFiscal?: () => void };
const titles: Record<FinanceTitle["status"], string> = { open: "Em aberto", partial: "Baixa parcial", settled: "Liquidado", canceled: "Cancelado" };
const count = (value: number) => new Intl.NumberFormat("pt-BR").format(value);
const dateLabel = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.slice(8) + "/" + value.slice(5, 7) + "/" + value.slice(0, 4) : "A definir";

export default function FinanceWorkspace({ onToast, onBusyChange, onDirtyChange, mode = "finance", companyCnpj, onOpenFiscal }: Props) {
  const [section, setSection] = useState<Section>(mode === "documents" ? "documents" : "legacy");
  const [legacyBusy, setLegacyBusy] = useState(false);
  const [legacyDirty, setLegacyDirty] = useState(false);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("all");
  const [documentDirection, setDocumentDirection] = useState<FinanceDirection>("payable");
  const [page, setPage] = useState(1);
  const [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [rows, setRows] = useState<FinancePage<FinanceTitle> | null>(null);
  const [documents, setDocuments] = useState<FinancePage<FinanceDocument> | null>(null);
  const sourceController = useRef<AbortController | null>(null);
  const [openingSource, setOpeningSource] = useState<string | null>(null);
  const direction: FinanceDirection = section === "payable" ? "payable" : section === "documents" ? documentDirection : "receivable";
  const isPayable = direction === "payable";
  const editableDialog = !!dialog && !(dialog.kind === "document" && dialog.document.status === "confirmed");

  useEffect(() => { const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 350); return () => clearTimeout(timer); }, [query]);
  useEffect(() => { onBusyChange?.(legacyBusy || mutationBusy); }, [legacyBusy, mutationBusy, onBusyChange]);
  useEffect(() => { onDirtyChange?.(legacyDirty || editableDialog); }, [legacyDirty, editableDialog, onDirtyChange]);
  useEffect(() => () => { sourceController.current?.abort(); onBusyChange?.(false); onDirtyChange?.(false); }, [onBusyChange, onDirtyChange]);
  useEffect(() => {
    if (section === "legacy") return;
    const controller = new AbortController();
    setLoading(true); setError(""); setRows(null); setDocuments(null); setSummary(null);
    const params = new URLSearchParams({ direction, q: search, month, status, page: String(page), pageSize: "25" });
    if (companyCnpj) params.set("companyCnpj", companyCnpj);
    const load = async () => {
      try {
        if (section === "documents") {
          const result = await api<FinancePage<FinanceDocument>>("/api/finance?section=documents&" + params, { signal: controller.signal });
          if (!controller.signal.aborted) setDocuments(result);
        } else {
          const [result, totals] = await Promise.all([
            api<FinancePage<FinanceTitle>>("/api/finance?section=titles&" + params, { signal: controller.signal }),
            api<FinanceSummary>("/api/finance?section=summary&" + params, { signal: controller.signal }),
          ]);
          if (!controller.signal.aborted) { setRows(result); setSummary(totals); }
        }
      } catch (failure) { if (!controller.signal.aborted) setError(errorText(failure)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    };
    void load();
    return () => controller.abort();
  }, [section, direction, search, month, status, page, generation, companyCnpj]);

  function navigate(next: Section) {
    if (legacyBusy || mutationBusy) { onToast("Aguarde a operação em andamento."); return; }
    if (legacyDirty && !window.confirm("Há uma importação em revisão. Deseja fechar a revisão e mudar de seção?")) return;
    sourceController.current?.abort(); setOpeningSource(null);
    setSection(next); setDialog(null); setStatus("all"); setPage(1); setQuery(""); setSearch(""); setMonth(""); setError("");
  }
  function saved(message: string, document?: FinanceDocument) {
    onToast(message); setPage(1); setGeneration(value => value + 1);
    if (document) { if (mode === "documents") { setDocumentDirection(document.direction); setSection("documents"); setStatus("all"); setMonth(""); setQuery(""); setSearch(""); } setPage(1); setDialog({ kind: "document", document }); }
    else setDialog(null);
  }
  async function openSourceDocument(id: string) {
    sourceController.current?.abort();
    const controller = new AbortController(); sourceController.current = controller; setOpeningSource(id);
    try { const result = await api<{ document: FinanceDocument }>("/api/finance?section=documents&id=" + encodeURIComponent(id) + (companyCnpj ? "&companyCnpj=" + encodeURIComponent(companyCnpj) : ""), { signal: controller.signal }); if (!controller.signal.aborted) setDialog({ kind: "document", document: result.document }); }
    catch (failure) { if (!controller.signal.aborted) onToast(errorText(failure)); }
    finally { if (sourceController.current === controller) { sourceController.current = null; setOpeningSource(null); } }
  }
  const dataPage = section === "documents" ? documents : rows;

  return <div className="fin-workspace">
    {mode === "finance" && <nav className="fin-navigation" aria-label="Áreas do financeiro">
      {([{ id: "legacy", label: "Carteira simples", icon: Wallet }, { id: "receivable", label: "A receber", icon: FileCheck2 }, { id: "payable", label: "A pagar", icon: CalendarDays }] as const).map(item => <button type="button" key={item.id} className={section === item.id ? "active" : ""} aria-current={section === item.id ? "page" : undefined} onClick={() => navigate(item.id)}><item.icon size={18}/>{item.label}</button>)}
    </nav>}
    {section === "legacy" ? <><p className="fin-context-note">Carteira simples alimentada pela base e pela seleção de notas que você importa. Os novos lançamentos ficam em A receber e A pagar.</p><Suspense fallback={<div className="fin-loading" role="status"><LoaderCircle className="spin" size={20}/>Abrindo carteira simples…</div>}><ReceivablesWorkspace onToast={onToast} onBusyChange={setLegacyBusy} onDirtyChange={setLegacyDirty}/></Suspense></> : <>
      <header className="fin-section-header"><div><h2>{section === "documents" ? "Notas de entrada e saída" : isPayable ? "Contas a pagar" : "Contas a receber"}</h2><p>{section === "documents" ? "Consulte os documentos por empresa e confira sua integração com o financeiro." : isPayable ? "Fornecedores, despesas e pagamentos organizados por vencimento." : "Recebíveis do faturamento e lançamentos manuais da operação."}</p></div><div className="fin-actions"><button className="button secondary" type="button" disabled={loading || mutationBusy} onClick={() => setGeneration(value => value + 1)} aria-label={section === "documents" ? "Atualizar documentos fiscais" : "Atualizar financeiro"}><RefreshCw size={16} className={loading ? "spin" : ""}/><span>Atualizar</span></button>{mode === "documents" ? <button className="button secondary" type="button" disabled={mutationBusy} onClick={() => setDialog({ kind: "import" })}><Upload size={16}/>Importar XML</button> : onOpenFiscal && <button className="button secondary" type="button" onClick={onOpenFiscal}><FileText size={16}/>Abrir Fiscal</button>}{section !== "documents" && <button className="button primary" type="button" onClick={() => setDialog({ kind: "create" })}><Plus size={17}/>{isPayable ? "Nova conta a pagar" : "Novo recebível"}</button>}</div></header>
      {section === "receivable" && <p className="fin-context-note"><Info size={15}/>Esta visão acompanha os novos lançamentos. A carteira simples importada mantém seu painel próprio, sem soma automática entre as duas bases.</p>}
      <section className="fin-panel fin-filters" aria-label={section === "documents" ? "Filtros de notas fiscais" : "Filtros financeiros"}><label className="fin-search"><Search size={18}/><span className="sr-only">Buscar pessoa, documento ou observação</span><input type="search" maxLength={160} value={query} placeholder={section === "documents" ? "Buscar nota, empresa ou fornecedor…" : "Buscar cliente, fornecedor ou observação…"} onChange={event => setQuery(event.target.value)}/>{query && <button type="button" aria-label="Limpar busca" onClick={() => setQuery("")}><X size={15}/></button>}</label><label><span>{section === "documents" ? "Mês de emissão" : "Mês de vencimento"}</span><input type="month" value={month} onChange={event => { setMonth(event.target.value); setPage(1); }}/></label>{section === "documents" && <label><span>Tipo de nota</span><select value={documentDirection} onChange={event => { setDocumentDirection(event.target.value as FinanceDirection); setPage(1); }}><option value="payable">Notas de entrada</option><option value="receivable">Notas de saída</option></select></label>}<label><span>Situação</span><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">Todas as situações</option>{section === "documents" ? <><option value="draft">A conferir</option><option value="confirmed">Parcelas geradas</option></> : <><option value="outstanding">Com saldo em aberto</option><option value="open">Em aberto</option><option value="partial">Baixa parcial</option><option value="settled">Liquidado</option><option value="canceled">Cancelado</option></>}</select></label>{(month || status !== "all" || query) && <button type="button" className="fin-text-button" onClick={() => { setMonth(""); setStatus("all"); setQuery(""); setPage(1); }}>Limpar filtros</button>}</section>
      {error && <div className="fin-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível carregar esta consulta.</strong><p>{error}</p></div><button className="button secondary" type="button" onClick={() => setGeneration(value => value + 1)}>Tentar novamente</button></div>}
      {loading ? <div className="fin-panel fin-loading" role="status"><LoaderCircle size={21} className="spin"/>{section === "documents" ? "Buscando documentos…" : "Atualizando lançamentos…"}</div> : !error && <>
        {summary && summary.titleCount > 0 && <div className="fin-summary"><Metric title="Saldo em aberto" value={formatBRL(summary.openCents)} subtitle="Saldo dos títulos desta consulta" icon={<Wallet size={19}/>}/><Metric title="Vencidos" value={formatBRL(summary.overdueCents)} subtitle={"Antes de " + dateLabel(summary.asOfDate)} icon={<Clock3 size={19}/>} tone={summary.overdueCents ? "attention" : ""}/><Metric title={isPayable ? "Pagamentos registrados" : "Recebimentos registrados"} value={formatBRL(summary.settledCents)} subtitle="Baixas dos títulos selecionados" icon={<CheckCircle2 size={19}/>}/><Metric title="Títulos" value={count(summary.titleCount)} subtitle="Conforme os filtros acima" icon={<FileText size={19}/>}/></div>}
        {dataPage && dataPage.total === 0 ? <section className="fin-panel fin-empty"><span><Inbox size={30} strokeWidth={1.3}/></span><h3>{query || month || status !== "all" ? "Nenhum resultado para estes filtros" : section === "documents" ? "Suas notas fiscais começam aqui" : isPayable ? "Organize os próximos pagamentos" : "Nenhum lançamento operacional em A receber"}</h3><p>{query || month || status !== "all" ? "Ajuste a busca, o período ou a situação." : section === "documents" ? "Importe uma NF-e de entrada ou saída para conferir o documento e suas parcelas." : isPayable ? "Cadastre uma despesa ou importe a nota do fornecedor." : "A carteira importada do Systêxtil fica em Carteira simples, com data de posição própria, e não é somada aqui. Novos recebíveis entram pelo XML do faturamento ou por cadastro manual."}</p>{!query && !month && status === "all" && <div className="fin-empty-actions">{mode === "finance" && section === "receivable" && <button className="button primary" type="button" onClick={() => navigate("legacy")}><Wallet size={16}/>Ver carteira importada</button>}<button className="button secondary" type="button" onClick={() => setDialog({ kind: section === "documents" ? "import" : "create" })}>{section === "documents" ? "Importar primeiro XML" : "Adicionar lançamento"}</button></div>}</section> : <section className="fin-panel">
          <div className="fin-table-heading"><h3>{section === "documents" ? "Documentos registrados" : "Lançamentos"}</h3><span>{count(dataPage?.total || 0)} registro(s)</span></div>
          <div className="fin-table-scroll">{section === "documents" ? <table className="fin-table"><thead><tr><th>Nota / empresa</th><th>{isPayable ? "Fornecedor" : "Cliente"}</th><th>Emissão</th><th className="fin-numeric">Valor da nota</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>{documents?.items.map(document => <tr key={document.id}><td><strong>{"NF " + document.number + " · série " + document.series}</strong><small>{document.companyName || document.companyCnpj}</small></td><td>{document.counterpartyName}<small>{document.counterpartyCnpj}</small></td><td>{dateLabel(document.issuedOn)}</td><td className="fin-numeric">{formatBRL(document.totalCents)}</td><td><span className={"fin-badge " + (document.status === "draft" ? "warning" : "settled")}>{document.status === "draft" ? "A conferir" : "Parcelas geradas"}</span>{document.status === "confirmed" && <small>{document.titleCount} título(s)</small>}</td><td><button type="button" className="button secondary small" onClick={() => setDialog({ kind: "document", document })}>{document.status === "draft" ? "Conferir parcelas" : "Ver nota"}</button></td></tr>)}</tbody></table> : <table className="fin-table"><thead><tr><th>{isPayable ? "Fornecedor / despesa" : "Cliente / recebível"}</th><th>Vencimento</th><th className="fin-numeric">Valor</th><th className="fin-numeric">Baixado</th><th className="fin-numeric">Saldo</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>{rows?.items.map(title => <tr key={title.id}><td><strong>{title.counterpartyName}</strong><small>{[title.economicGroup !== title.counterpartyName ? title.economicGroup : "", title.source === "imported_xml" ? "NF-e · parcela " + title.installmentNumber : "Lançamento manual"].filter(Boolean).join(" · ")}</small>{title.notes && <small className="fin-row-notes" title={title.notes}>{title.notes}</small>}</td><td className={title.balanceCents > 0 && title.status !== "canceled" && title.dueOn < salesToday() ? "fin-overdue" : ""}>{dateLabel(title.dueOn)}</td><td className="fin-numeric">{formatBRL(title.amountCents)}</td><td className="fin-numeric">{formatBRL(title.settledCents)}</td><td className="fin-numeric"><strong>{title.status === "canceled" ? "—" : formatBRL(title.balanceCents)}</strong></td><td><span className={"fin-badge " + title.status}>{titles[title.status]}</span></td><td><div className="fin-row-actions">{title.documentId && <button type="button" className="button secondary small" disabled={openingSource === title.documentId} onClick={() => void openSourceDocument(title.documentId!)}>{openingSource === title.documentId ? <LoaderCircle size={14} className="spin"/> : <FileText size={14}/>}Ver NF-e</button>}{(title.status === "open" || title.status === "partial") && <button type="button" className="button secondary small" onClick={() => setDialog({ kind: "settle", title })}>{isPayable ? "Registrar pagamento" : "Registrar recebimento"}</button>}{(title.status === "open" || title.status === "partial") && <button type="button" className="fin-icon-button" aria-label={"Cancelar saldo de " + title.counterpartyName} onClick={() => setDialog({ kind: "cancel", title })}><X size={16}/></button>}</div></td></tr>)}</tbody></table>}</div>
          {dataPage && <div className="fin-pagination"><span>{count((dataPage.page - 1) * dataPage.pageSize + (dataPage.items.length ? 1 : 0))}–{count(Math.min(dataPage.page * dataPage.pageSize, dataPage.total))} de {count(dataPage.total)}</span><div><button type="button" className="button secondary small" disabled={page <= 1} onClick={() => setPage(value => value - 1)}><ChevronLeft size={15}/>Anterior</button><span>{page} / {Math.max(1, Math.ceil(dataPage.total / dataPage.pageSize))}</span><button type="button" className="button secondary small" disabled={page * dataPage.pageSize >= dataPage.total} onClick={() => setPage(value => value + 1)}>Próxima<ChevronRight size={15}/></button></div></div>}
        </section>}
      </>}
    </>}
    {dialog?.kind === "create" && <TitleForm direction={direction} onClose={() => setDialog(null)} onBusy={setMutationBusy} onSaved={() => saved(isPayable ? "Conta a pagar cadastrada." : "Recebível cadastrado.")}/>}
    {dialog?.kind === "settle" && <SettlementForm title={dialog.title} onClose={() => setDialog(null)} onBusy={setMutationBusy} onSaved={() => saved("Baixa registrada. O saldo foi atualizado.")}/>}
    {dialog?.kind === "cancel" && <CancelForm title={dialog.title} onClose={() => setDialog(null)} onBusy={setMutationBusy} onSaved={() => saved("Título cancelado. O histórico foi preservado.")}/>}
    {dialog?.kind === "import" && <XmlImport defaultDirection={direction} defaultCompanyCnpj={companyCnpj} onClose={() => setDialog(null)} onBusy={setMutationBusy} onSaved={document => saved(document.status === "confirmed" ? "NF-e localizada. Os títulos vinculados foram preservados." : "NF-e registrada. Confira as parcelas para integrar ao financeiro.", document)}/>}
    {dialog?.kind === "document" && <DocumentReview key={dialog.document.id + ":" + dialog.document.revision} document={dialog.document} onClose={() => setDialog(null)} onBusy={setMutationBusy} onSaved={document => saved("Parcelas confirmadas e títulos gerados.", document)}/>}
  </div>;
}

function Metric({ title, value, subtitle, icon, tone = "" }: { title: string; value: string; subtitle: string; icon: ReactNode; tone?: string }) {
  return <section className={"fin-metric " + tone}><div><span>{title}</span>{icon}</div><strong>{value}</strong><small>{subtitle}</small></section>;
}
function useMutation(onBusy: (busy: boolean) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const key = useRef({ payload: "", id: "" });
  useEffect(() => { onBusy(busy); }, [busy, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);
  async function send(payload: Record<string, unknown>, done: (result: FinanceCommandResult) => void) {
    if (lock.current) return;
    const fingerprint = JSON.stringify(payload);
    if (key.current.payload !== fingerprint) key.current = { payload: fingerprint, id: crypto.randomUUID() };
    lock.current = true; setBusy(true); setError("");
    try { done(await api<FinanceCommandResult>("/api/finance", { method: "POST", body: JSON.stringify({ ...payload, requestId: key.current.id }) })); }
    catch (failure) { setError(errorText(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return { busy, error, setError, send };
}
function FormError({ value }: { value: string }) { return value ? <div className="fin-error compact" role="alert"><AlertCircle size={17}/><span>{value}</span></div> : null; }
function SaveButton({ busy, children, disabled = false }: { busy: boolean; children: ReactNode; disabled?: boolean }) { return <button type="submit" className="button primary" disabled={busy || disabled}>{busy && <LoaderCircle size={16} className="spin"/>}{busy ? "Salvando…" : children}</button>; }

function TitleForm({ direction, onClose, onBusy, onSaved }: { direction: FinanceDirection; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: () => void }) {
  const payable = direction === "payable";
  const mutation = useMutation(onBusy);
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [amount, setAmount] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [notes, setNotes] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const amountCents = parseBRLInput(amount);
      if (amountCents === null || amountCents <= 0) throw new Error("Informe um valor maior que zero.");
      await mutation.send({ action: "create_title", direction, counterpartyName: name, economicGroup: group, dueOn, amountCents, notes }, onSaved);
    } catch (failure) { mutation.setError(errorText(failure)); }
  }
  function closeForm() { if ((name.trim() || group.trim() || amount.trim() || dueOn || notes.trim()) && !window.confirm("Descartar as alterações deste formulário e fechar?")) return; onClose(); }
  return <Modal title={payable ? "Nova conta a pagar" : "Novo recebível"} eyebrow="LANÇAMENTO MANUAL" onClose={closeForm} closeDisabled={mutation.busy}><form onSubmit={submit}><fieldset className="fin-form fin-fieldset" disabled={mutation.busy}><FormError value={mutation.error}/><label><span>{payable ? "Fornecedor ou favorecido" : "Cliente / razão social"}</span><input autoFocus required maxLength={200} value={name} onChange={event => setName(event.target.value)} placeholder={payable ? "Nome do fornecedor" : "Nome do cliente"}/></label>{!payable && <label><span>Grupo econômico <small>opcional</small></span><input maxLength={200} value={group} onChange={event => setGroup(event.target.value)} placeholder="Em branco, será usado o nome do cliente"/></label>}<div className="fin-form-grid"><label><span>Valor (R$)</span><input required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="0,00"/></label><label><span>Vencimento</span><input required type="date" value={dueOn} onChange={event => setDueOn(event.target.value)}/></label></div><label><span>Descrição / observação <small>opcional</small></span><textarea maxLength={2000} rows={3} value={notes} onChange={event => setNotes(event.target.value)} placeholder="Identifique a despesa ou o recebível."/></label></fieldset><div className="fin-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={closeForm}>Voltar</button><SaveButton busy={mutation.busy}>Salvar lançamento</SaveButton></div></form></Modal>;
}

function SettlementForm({ title, onClose, onBusy, onSaved }: { title: FinanceTitle; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: () => void }) {
  const mutation = useMutation(onBusy);
  const [amount, setAmount] = useState(formatMoneyInput(title.balanceCents));
  const [settledOn, setSettledOn] = useState(salesToday());
  const [notes, setNotes] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const amountCents = parseBRLInput(amount);
      if (amountCents === null || amountCents <= 0 || amountCents > title.balanceCents) throw new Error("Informe um valor positivo de até " + formatBRL(title.balanceCents) + ".");
      await mutation.send({ action: "settle_title", id: title.id, expectedRevision: title.revision, amountCents, settledOn, notes }, onSaved);
    } catch (failure) { mutation.setError(errorText(failure)); }
  }
  function closeForm() { if ((amount !== formatMoneyInput(title.balanceCents) || settledOn !== salesToday() || notes.trim()) && !window.confirm("Descartar as alterações deste formulário e fechar?")) return; onClose(); }
  return <Modal title={title.direction === "payable" ? "Registrar pagamento" : "Registrar recebimento"} eyebrow="BAIXA FINANCEIRA" onClose={closeForm} closeDisabled={mutation.busy}><form onSubmit={submit}><fieldset className="fin-form fin-fieldset" disabled={mutation.busy}><FormError value={mutation.error}/><div className="fin-document-summary"><strong>{title.counterpartyName}</strong><span>{"Vencimento " + dateLabel(title.dueOn)}</span><b>{"Saldo " + formatBRL(title.balanceCents)}</b></div><div className="fin-form-grid"><label><span>Valor da baixa (R$)</span><input required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/></label><label><span>Data da baixa</span><input required type="date" max={salesToday()} value={settledOn} onChange={event => setSettledOn(event.target.value)}/></label></div><label><span>Observação <small>opcional</small></span><textarea maxLength={2000} rows={3} value={notes} onChange={event => setNotes(event.target.value)}/></label><p className="fin-form-help">Informe o valor efetivamente pago ou recebido. Um valor menor mantém o saldo restante em aberto.</p></fieldset><div className="fin-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={closeForm}>Voltar</button><SaveButton busy={mutation.busy}>Confirmar baixa</SaveButton></div></form></Modal>;
}

function CancelForm({ title, onClose, onBusy, onSaved }: { title: FinanceTitle; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: () => void }) {
  const mutation = useMutation(onBusy);
  const [reason, setReason] = useState("");
  function closeForm() { if ((reason.trim()) && !window.confirm("Descartar as alterações deste formulário e fechar?")) return; onClose(); }
  return <Modal title="Cancelar lançamento" eyebrow="HISTÓRICO FINANCEIRO" onClose={closeForm} closeDisabled={mutation.busy}><form onSubmit={event => { event.preventDefault(); void mutation.send({ action: "cancel_title", id: title.id, expectedRevision: title.revision, reason }, onSaved); }}><fieldset className="fin-form fin-fieldset" disabled={mutation.busy}><FormError value={mutation.error}/><p><strong>{title.counterpartyName}</strong> · {formatBRL(title.amountCents)}</p><p>O saldo restante de {formatBRL(title.balanceCents)} será cancelado. As baixas já registradas e o histórico serão preservados.</p><label><span>Motivo do cancelamento</span><textarea required minLength={3} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} rows={3}/></label></fieldset><div className="fin-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={closeForm}>Voltar</button><SaveButton busy={mutation.busy}>Cancelar lançamento</SaveButton></div></form></Modal>;
}

function XmlImport({ defaultDirection, defaultCompanyCnpj = "", onClose, onBusy, onSaved }: { defaultDirection: FinanceDirection; defaultCompanyCnpj?: string; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: (document: FinanceDocument) => void }) {
  const mutation = useMutation(onBusy);
  const [direction, setDirection] = useState<FinanceDirection>(defaultDirection);
  const [companyCnpj, setCompanyCnpj] = useState(defaultCompanyCnpj);
  const [file, setFile] = useState<File | null>(null);
  const reading = useRef(false);
  const [readingFile, setReadingFile] = useState(false);
  useEffect(() => { onBusy(readingFile || mutation.busy); }, [readingFile, mutation.busy, onBusy]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (reading.current || mutation.busy) return;
    if (!file) { mutation.setError("Selecione o XML completo da NF-e."); return; }
    if (file.size > FINANCE_LIMITS.xmlBytes) { mutation.setError("O XML deve ter no máximo 1 MiB."); return; }
    reading.current = true; setReadingFile(true); mutation.setError("");
    try {
      const xml = await file.text();
      await mutation.send({ action: "import_xml", xml, companyCnpj, direction }, result => { if ("document" in result) onSaved(result.document); });
    } catch (failure) { mutation.setError(errorText(failure)); }
    finally { reading.current = false; setReadingFile(false); }
  }
  function closeForm() { if ((file || companyCnpj.trim() !== defaultCompanyCnpj || direction !== defaultDirection) && !window.confirm("Descartar as alterações deste formulário e fechar?")) return; onClose(); }
  return <Modal title="Importar nota fiscal" eyebrow="XML DA NF-e" onClose={closeForm} closeDisabled={mutation.busy || readingFile}><form onSubmit={submit}><fieldset className="fin-form fin-fieldset" disabled={mutation.busy || readingFile}><FormError value={mutation.error}/><fieldset className="fin-direction"><legend>Qual é a operação?</legend><label className={direction === "payable" ? "selected" : ""}><input type="radio" name="xml-direction" checked={direction === "payable"} onChange={() => setDirection("payable")}/><span><strong>Nota de entrada</strong><small>Fornecedor · contas a pagar</small></span></label><label className={direction === "receivable" ? "selected" : ""}><input type="radio" name="xml-direction" checked={direction === "receivable"} onChange={() => setDirection("receivable")}/><span><strong>Nota de saída</strong><small>Faturamento · contas a receber</small></span></label></fieldset><label><span>CNPJ da sua empresa</span><input required maxLength={20} autoComplete="off" readOnly={!!defaultCompanyCnpj} value={companyCnpj} onChange={event => setCompanyCnpj(event.target.value.toUpperCase())} placeholder="CNPJ da empresa PLN nesta operação"/><small>{defaultCompanyCnpj ? "Empresa selecionada no módulo Fiscal. Para usar outro CNPJ, altere o seletor antes de importar." : "Usado para conferir se a nota pertence à empresa informada."}</small></label><label className="fin-file-input"><FileCode2 size={28} strokeWidth={1.4}/><strong>{file ? file.name : "Selecione o arquivo XML"}</strong><span>NF-e completa com protocolo de autorização · até 1 MiB</span><input required type="file" accept=".xml,application/xml,text/xml" onChange={event => { setFile(event.target.files?.[0] || null); mutation.setError(""); }}/></label><div className="fin-note"><Info size={17}/><span>A nota será registrada no Fiscal. Confira se a operação gera uma obrigação financeira e revise as parcelas antes de criar contas a pagar ou a receber.</span></div><p className="fin-form-help">O sistema confere a estrutura do XML fornecido. Esta importação não consulta a situação atual nem valida a assinatura na SEFAZ.</p></fieldset><div className="fin-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy || readingFile} onClick={closeForm}>Voltar</button><SaveButton busy={mutation.busy || readingFile} disabled={!file}>Importar nota</SaveButton></div></form></Modal>;
}

function DocumentReview({ document, onClose, onBusy, onSaved }: { document: FinanceDocument; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: (document: FinanceDocument) => void }) {
  const mutation = useMutation(onBusy);
  const confirmed = document.status === "confirmed";
  const [installments, setInstallments] = useState(() => (document.installments.length ? document.installments : [{ number: "001", dueOn: "", amountCents: document.totalCents }]).map((item, index) => ({ key: String(index), number: item.number, dueOn: item.dueOn || "", amount: formatMoneyInput(item.amountCents) })));
  const [group, setGroup] = useState(document.economicGroup);
  const [notes, setNotes] = useState(document.notes);
  const [differenceAcknowledged, setDifferenceAcknowledged] = useState(false);
  const initialReview = useRef(JSON.stringify({ installments, group, notes }));
  function closeReview() { if (!confirmed && JSON.stringify({ installments, group, notes }) !== initialReview.current && !window.confirm("Descartar as alterações nas parcelas e fechar a revisão? A nota continua salva para conferência.")) return; onClose(); }
  function patch(index: number, field: "number" | "dueOn" | "amount", value: string) { setDifferenceAcknowledged(false); setInstallments(current => current.map((item, position) => position === index ? { ...item, [field]: value } : item)); }
  let sum: number | null = 0;
  try { const parsed = installments.map(item => parseBRLInput(item.amount)); if (parsed.some(value => value === null)) sum = null; else { const exact = parsed.reduce<bigint>((total, value) => total + BigInt(value!), 0n); sum = exact <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(exact) : null; } } catch { sum = null; }
  const difference = sum !== null && sum >= 0 && sum <= document.totalCents ? document.totalCents - sum : null;
  const complete = sum !== null && sum > 0 && sum <= document.totalCents && (sum === document.totalCents || (differenceAcknowledged && notes.trim().length >= 3)) && installments.length > 0 && new Set(installments.map(item => item.number.trim())).size === installments.length && installments.every(item => item.number.trim() && item.dueOn && item.amount.trim());
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const values = installments.map(item => { const amountCents = parseBRLInput(item.amount); if (!amountCents) throw new Error("Todas as parcelas precisam de um valor maior que zero."); return { number: item.number, dueOn: item.dueOn, amountCents }; });
      await mutation.send({ action: "confirm_document", id: document.id, expectedRevision: document.revision, installments: values, economicGroup: group, notes, acknowledgeDifference: differenceAcknowledged }, result => { if ("document" in result) onSaved(result.document); });
    } catch (failure) { mutation.setError(errorText(failure)); }
  }
  return <Modal title={"NF " + document.number + " · série " + document.series} eyebrow={document.direction === "payable" ? "ENTRADA · CONTAS A PAGAR" : "FATURAMENTO · CONTAS A RECEBER"} wide onClose={closeReview} closeDisabled={mutation.busy}><form onSubmit={submit}><fieldset className="fin-form fin-fieldset" disabled={mutation.busy}><FormError value={mutation.error}/><div className="fin-invoice-heading"><div><strong>{document.counterpartyName}</strong><span>{document.counterpartyCnpj}</span><small>{"Sua empresa: " + (document.companyName || document.companyCnpj)}</small></div><div><span>{"Emitida em " + dateLabel(document.issuedOn)}</span><b>{formatBRL(document.totalCents)}</b></div></div><details className="fin-invoice-details"><summary>Identificação da NF-e</summary><dl><dt>Chave de acesso</dt><dd>{document.nfKey}</dd><dt>Protocolo informado no XML</dt><dd>{document.authorization.protocol}</dd></dl><p>XML fornecido pelo usuário. Assinatura e situação atual na SEFAZ não verificadas nesta importação.</p></details>{document.warnings.length > 0 && <div className="fin-note"><Info size={17}/><div>{document.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div></div>}{confirmed ? <div className="fin-success"><CheckCircle2 size={20}/><div><strong>{document.titleCount} título(s) gerado(s)</strong><p>{"Acompanhe os saldos e as baixas em " + (document.direction === "payable" ? "A pagar." : "A receber.")}</p></div></div> : <p className="fin-form-help">Confira os vencimentos e os valores. Informe apenas o valor que deverá ser pago ou recebido. Se as parcelas somarem menos que a nota, explique e confirme a diferença. O sistema não presume prazos nem classifica a diferença como paga.</p>}
      <div className="fin-installments"><div className="fin-installment-header"><span>Parcela</span><span>Vencimento</span><span>Valor (R$)</span><span/></div>{installments.map((item, index) => <div className="fin-installment-row" key={item.key}><label><span className="sr-only">Número da parcela {index + 1}</span><input required readOnly={confirmed} maxLength={40} value={item.number} onChange={event => patch(index, "number", event.target.value)}/></label><label><span className="sr-only">Vencimento da parcela {index + 1}</span><input required readOnly={confirmed} type="date" value={item.dueOn} onChange={event => patch(index, "dueOn", event.target.value)}/></label><label><span className="sr-only">Valor da parcela {index + 1}</span><input required readOnly={confirmed} inputMode="decimal" value={item.amount} onChange={event => patch(index, "amount", event.target.value)}/></label>{!confirmed && <button type="button" className="fin-icon-button" disabled={installments.length === 1} aria-label={"Remover parcela " + (index + 1)} onClick={() => { setDifferenceAcknowledged(false); setInstallments(current => current.filter((_, position) => position !== index)); }}><Trash2 size={16}/></button>}</div>)}</div><div className="fin-installment-footer">{!confirmed && <button type="button" className="fin-text-button" disabled={installments.length >= FINANCE_LIMITS.installments} onClick={() => { setDifferenceAcknowledged(false); setInstallments(current => { let number = current.length + 1; while (current.some(item => item.number === String(number).padStart(3, "0"))) number++; return [...current, { key: crypto.randomUUID(), number: String(number).padStart(3, "0"), dueOn: "", amount: "" }]; }); }}><Plus size={16}/>Adicionar parcela</button>}<span className={sum === document.totalCents ? "" : "fin-overdue"}>Total das parcelas <strong>{sum === null ? "A definir" : formatBRL(sum)}</strong></span></div>{difference !== null && difference > 0 && <div className="fin-note"><Info size={17}/><div><strong>{formatBRL(difference)} da nota fora do agendamento.</strong><p>Esse valor não será classificado automaticamente como pago ou recebido.</p>{!confirmed && <label className="fin-check"><input type="checkbox" checked={differenceAcknowledged} onChange={event => setDifferenceAcknowledged(event.target.checked)}/><span>Conferi o saldo e confirmo somente as parcelas informadas.</span></label>}</div></div>}{confirmed && document.notes && <p className="fin-form-help"><strong>Observação:</strong> {document.notes}</p>}{!confirmed && <><label><span>Grupo econômico <small>opcional</small></span><input maxLength={200} value={group} onChange={event => setGroup(event.target.value)} placeholder="Em branco, será usado o nome da contraparte"/></label><label><span>{difference ? "Motivo da diferença" : "Observação"} {!difference && <small>opcional</small>}</span><textarea required={!!difference} minLength={difference ? 3 : undefined} maxLength={2000} rows={2} value={notes} onChange={event => setNotes(event.target.value)}/></label></>}</fieldset><div className="fin-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={closeReview}>{confirmed ? "Fechar" : "Conferir depois"}</button>{!confirmed && <SaveButton busy={mutation.busy} disabled={!complete}><Check size={16}/>{document.direction === "payable" ? "Gerar contas a pagar" : "Gerar contas a receber"}</SaveButton>}</div></form></Modal>;
}
