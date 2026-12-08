"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Archive, Calculator, Building2, Check, ChevronRight, FileText, FlaskConical, Info, KeyRound, LoaderCircle, LockKeyhole, Pencil, Plus, RefreshCw, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import { FISCAL_STATES, type FiscalCompany, type FiscalCompanyCommand, type FiscalCompanyCommandResult, type FiscalCompaniesResult, type FiscalState } from "@/lib/fiscal-types";
import { Modal } from "@/components/catalog/ui";
import FinanceWorkspace from "@/components/finance/finance-workspace";
import FiscalDistribution from "./fiscal-distribution";
import FiscalBillingSandbox from "@/components/fiscal/fiscal-billing-sandbox";
import FiscalPlnPresets from "@/components/fiscal/fiscal-pln-presets";
import FiscalPlannerHistory from "@/components/fiscal/fiscal-planner-history";
import FiscalCertificateDialog from "@/components/fiscal/fiscal-certificate-dialog";
import FiscalSefazDialog from "@/components/fiscal/fiscal-sefaz-dialog";
import FiscalTaxMonth from "@/components/fiscal/fiscal-tax-month";

type Props = { onToast: (message: string) => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void };
type DialogState = { kind: "edit"; company: FiscalCompany | null } | { kind: "archive"; company: FiscalCompany } | { kind: "requirements"; company?: FiscalCompany } | { kind: "certificate"; company: FiscalCompany } | { kind: "sefaz"; company: FiscalCompany };
type WithoutRequest<T> = T extends unknown ? Omit<T, "requestId"> : never;
type Command = WithoutRequest<FiscalCompanyCommand>;
const normalizeSearch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
const normalizeCnpj = (value: string) => value.toUpperCase().replace(/[.\-/\s]/g, "");
function cnpjLabel(value: string) {
  const normalized = normalizeCnpj(value);
  return /^[A-Z0-9]{12}[0-9]{2}$/.test(normalized) ? normalized.replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})([0-9]{2})$/, "$1.$2.$3/$4-$5") : value.toUpperCase();
}

