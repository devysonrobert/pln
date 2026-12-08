"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Building2, ChevronLeft, ChevronRight, Download, FileArchive, FileSpreadsheet, FileUp, LoaderCircle, RefreshCw, Search, X } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import FiscalSiegSync from "./fiscal-sieg-sync";
import FiscalDfe from "./fiscal-dfe";
import type { FiscalCompany } from "@/lib/fiscal-types";
import { VAULT_TYPE_LABEL, type VaultIngestSummary, type VaultItem, type VaultListResult, type VaultOverview, type VaultType } from "@/lib/fiscal-vault-types";

const route = "/api/fiscal/cofre/documentos";
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (cents: number) => money.format(cents / 100);
const stamp = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const brDay = (iso: string) => iso.split("-").reverse().join("/");
const docLabel = (doc: string) => doc.length === 14 ? doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : doc.length === 11 ? doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : doc;
const UPLOAD_CHUNK_BYTES = 6 * 1024 * 1024, UPLOAD_CHUNK_FILES = 200;
const TYPES: VaultType[] = ["nfe", "cte", "nfse", "nfce"];

function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
function currentMonth() { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7); }
function shiftMonth(month: string, delta: number) { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7); }

type Filters = { type: "" | VaultType; flow: "" | "entrada" | "saida"; status: "" | "authorized" | "cancelled"; q: string };
type Load<T> = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: T };

async function download(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw new Error(body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "O Cofre não entregou o arquivo.");
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") || "")?.[1] || "cofre";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob()); link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

/** Reads .xml files and .zip archives in the browser; only XML text goes to the server, in bounded batches. */
async function readFiles(list: FileList): Promise<{ files: { name: string; xml: string }[]; skipped: string[] }> {
  const files: { name: string; xml: string }[] = [], skipped: string[] = [];
  const decoder = new TextDecoder("utf-8");
  for (const file of Array.from(list)) {
    if (/\.zip$/i.test(file.name)) {
      const { unzipSync } = await import("fflate");
      const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entry => /\.xml$/i.test(entry.name) && entry.originalSize <= 2 * 1024 * 1024 });
      for (const [name, bytes] of Object.entries(entries)) files.push({ name: `${file.name}/${name}`, xml: decoder.decode(bytes) });
    } else if (/\.xml$/i.test(file.name) && file.size <= 2 * 1024 * 1024) files.push({ name: file.name, xml: await file.text() });
    else skipped.push(file.name);
  }
  return { files, skipped };
}

