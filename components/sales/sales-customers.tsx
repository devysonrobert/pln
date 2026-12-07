"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, ArrowRight, Building2, LoaderCircle, Pencil, Plus, RotateCcw, Search, UserRound } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { CustomerInput, SalesCustomer, SalesPage } from "@/lib/sales-types";
import { ErrorNotice, Loading, Modal } from "@/components/catalog/ui";
import { confirmDiscard, count, SalesConfirm, SalesEmpty, SalesPagination } from "./sales-ui";

const emptyCustomer: Required<CustomerInput> = { name: "", contactName: "", document: "", email: "", phone: "", address: "", paymentTerms: "", notes: "" };
function inputFrom(customer: SalesCustomer | null): Required<CustomerInput> {
  return customer ? Object.fromEntries(Object.keys(emptyCustomer).map(key => [key, customer[key as keyof CustomerInput]])) as Required<CustomerInput> : { ...emptyCustomer };
}

export function CustomerEditor({ initial, onClose, onSaved, onDirtyChange }: { initial: SalesCustomer | null; onClose: () => void; onSaved: (customer: SalesCustomer) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [form, setForm] = useState(() => inputFrom(initial));
  const original = useRef(JSON.stringify(inputFrom(initial)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = JSON.stringify(form) !== original.current;
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  function close() { if (!busy && confirmDiscard(dirty)) onClose(); }
  function change(field: keyof CustomerInput, value: string) { setForm(old => ({ ...old, [field]: value })); }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await api<SalesCustomer>(initial ? `/api/sales/customers/${initial.id}` : "/api/sales/customers", { method: initial ? "PATCH" : "POST", body: JSON.stringify({ ...form, ...(initial ? { expectedRevision: initial.revision } : {}) }) });
      original.current = JSON.stringify(form); onDirtyChange?.(false); onSaved(result);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <Modal title={initial ? "Editar cliente" : "Novo cliente"} eyebrow="RELACIONAMENTO COMERCIAL" onClose={close} wide><form onSubmit={save}><div className="sales-modal-body">
    {error && <ErrorNotice>{error}</ErrorNotice>}
    <div className="sales-form-grid">
      <label className="sales-span-2">Nome / razão social <span aria-hidden="true">*</span><input value={form.name} onChange={e => change("name", e.target.value)} autoFocus required maxLength={180} autoComplete="organization" placeholder="Como o cliente será identificado"/></label>
      <label>Pessoa de contato<input value={form.contactName} onChange={e => change("contactName", e.target.value)} maxLength={180} autoComplete="name" placeholder="Nome do responsável"/></label>
      <label>CPF / CNPJ <span className="sales-optional">opcional</span><input value={form.document} onChange={e => change("document", e.target.value)} maxLength={40} placeholder="Documento do cliente"/></label>
      <label>E-mail<input type="email" value={form.email} onChange={e => change("email", e.target.value)} maxLength={254} autoComplete="email" placeholder="contato@empresa.com.br"/></label>
      <label>Telefone / WhatsApp<input type="tel" value={form.phone} onChange={e => change("phone", e.target.value)} maxLength={60} autoComplete="tel" placeholder="DDD e número"/></label>
      <label className="sales-span-2">Endereço<input value={form.address} onChange={e => change("address", e.target.value)} maxLength={500} autoComplete="street-address" placeholder="Rua, número, cidade e estado"/></label>
      <label className="sales-span-2">Condição de pagamento habitual<input value={form.paymentTerms} onChange={e => change("paymentTerms", e.target.value)} maxLength={500} placeholder="Ex.: 30 / 60 dias, conforme negociação"/><small>Será sugerida nas novas propostas deste cliente.</small></label>
      <label className="sales-span-2">Observações internas<textarea value={form.notes} onChange={e => change("notes", e.target.value)} maxLength={2000} rows={3} placeholder="Preferências e informações para o atendimento"/></label>
    </div>
    {initial && <p className="sales-form-note">As propostas existentes mantêm os dados do cliente registrados na criação.</p>}
    <div className="sales-form-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Cancelar</button><button type="submit" className="button primary" disabled={busy || !form.name.trim()}>{busy ? <LoaderCircle size={16} className="spin"/> : <Building2 size={16}/>} {busy ? "Salvando…" : initial ? "Salvar cliente" : "Cadastrar cliente"}</button></div>
  </div></form></Modal>;
}

export default function CustomersPanel({ refreshKey, onCreate, onProposal, onChanged, onDirtyChange, onToast }: { refreshKey: number; onCreate: () => void; onProposal: (customer: SalesCustomer) => void; onChanged: () => void; onDirtyChange?: (dirty: boolean) => void; onToast: (message: string) => void }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SalesPage<SalesCustomer>>({ items: [], total: 0, page: 1, pageSize: 20 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<SalesCustomer | null>(null);
  const [archive, setArchive] = useState<SalesCustomer | null>(null);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const load = useCallback(async () => {
    const seq = ++version.current; setLoading(true);
    const params = new URLSearchParams({ q: query, page: String(page), pageSize: "20" });
    if (showArchived) params.set("archived", "all");
    try { const result = await api<SalesPage<SalesCustomer>>(`/api/sales/customers?${params}`); if (seq === version.current) { setData(result); setError(""); } }
    catch (e) { if (seq === version.current) setError(errorText(e)); }
    finally { if (seq === version.current) setLoading(false); }
  }, [query, page, showArchived]);
  useEffect(() => { const timer = window.setTimeout(() => { setQuery(search); setPage(1); }, 250); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => { void load(); return () => { version.current++; }; }, [load, refreshKey]);
  async function archiveCustomer() {
    if (!archive) return; setBusy(true); setError("");
    try {
      await api<SalesCustomer>(`/api/sales/customers/${archive.id}`, { method: "PATCH", body: JSON.stringify({ expectedRevision: archive.revision, archived: !archive.archived }) });
      onToast(archive.archived ? "Cliente reativado." : "Cliente arquivado. Histórico preservado."); setArchive(null); onChanged();
    } catch (e) { setError(errorText(e)); setArchive(null); } finally { setBusy(false); }
  }
  return <section className="sales-panel">
    <div className="sales-panel-heading"><div><h2>Seus clientes</h2><p>Contatos e condições para cada relacionamento.</p></div><button className="button primary" onClick={onCreate}><Plus size={16}/>Novo cliente</button></div>
    <div className="sales-list-toolbar"><label className="sales-search"><Search size={17}/><input aria-label="Buscar clientes" placeholder="Buscar nome, contato ou documento" value={search} onChange={e => setSearch(e.target.value)}/></label><label className="sales-check"><input type="checkbox" checked={showArchived} onChange={e => { setShowArchived(e.target.checked); setPage(1); }}/>Incluir arquivados</label><span className="sales-result-count">{count(data.total)} cliente(s)</span></div>
    {error && <div className="sales-inline-error"><ErrorNotice>{error}</ErrorNotice><button className="button text" onClick={() => void load()}>Tentar novamente</button></div>}
    {loading ? <Loading label="Carregando clientes…"/> : data.items.length ? <><div className="sales-table-scroll"><table className="sales-table sales-customer-table"><thead><tr><th>Cliente</th><th>Contato</th><th>Pagamento habitual</th><th><span className="sr-only">Ações do cliente</span></th></tr></thead><tbody>{data.items.map(customer => <tr key={customer.id}><td><div className="sales-customer-name"><span className="sales-avatar"><Building2 size={18}/></span><div><strong>{customer.name}</strong><small>{customer.document || "Documento não informado"}</small>{customer.archived && <span className="sales-status sales-status-canceled">Arquivado</span>}</div></div></td><td><div className="sales-cell-stack"><span>{customer.contactName || "—"}</span>{customer.email && <small>{customer.email}</small>}{customer.phone && <small>{customer.phone}</small>}</div></td><td><span className="sales-truncate">{customer.paymentTerms || "A combinar"}</span></td><td><div className="sales-row-actions"><button className="button text" disabled={customer.archived} onClick={() => onProposal(customer)}>Proposta<ArrowRight size={15}/></button><button className="icon-button" aria-label={`Editar ${customer.name}`} onClick={() => setEdit(customer)}><Pencil size={16}/></button><button className="icon-button" aria-label={`${customer.archived ? "Reativar" : "Arquivar"} ${customer.name}`} onClick={() => setArchive(customer)}>{customer.archived ? <RotateCcw size={16}/> : <Archive size={16}/>}</button></div></td></tr>)}</tbody></table></div><SalesPagination {...data} onPage={setPage}/></> : <SalesEmpty title={query ? "Nenhum cliente encontrado" : "Comece pelos seus clientes"} action={query ? undefined : onCreate} actionLabel="Cadastrar primeiro cliente">{query ? "Tente outro nome, documento ou contato." : "Reúna os dados de atendimento e prepare propostas para cada cliente."}</SalesEmpty>}
    {edit && <CustomerEditor initial={edit} onClose={() => setEdit(null)} onDirtyChange={onDirtyChange} onSaved={() => { setEdit(null); onChanged(); onToast("Cliente atualizado."); }}/>}
    {archive && <SalesConfirm title={archive.archived ? "Reativar cliente?" : "Arquivar cliente?"} actionLabel={archive.archived ? "Reativar cliente" : "Arquivar cliente"} busy={busy} onClose={() => setArchive(null)} onConfirm={() => void archiveCustomer()}><p><strong>{archive.name}</strong></p><p>{archive.archived ? "O cliente voltará a ficar disponível para novas propostas." : "O cliente deixará de aparecer na seleção de novas propostas. Os documentos e o histórico serão preservados."}</p></SalesConfirm>}
  </section>;
}