export default function FiscalWorkspace({ onToast, onBusyChange, onDirtyChange }: Props) {
  const [tab, setTab] = useState<"documents" | "taxes" | "companies" | "billing-test" | "pln-presets" | "planner-history" | "vault">("documents");
  const [selectedCnpj, setSelectedCnpj] = useState("");
  const [companies, setCompanies] = useState<FiscalCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [query, setQuery] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [companyDirty, setCompanyDirty] = useState(false);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [documentDirty, setDocumentDirty] = useState(false);
  const [billingDirty, setBillingDirty] = useState(false);
  const busy = companyBusy || documentBusy;
  const dirty = companyDirty || documentDirty || billingDirty;

  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onBusyChange?.(false); onDirtyChange?.(false); }, [onBusyChange, onDirtyChange]);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError("");
      try {
        const result = await api<FiscalCompaniesResult>("/api/fiscal?section=companies&includeArchived=true", { signal: controller.signal });
        if (!controller.signal.aborted) setCompanies(result.items);
      } catch (failure) { if (!controller.signal.aborted) setError(errorText(failure)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [generation]);

  function canNavigate() {
    if (busy) { onToast("Aguarde a operação em andamento."); return false; }
    return !dirty || window.confirm("Há alterações em andamento. Deseja descartá-las e mudar de seleção?");
  }
  function navigate(next: typeof tab) {
    if (next === tab || !canNavigate()) return;
    setDocumentDirty(false); setCompanyDirty(false); setBillingDirty(false); setDialog(null); setTab(next);
  }
  function selectCompany(cnpj: string) {
    if (cnpj === selectedCnpj || !canNavigate()) return;
    setDocumentDirty(false); setCompanyDirty(false); setBillingDirty(false); setDialog(null); setSelectedCnpj(cnpj);
    if (companies.some(company => company.cnpj === cnpj && !company.active)) setIncludeArchived(true);
  }
  function companySaved(company: FiscalCompany, message: string) {
    setCompanies(current => [...current.filter(item => item.id !== company.id), company].sort((a, b) => Number(b.active) - Number(a.active) || a.legalName.localeCompare(b.legalName, "pt-BR")));
    setCompanyDirty(false); setDialog(null); setError("");
    if (!dialog || (dialog.kind === "edit" && !dialog.company)) { setSelectedCnpj(company.cnpj); setQuery(""); }
    if (!company.active && selectedCnpj === company.cnpj) setIncludeArchived(true);
    onToast(message);
  }
  function certificateChanged(company: FiscalCompany, message: string) {
    setCompanies(current => current.map(item => item.id === company.id ? company : item));
    setDialog(current => current?.kind === "certificate" ? { kind: "certificate", company } : current);
    onToast(message);
  }
  const activeCompanies = companies.filter(company => company.active);
  const archivedCompanies = companies.filter(company => !company.active);
  const selectedCompany = companies.find(company => company.cnpj === selectedCnpj);
  const normalizedQuery = normalizeSearch(query);
  const cnpjQuery = normalizeCnpj(query);
  const visibleCompanies = companies.filter(company => (!selectedCnpj || company.cnpj === selectedCnpj) && (includeArchived || company.active) && (!normalizedQuery || normalizeSearch([company.legalName, company.tradeName, company.cnpj, company.state].join(" ")).includes(normalizedQuery) || (cnpjQuery.length > 2 && /^[A-Z0-9]+$/.test(cnpjQuery) && company.cnpj.includes(cnpjQuery))));

  return <div className="fiscal-workspace">
    <div className="fiscal-toolbar">
      <nav className="fiscal-tabs" aria-label="Áreas do fiscal">
        <button type="button" className={tab === "documents" ? "active" : ""} aria-current={tab === "documents" ? "page" : undefined} disabled={busy} onClick={() => navigate("documents")}><FileText size={18}/>Documentos</button>
        <button type="button" className={tab === "taxes" ? "active" : ""} aria-current={tab === "taxes" ? "page" : undefined} disabled={busy} onClick={() => navigate("taxes")}><Calculator size={18}/>Impostos do mês</button>
        <button type="button" className={tab === "companies" ? "active" : ""} aria-current={tab === "companies" ? "page" : undefined} disabled={busy} onClick={() => navigate("companies")}><Building2 size={18}/>Empresas e certificados</button>
        <button type="button" className={tab === "billing-test" ? "active" : ""} aria-current={tab === "billing-test" ? "page" : undefined} disabled={busy} onClick={() => navigate("billing-test")}><FlaskConical size={18}/>Faturamento · teste</button>
        <button type="button" className={tab === "pln-presets" ? "active" : ""} aria-current={tab === "pln-presets" ? "page" : undefined} disabled={busy} onClick={() => navigate("pln-presets")}><ShieldCheck size={18}/>Parâmetros PLN</button>
        <button type="button" className={tab === "planner-history" ? "active" : ""} aria-current={tab === "planner-history" ? "page" : undefined} disabled={busy} onClick={() => navigate("planner-history")}><Archive size={18}/>Histórico Planner</button>
        <button type="button" className={tab === "vault" ? "active" : ""} aria-current={tab === "vault" ? "page" : undefined} disabled={busy} onClick={() => navigate("vault")}><Archive size={18}/>Cofre de Notas</button>
      </nav>
      {tab !== "pln-presets" && tab !== "planner-history" && <label className="fiscal-company-select"><Building2 size={17}/><span className="sr-only">Empresa dos documentos fiscais</span><select value={selectedCnpj} disabled={busy || (loading && !companies.length)} onChange={event => selectCompany(event.target.value)}><option value="">{tab === "billing-test" ? "Empresa de teste · sem CNPJ" : tab === "vault" || tab === "taxes" ? "Selecione a empresa" : "Todas as empresas"}</option>{activeCompanies.map(company => <option key={company.id} value={company.cnpj}>{company.tradeName || company.legalName} · {cnpjLabel(company.cnpj)}</option>)}{archivedCompanies.length > 0 && <optgroup label="Empresas arquivadas">{archivedCompanies.map(company => <option key={company.id} value={company.cnpj}>{company.tradeName || company.legalName} · {cnpjLabel(company.cnpj)}</option>)}</optgroup>}</select></label>}
    </div>
    {error && <div className="fiscal-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível atualizar as empresas.</strong><p>{error}</p></div><button type="button" className="button secondary" disabled={loading || busy} onClick={() => setGeneration(value => value + 1)}>Tentar novamente</button></div>}
    {(tab === "documents" || tab === "vault") && <FiscalDistribution key={selectedCompany?.id || "choose-company"} company={selectedCompany}/>}
    {tab === "documents" ? <>
      {selectedCompany && <div className="fiscal-selected-context"><span><strong>{selectedCompany.tradeName || selectedCompany.legalName}</strong>{cnpjLabel(selectedCompany.cnpj)} · {selectedCompany.state}{!selectedCompany.active && " · Arquivada"}</span><button type="button" className="fiscal-text-button" onClick={() => { if (canNavigate()) { setDocumentDirty(false); setTab("companies"); } }}>Ver empresa<ChevronRight size={14}/></button></div>}
      <FinanceWorkspace key={selectedCnpj || "all-companies"} mode="documents" companyCnpj={selectedCnpj || undefined} onToast={onToast} onBusyChange={setDocumentBusy} onDirtyChange={setDocumentDirty}/>
    </> : tab === "taxes" ? <FiscalTaxMonth key={selectedCompany?.id || "choose-company"} company={selectedCompany}/> : tab === "vault" ? null : tab === "planner-history" ? <FiscalPlannerHistory/> : tab === "pln-presets" ? <FiscalPlnPresets/> : tab === "billing-test" ? <FiscalBillingSandbox key={selectedCnpj || "test-company"} company={selectedCompany} onToast={onToast} onDirtyChange={setBillingDirty}/> : <>
      <header className="fiscal-heading"><div><h2>Empresas e certificados</h2><p>Organize cada CNPJ e acompanhe a preparação da sua conexão fiscal.</p></div><div className="fiscal-actions"><button type="button" className="button secondary" disabled={loading || busy} onClick={() => setGeneration(value => value + 1)} aria-label="Atualizar empresas"><RefreshCw size={16} className={loading ? "spin" : ""}/><span>Atualizar</span></button><button type="button" className="button primary" disabled={busy} onClick={() => setDialog({ kind: "edit", company: null })}><Plus size={17}/>Nova empresa</button></div></header>
      <section className="fiscal-connection-note"><span className="fiscal-connection-icon"><ShieldCheck size={23}/></span><div><strong>Do certificado à conexão fiscal</strong><p>Vincule o A1 ao CNPJ correspondente e acompanhe o teste de conexão com a SEFAZ-SP em homologação.</p></div><button type="button" className="button secondary" disabled={busy} onClick={() => setDialog({ kind: "requirements", company: selectedCompany })}>Ver requisitos<ChevronRight size={15}/></button></section>
      <div className="fiscal-company-filters"><label className="fiscal-search"><Search size={17}/><span className="sr-only">Buscar empresa</span><input id="fiscal-company-search" name="fiscal-company-search" type="search" autoComplete="off" value={query} maxLength={160} placeholder="Buscar razão social, fantasia ou CNPJ…" onChange={event => setQuery(event.target.value)}/>{query && <button type="button" aria-label="Limpar busca de empresas" onClick={() => setQuery("")}><X size={15}/></button>}</label><label className="fiscal-checkbox"><input type="checkbox" checked={includeArchived} onChange={event => setIncludeArchived(event.target.checked)}/>Mostrar arquivadas</label><span className="fiscal-result-count">{visibleCompanies.length} empresa(s)</span></div>
      {loading && !companies.length ? <div className="fiscal-loading" role="status"><LoaderCircle size={22} className="spin"/>Carregando empresas…</div> : error && !companies.length ? null : !visibleCompanies.length ? <section className="fiscal-empty"><span><Building2 size={31} strokeWidth={1.3}/></span><h3>{query || selectedCnpj || includeArchived ? "Nenhuma empresa nesta seleção" : "Cadastre sua primeira empresa"}</h3><p>{query || selectedCnpj || includeArchived ? "Ajuste a busca ou selecione todas as empresas para visualizar os cadastros." : "Comece pelo CNPJ, razão social e estado. Você pode cadastrar mais de uma empresa."}</p><button type="button" className="button secondary" onClick={() => { if (query || selectedCnpj || includeArchived) { setQuery(""); selectCompany(""); setIncludeArchived(false); } else setDialog({ kind: "edit", company: null }); }}>{query || selectedCnpj || includeArchived ? "Limpar seleção" : "Cadastrar empresa"}</button></section> : <div className="fiscal-company-grid">{visibleCompanies.map(company => <article className={"fiscal-company-card" + (!company.active ? " is-archived" : "")} key={company.id}>
        <header><span className="fiscal-company-icon"><Building2 size={21}/></span><span className={"fiscal-badge" + (!company.active ? " archived" : "")}>{company.active ? "Cadastro ativo" : "Arquivada"}</span></header>
        <div className="fiscal-company-identity"><h3>{company.tradeName || company.legalName}</h3>{company.tradeName && <p>{company.legalName}</p>}<span>{cnpjLabel(company.cnpj)}<span aria-hidden="true"> · </span>{company.state}</span></div>
        <dl className="fiscal-company-status"><div><dt><KeyRound size={15}/>Certificado digital</dt><dd>{company.connection.certificateConfigured ? "Vinculado ao cofre" : "Não vinculado"}</dd></div><div><dt><ShieldCheck size={15}/>Captura de notas</dt><dd>Não configurada</dd></div></dl>
        <div className="fiscal-company-certificate-action"><button type="button" className="button secondary" disabled={busy || (!company.active && !company.connection.certificateConfigured)} onClick={() => setDialog({ kind: "certificate", company })}><KeyRound size={16}/>{company.connection.certificateConfigured ? "Ver certificado" : "Vincular certificado"}<ChevronRight size={15}/></button><button type="button" className="button secondary" disabled={busy} onClick={() => setDialog({ kind: "sefaz", company })}><ShieldCheck size={16}/>Conexão SEFAZ</button></div>
        <footer><button type="button" className="fiscal-text-button" onClick={() => setDialog({ kind: "requirements", company })}>Requisitos da conexão<ChevronRight size={14}/></button><div><button type="button" className="fiscal-icon-button" aria-label={"Editar " + (company.tradeName || company.legalName)} title="Editar empresa" disabled={busy} onClick={() => setDialog({ kind: "edit", company })}><Pencil size={16}/></button><button type="button" className="fiscal-icon-button" aria-label={(company.active ? "Arquivar " : "Reativar ") + (company.tradeName || company.legalName)} title={company.active ? "Arquivar empresa" : "Reativar empresa"} disabled={busy} onClick={() => setDialog({ kind: "archive", company })}>{company.active ? <Archive size={16}/> : <RotateCcw size={16}/>}</button></div></footer>
      </article>)}</div>}
      <p className="fiscal-footnote"><LockKeyhole size={15}/>Certificado e senha ficam criptografados no cofre PLN. O vínculo não ativa automaticamente a conexão com a SEFAZ.</p>
    </>}
    {dialog?.kind === "edit" && <CompanyEditor key={dialog.company?.id || "new"} initial={dialog.company} onClose={() => { setDialog(null); setCompanyDirty(false); }} onBusy={setCompanyBusy} onDirty={setCompanyDirty} onSaved={company => companySaved(company, dialog.company ? "Cadastro da empresa atualizado." : "Empresa cadastrada. Você já pode selecionar este CNPJ nos documentos.")}/>}
    {dialog?.kind === "archive" && <CompanyStatusDialog company={dialog.company} onClose={() => setDialog(null)} onBusy={setCompanyBusy} onSaved={company => companySaved(company, company.active ? "Empresa reativada." : "Empresa arquivada. Os documentos e lançamentos foram preservados.")}/>}
    {dialog?.kind === "requirements" && <ConnectionRequirements company={dialog.company} onClose={() => setDialog(null)}/>}
    {dialog?.kind === "certificate" && <FiscalCertificateDialog key={dialog.company.id} company={dialog.company} onClose={() => { setDialog(null); setCompanyDirty(false); setGeneration(value => value + 1); }} onBusyChange={setCompanyBusy} onDirtyChange={setCompanyDirty} onChanged={certificateChanged} onOpenConnection={company => { setCompanyDirty(false); setDialog({ kind: "sefaz", company }); }}/>}
    {dialog?.kind === "sefaz" && <FiscalSefazDialog key={dialog.company.id} company={dialog.company} onClose={() => { setDialog(null); setCompanyDirty(false); setGeneration(value => value + 1); }} onBusyChange={setCompanyBusy} onDirtyChange={setCompanyDirty} onOpenCertificate={company => { setCompanyDirty(false); setDialog({ kind: "certificate", company }); }}/>}
  </div>;
}

function useFiscalMutation(onBusy: (busy: boolean) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const retry = useRef({ fingerprint: "", requestId: "" });
  useEffect(() => { onBusy(busy); }, [busy, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);
  async function send(command: Command, done: (company: FiscalCompany) => void) {
    if (lock.current) return;
    const fingerprint = JSON.stringify(command);
    if (retry.current.fingerprint !== fingerprint) retry.current = { fingerprint, requestId: crypto.randomUUID() };
    lock.current = true; setBusy(true); setError("");
    try {
      const result = await api<FiscalCompanyCommandResult>("/api/fiscal", { method: "POST", body: JSON.stringify({ ...command, requestId: retry.current.requestId }) });
      done(result.company);
    } catch (failure) { setError(errorText(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return { busy, error, send };
}

function CompanyEditor({ initial, onClose, onBusy, onDirty, onSaved }: { initial: FiscalCompany | null; onClose: () => void; onBusy: (busy: boolean) => void; onDirty: (dirty: boolean) => void; onSaved: (company: FiscalCompany) => void }) {
  const mutation = useFiscalMutation(onBusy);
  const [cnpj, setCnpj] = useState(initial ? cnpjLabel(initial.cnpj) : "");
  const [legalName, setLegalName] = useState(initial?.legalName || "");
  const [tradeName, setTradeName] = useState(initial?.tradeName || "");
  const [state, setState] = useState<FiscalState | "">(initial?.state || "");
  const dirty = normalizeCnpj(cnpj) !== normalizeCnpj(initial?.cnpj || "") || legalName !== (initial?.legalName || "") || tradeName !== (initial?.tradeName || "") || state !== (initial?.state || "");
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  function close() { if (!mutation.busy && (!dirty || window.confirm("Descartar as alterações do cadastro desta empresa?"))) onClose(); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!state) return;
    const values = { legalName: legalName.trim(), tradeName: tradeName.trim(), state };
    await mutation.send(initial ? { action: "update_company", id: initial.id, expectedRevision: initial.revision, ...values } : { action: "create_company", cnpj: normalizeCnpj(cnpj), ...values }, onSaved);
  }
  return <Modal title={initial ? "Editar empresa" : "Nova empresa"} eyebrow="CADASTRO FISCAL" onClose={close} closeDisabled={mutation.busy}><form onSubmit={submit}>
    <fieldset className="fiscal-form" disabled={mutation.busy}>
      {mutation.error && <div className="fiscal-error compact" role="alert"><AlertCircle size={18}/><div>{mutation.error}{initial && <p>Se o cadastro foi alterado em outra janela, atualize a lista e abra a empresa novamente.</p>}</div></div>}
      <div className="fiscal-form-grid"><label><span>CNPJ</span><input autoFocus={!initial} required readOnly={!!initial} minLength={14} maxLength={18} autoCapitalize="characters" spellCheck={false} value={cnpj} onChange={event => setCnpj(event.target.value.toUpperCase())} onBlur={() => setCnpj(value => cnpjLabel(value))} placeholder="00.000.000/0000-00"/><small>{initial ? "O CNPJ identifica a empresa e não pode ser alterado." : "Aceita CNPJ numérico ou alfanumérico."}</small></label><label><span>Estado (UF)</span><select required value={state} onChange={event => setState(event.target.value as FiscalState)}><option value="">Selecione</option>{FISCAL_STATES.map(uf => <option key={uf} value={uf}>{uf}</option>)}</select></label></div>
      <label><span>Razão social</span><input autoFocus={!!initial} required maxLength={200} value={legalName} onChange={event => setLegalName(event.target.value)} placeholder="Razão social da empresa"/></label>
      <label><span>Nome fantasia <small>opcional</small></span><input maxLength={200} value={tradeName} onChange={event => setTradeName(event.target.value)} placeholder="Como você identifica esta empresa"/></label>
      <div className="fiscal-form-note"><Info size={17}/><p>Este cadastro organiza seus documentos por empresa. A conexão de captura e o certificado digital são configurados separadamente.</p></div>
    </fieldset><div className="fiscal-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={close}>Cancelar</button><button type="submit" className="button primary" disabled={mutation.busy || (initial ? !dirty : false)}>{mutation.busy ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>} {mutation.busy ? "Salvando…" : initial ? "Salvar alterações" : "Cadastrar empresa"}</button></div>
  </form></Modal>;
}

function CompanyStatusDialog({ company, onClose, onBusy, onSaved }: { company: FiscalCompany; onClose: () => void; onBusy: (busy: boolean) => void; onSaved: (company: FiscalCompany) => void }) {
  const mutation = useFiscalMutation(onBusy);
  const active = company.active;
  async function submit(event: FormEvent) {
    event.preventDefault();
    await mutation.send(active ? { action: "archive_company", id: company.id, expectedRevision: company.revision } : { action: "update_company", id: company.id, expectedRevision: company.revision, active: true }, onSaved);
  }
  return <Modal title={active ? "Arquivar empresa" : "Reativar empresa"} eyebrow="CADASTRO FISCAL" onClose={onClose} closeDisabled={mutation.busy} role="alertdialog" descriptionId="fiscal-status-description"><form onSubmit={submit}><div className="fiscal-dialog-content">{mutation.error && <div className="fiscal-error compact" role="alert"><AlertCircle size={18}/><span>{mutation.error}</span></div>}<div className="fiscal-dialog-company"><strong>{company.tradeName || company.legalName}</strong><span>{cnpjLabel(company.cnpj)}</span></div><p id="fiscal-status-description">{active ? "A empresa sairá da lista de cadastros ativos. Seus documentos, contas e histórico serão preservados. Você poderá reativá-la depois." : "A empresa voltará à lista de cadastros ativos. O status da conexão fiscal permanece o mesmo."}</p></div><div className="fiscal-modal-actions"><button type="button" className="button secondary" disabled={mutation.busy} onClick={onClose}>Voltar</button><button type="submit" className="button primary" disabled={mutation.busy}>{mutation.busy ? <LoaderCircle size={16} className="spin"/> : active ? <Archive size={16}/> : <RotateCcw size={16}/>} {mutation.busy ? "Salvando…" : active ? "Arquivar empresa" : "Reativar empresa"}</button></div></form></Modal>;
}

function ConnectionRequirements({ company, onClose }: { company?: FiscalCompany; onClose: () => void }) {
  return <Modal title="Preparar conexão fiscal" eyebrow="EMPRESAS E CERTIFICADOS" onClose={onClose}><div className="fiscal-dialog-content">{company && <div className="fiscal-dialog-company"><strong>{company.tradeName || company.legalName}</strong><span>{cnpjLabel(company.cnpj)} · {company.state}</span></div>}<div className="fiscal-form-note"><Info size={18}/><p>Vincule o certificado ao cofre e abra Conexão SEFAZ para conferir a ativação do serviço e testar a disponibilidade em homologação. A importação de XML continua disponível.</p></div><ol className="fiscal-requirements"><li><strong>Identifique a empresa</strong><p>Mantenha o CNPJ, a razão social e a UF corretos. Cada empresa terá sua própria configuração.</p></li><li><strong>Vincule o certificado A1 ao cofre PLN</strong><p>Use a opção Vincular certificado no cartão da empresa. Envie o A1 .pfx ou .p12 e sua senha para conferir o CNPJ, a chave e o período de validade. O armazenamento é criptografado; cadeia de confiança e revogação não são verificadas nesta etapa.</p></li><li><strong>Consulte a conexão SEFAZ</strong><p>O teste atende a NF-e 55 de São Paulo em homologação. Uma resposta de serviço em operação não confirma o credenciamento da empresa e não habilita a emissão ou a captura de notas.</p></li><li><strong>Organize a origem das notas</strong><p><b>Entradas:</b> a captura consultará as notas destinadas ao CNPJ, conforme disponibilidade e autorização.</p><p><b>Saídas:</b> use o XML do ERP emissor ou do provedor de emissão. A distribuição de entradas não recupera o histórico de notas que sua empresa emitiu.</p></li><li><strong>Confira antes de automatizar</strong><p>Valide a empresa, os documentos e as parcelas. As notas de entrada e de saída importadas no Fiscal exigem confirmação das parcelas antes de gerar contas a pagar ou a receber.</p></li></ol></div><div className="fiscal-modal-actions"><button type="button" className="button primary" onClick={onClose}>Entendi</button></div></Modal>;
}