export default function FiscalVault({ company }: { company?: FiscalCompany }) {
  const [month, setMonth] = useState(currentMonth);
  const [draft, setDraft] = useState<Filters>({ type: "", flow: "", status: "", q: "" });
  const [filters, setFilters] = useState<Filters>(draft);
  const [page, setPage] = useState(1);
  const [generation, setGeneration] = useState(0);
  const [overview, setOverview] = useState<Load<VaultOverview>>({ kind: "loading" });
  const [list, setList] = useState<Load<VaultListResult>>({ kind: "loading" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string; details?: string[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const companyId = company?.id ?? "";
  const { from, to } = monthRange(month);
  const query = (view: string, withPage = true) => {
    const params = new URLSearchParams({ companyId, view, from, to });
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value.trim());
    if (withPage) params.set("page", String(page));
    return `${route}?${params}`;
  };
  const listUrl = query("list"), overviewUrl = `${route}?${new URLSearchParams({ companyId, view: "overview", from, to })}`;

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    api<VaultOverview>(overviewUrl, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setOverview({ kind: "ready", data }); },
      (failure: unknown) => { if (!controller.signal.aborted) setOverview({ kind: "error", message: errorText(failure) }); });
    return () => controller.abort();
  }, [companyId, overviewUrl, generation]);
  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    api<VaultListResult>(listUrl, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) { setList({ kind: "ready", data }); setSelected(new Set()); } },
      (failure: unknown) => { if (!controller.signal.aborted) setList({ kind: "error", message: errorText(failure) }); });
    return () => controller.abort();
  }, [companyId, listUrl, generation]);

  const refresh = () => { setOverview({ kind: "loading" }); setList({ kind: "loading" }); setGeneration(value => value + 1); };
  const changeMonth = (value: string) => { setMonth(value); setPage(1); setOverview({ kind: "loading" }); setList({ kind: "loading" }); };
  const apply = () => { setFilters(draft); setPage(1); setList({ kind: "loading" }); };
  const clear = () => { const empty: Filters = { type: "", flow: "", status: "", q: "" }; setDraft(empty); setFilters(empty); setPage(1); setList({ kind: "loading" }); };
  const run = async (label: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(label); setNotice(null);
    try { await action(); } catch (failure) { setNotice({ tone: "error", text: errorText(failure) }); } finally { setBusy(null); }
  };

  const upload = (fileList: FileList | null) => run("upload", async () => {
    if (!fileList?.length || !company) return;
    const { files, skipped } = await readFiles(fileList);
    if (!files.length) throw new Error("Nenhum XML encontrado nos arquivos escolhidos.");
    const total = { received: 0, stored: 0, duplicates: 0, events: 0, rejected: [] as VaultIngestSummary["rejected"] };
    let batch: typeof files = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      const result = await api<VaultIngestSummary>(route, { method: "POST", body: JSON.stringify({ action: "upload", companyId: company.id, files: batch }) });
      total.received += result.received; total.stored += result.stored; total.duplicates += result.duplicates; total.events += result.events; total.rejected.push(...result.rejected);
      batch = []; size = 0;
      setBusy(`upload:${total.received}/${files.length}`);
    };
    for (const file of files) {
      const bytes = file.xml.length * 1.1;
      if (batch.length >= UPLOAD_CHUNK_FILES || size + bytes > UPLOAD_CHUNK_BYTES) await flush();
      batch.push(file); size += bytes;
    }
    await flush();
    const parts = [`${total.stored} nota(s) nova(s)`, total.events ? `${total.events} evento(s)` : "", total.duplicates ? `${total.duplicates} já estava(m) no Cofre` : "", total.rejected.length ? `${total.rejected.length} recusada(s)` : ""].filter(Boolean);
    setNotice({ tone: total.rejected.length && !total.stored ? "error" : "ok", text: `${total.received} XML(s) lidos: ${parts.join(", ")}.`, details: [...total.rejected.map(r => `${r.name}: ${r.reason}`), ...skipped.map(name => `${name}: não é XML nem ZIP (ou passa de 2 MB).`)].slice(0, 30) });
    refresh();
  });
  const zipSelected = () => run("zip", () => download(route, { method: "POST", body: JSON.stringify({ action: "zip", companyId, ids: [...selected] }) }));
  const zipFiltered = () => run("zip", () => download(route, { method: "POST", body: JSON.stringify({ action: "zip", companyId, filters: { from, to, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) } }) }));
  const report = () => run("report", () => download(query("report", false)));

  const header = <header className="tax-month-header">
    <div><h2>Cofre de Notas</h2><p>NF-e, CT-e e NFS-e de entrada e saída, com o XML original. Valores lidos dos próprios XMLs.</p></div>
    <div className="tax-month-controls">
      <button type="button" className="fiscal-icon-button" aria-label="Mês anterior" onClick={() => changeMonth(shiftMonth(month, -1))}><ChevronLeft size={17}/></button>
      <label className="tax-month-picker"><span className="sr-only">Mês</span><input type="month" value={month} min="2000-01" max="2100-12" onChange={event => { if (/^\d{4}-\d{2}$/.test(event.target.value)) changeMonth(event.target.value); }}/></label>
      <button type="button" className="fiscal-icon-button" aria-label="Próximo mês" onClick={() => changeMonth(shiftMonth(month, 1))}><ChevronRight size={17}/></button>
      <button type="button" className="button secondary" disabled={!company} onClick={refresh}><RefreshCw size={15}/><span>Atualizar</span></button>
    </div>
  </header>;
  if (!company) return <section className="vault">{header}<div className="fiscal-empty"><span><Building2 size={31} strokeWidth={1.3}/></span><h3>Selecione a empresa</h3><p>O Cofre é separado por CNPJ. Escolha a empresa no seletor acima.</p></div></section>;

  const items: VaultItem[] = list.kind === "ready" ? list.data.items : [];
  const allChecked = items.length > 0 && items.every(item => selected.has(item.id));
  const pages = list.kind === "ready" ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const counterpart = (item: VaultItem) => item.flow === "saida" ? { name: item.takerName || item.recipientName, doc: item.takerDoc || item.recipientDoc } : { name: item.issuerName, doc: item.issuerDoc };

  return <section className="vault">
    {header}
    <FiscalSiegSync onSynced={refresh}/>
    {company && <details className="fiscal-vault-more" open><summary>Entradas direto da SEFAZ (A1)</summary>
      <FiscalDfe key={company.id + ":production"} company={company} environment="production" onSynced={refresh}/>
    </details>}
    {overview.kind === "loading" && <div className="fiscal-loading" role="status"><LoaderCircle size={20} className="spin"/>Carregando a visão geral…</div>}
    {overview.kind === "error" && <div className="fiscal-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível carregar o Cofre.</strong><p>{overview.message}</p></div><button type="button" className="button secondary" onClick={refresh}>Tentar novamente</button></div>}
    {overview.kind === "ready" && <>
      <div className="vault-cards">
        {TYPES.map(type => { const value = overview.data.byType[type]; return <article key={type} className="vault-card">
          <h3>{VAULT_TYPE_LABEL[type]}</h3>
          <strong>{value.authorized.documents}</strong>
          <span>{value.authorized.documents ? brl(value.authorized.totalCents) : "Sem notas no mês"}{value.authorized.withoutValue ? ` · ${value.authorized.withoutValue} sem valor lido` : ""}</span>
          {value.authorized.documents > 0 && <small>Entrada {value.entrada.documents} · Saída {value.saida.documents}</small>}
        </article>; })}
        <article className="vault-card is-cancelled"><h3>Canceladas</h3><strong>{TYPES.reduce((n, t) => n + overview.data.byType[t].cancelled.documents, 0)}</strong>
          <span>{brl(TYPES.reduce((n, t) => n + overview.data.byType[t].cancelled.totalCents, 0))}</span><small>Fora dos totais</small></article>
      </div>
      <p className="vault-source">{overview.data.storedDocuments} documento(s) guardado(s) desta empresa{overview.data.lastStoredAt ? ` · último recebido em ${stamp.format(new Date(overview.data.lastStoredAt))}` : ""}</p>
    </>}

    <div className="vault-toolbar">
      <label className="fiscal-search vault-search"><Search size={16}/><span className="sr-only">Buscar</span><input type="search" value={draft.q} maxLength={80} placeholder="Emitente, destinatário, CNPJ, número ou chave" onChange={event => setDraft({ ...draft, q: event.target.value })} onKeyDown={event => { if (event.key === "Enter") apply(); }}/>{draft.q && <button type="button" aria-label="Limpar busca" onClick={() => setDraft({ ...draft, q: "" })}><X size={14}/></button>}</label>
      <select aria-label="Tipo" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as Filters["type"] })}><option value="">Todos os tipos</option>{TYPES.map(type => <option key={type} value={type}>{VAULT_TYPE_LABEL[type]}</option>)}</select>
      <select aria-label="Entrada ou saída" value={draft.flow} onChange={event => setDraft({ ...draft, flow: event.target.value as Filters["flow"] })}><option value="">Entrada e saída</option><option value="entrada">Entrada</option><option value="saida">Saída</option></select>
      <select aria-label="Situação" value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as Filters["status"] })}><option value="">Todas as situações</option><option value="authorized">Autorizadas</option><option value="cancelled">Canceladas</option></select>
      <button type="button" className="button secondary" onClick={apply}>Aplicar</button>
      <button type="button" className="fiscal-text-button" onClick={clear}>Limpar</button>
    </div>
    <div className="vault-actions">
      <input ref={input} type="file" accept=".xml,.zip,application/xml,text/xml,application/zip" multiple hidden onChange={event => { void upload(event.target.files); event.target.value = ""; }}/>
      <button type="button" className="button secondary" disabled={!!busy} onClick={() => input.current?.click()}><FileUp size={15}/>{busy?.startsWith("upload") ? `Importando… ${busy.split(":")[1] ?? ""}` : "Importar XML ou ZIP"}</button>
      <button type="button" className="button secondary" disabled={!!busy || list.kind !== "ready" || !list.data.total} onClick={() => void zipFiltered()}><FileArchive size={15}/>{busy === "zip" ? "Gerando ZIP…" : "Baixar XMLs do filtro"}</button>
      <button type="button" className="button secondary" disabled={!!busy || list.kind !== "ready" || !list.data.total} onClick={() => void report()}><FileSpreadsheet size={15}/>{busy === "report" ? "Gerando…" : "Relatório (Excel)"}</button>
    </div>
    {notice && <div className={notice.tone === "ok" ? "vault-notice" : "fiscal-error"} role={notice.tone === "ok" ? "status" : "alert"}>
      <div><strong>{notice.text}</strong>{notice.details && notice.details.length > 0 && <ul>{notice.details.map(line => <li key={line}>{line}</li>)}</ul>}</div>
      <button type="button" className="fiscal-icon-button" aria-label="Fechar aviso" onClick={() => setNotice(null)}><X size={15}/></button>
    </div>}

    {list.kind === "loading" && <div className="fiscal-loading" role="status"><LoaderCircle size={20} className="spin"/>Carregando notas…</div>}
    {list.kind === "error" && <div className="fiscal-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível listar as notas.</strong><p>{list.message}</p></div><button type="button" className="button secondary" onClick={refresh}>Tentar novamente</button></div>}
    {list.kind === "ready" && (list.data.total === 0
      ? <div className="fiscal-empty"><span><FileArchive size={30} strokeWidth={1.3}/></span><h3>Nenhuma nota neste filtro</h3><p>Importe os XMLs (ou o ZIP baixado da SIEG) ou mude o mês e os filtros.</p></div>
      : <>
        {selected.size > 0 && <div className="vault-selection"><span>{selected.size} selecionada(s)</span><button type="button" className="button primary" disabled={!!busy} onClick={() => void zipSelected()}><Download size={15}/>Baixar XMLs</button><button type="button" className="fiscal-text-button" onClick={() => setSelected(new Set())}>Limpar seleção</button></div>}
        <div className="vault-table" role="table" aria-label="Notas do Cofre">
          <div className="vault-row vault-head" role="row">
            <span role="columnheader"><input type="checkbox" aria-label="Selecionar todas da página" checked={allChecked} onChange={() => setSelected(allChecked ? new Set() : new Set(items.map(item => item.id)))}/></span>
            <span role="columnheader">Emitente / contraparte</span><span role="columnheader">Tipo</span><span role="columnheader">Número</span><span role="columnheader">Emissão</span><span role="columnheader" className="is-number">Valor</span><span role="columnheader">Situação</span><span role="columnheader"><span className="sr-only">XML</span></span>
          </div>
          {items.map(item => { const other = counterpart(item); return <div key={item.id} className={"vault-row" + (item.status === "cancelled" ? " is-cancelled" : "")} role="row">
            <span role="cell"><input type="checkbox" aria-label={`Selecionar ${VAULT_TYPE_LABEL[item.type]} ${item.number}`} checked={selected.has(item.id)} onChange={() => setSelected(current => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })}/></span>
            <span role="cell" className="vault-party"><strong>{other.name || "Nome não informado"}</strong><small>{docLabel(other.doc)} · {item.flow === "saida" ? "Saída" : "Entrada"}</small><small className="vault-mobile-meta">{VAULT_TYPE_LABEL[item.type]} {item.number} · {brDay(item.issuedOn)}</small></span>
            <span role="cell">{VAULT_TYPE_LABEL[item.type]}{item.environment === "homologation" && <small className="vault-tag">Homologação</small>}</span>
            <span role="cell">{item.number}{item.series ? <small>Série {item.series}</small> : null}</span>
            <span role="cell">{brDay(item.issuedOn)}</span>
            <span role="cell" className="is-number">{item.totalCents === null ? <small>Valor não lido</small> : brl(item.totalCents)}</span>
            <span role="cell"><span className={"vault-status" + (item.status === "cancelled" ? " is-cancelled" : "")}>{item.status === "cancelled" ? "Cancelada" : "Autorizada"}</span></span>
            <span role="cell"><button type="button" className="fiscal-icon-button" aria-label={`Baixar XML da ${VAULT_TYPE_LABEL[item.type]} ${item.number}`} title={item.key} disabled={!!busy} onClick={() => void run("xml", () => download(`${route}?${new URLSearchParams({ companyId, id: item.id })}`))}><Download size={15}/></button></span>
          </div>; })}
        </div>
        <footer className="vault-pages"><span>{list.data.total} nota(s) · página {list.data.page} de {pages}</span>
          <div><button type="button" className="fiscal-icon-button" aria-label="Página anterior" disabled={page <= 1} onClick={() => { setPage(page - 1); setList({ kind: "loading" }); }}><ChevronLeft size={16}/></button>
            <button type="button" className="fiscal-icon-button" aria-label="Próxima página" disabled={page >= pages} onClick={() => { setPage(page + 1); setList({ kind: "loading" }); }}><ChevronRight size={16}/></button></div></footer>
      </>)}

    {overview.kind === "ready" && overview.data.runs.length > 0 && <details className="vault-runs"><summary>Últimas capturas e importações</summary><ul>
      {overview.data.runs.map(r => <li key={r.id}><span>{stamp.format(new Date(r.startedAt))} · {r.source === "sieg" ? "SIEG" : r.source === "dfe" ? "SEFAZ" : "Importação manual"}</span>
        <span>{r.state === "running" ? "Em andamento" : `${r.stored} nova(s), ${r.duplicates} repetida(s), ${r.rejected} recusada(s)`}</span>{r.message && <small>{r.message}</small>}</li>)}
    </ul></details>}
  </section>;
}
