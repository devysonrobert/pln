"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileSpreadsheet, Info, LoaderCircle, Pause, Play, Upload, X } from "lucide-react";
import { api, downloadText, errorText } from "@/lib/catalog-client";
import { normalizeReceivableText } from "@/lib/receivables-csv";
import { readReceivablesFile } from "@/lib/receivables-reader-client";
import type { ReceivablesReadFile } from "@/lib/receivables-files";
import { RECEIVABLES_LIMITS, type ReceivableTitle, type ReceivablesContext, type ReceivablesFacets, type ReceivablesImportKind, type ReceivablesImportReview, type ReceivablesImportStart, type ReceivablesImportStatus, type ReceivablesSelectionMode, type ReceivablesSourceRecord } from "@/lib/receivables-types";
import { ErrorNotice, Modal } from "@/components/catalog/ui";
import { salesToday as todayBrazil } from "@/lib/sales-money";
import "./receivables-import.css";

const count = (value: number) => value.toLocaleString("pt-BR");
const money = (value: number) => (value / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateLabel = (value: string) => value ? value.split("-").reverse().join("/") : "—";

export interface ReceivablesImportProps {
  kind: ReceivablesImportKind; context: ReceivablesContext;
  onClose: () => void; onComplete: () => void;
  onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void;
}

export default function ReceivablesImport({ kind, context, onClose, onComplete, onBusyChange, onDirtyChange }: ReceivablesImportProps) {
  const [parsed, setParsed] = useState<ReceivablesReadFile | null>(null);
  const [reading, setReading] = useState(false), [sending, setSending] = useState(false), [activating, setActivating] = useState(false);
  const [pausing, setPausing] = useState(false), [paused, setPaused] = useState(false);
  const [asOfDate, setAsOfDate] = useState(todayBrazil), [mode, setMode] = useState<ReceivablesSelectionMode>("replace");
  const [status, setStatus] = useState<ReceivablesImportStatus | null>(null);
  const [review, setReview] = useState<ReceivablesImportReview | null>(null);
  const [expectedRevision, setExpectedRevision] = useState(context.revision);
  const [received, setReceived] = useState(0), [error, setError] = useState("");
  const [companyMappings, setCompanyMappings] = useState<Map<string, string>>(() => new Map());
  const [companyOptions, setCompanyOptions] = useState<{ baseId: string; companies: ReceivablesFacets["companies"] } | null>(null);
  const [companyLoading, setCompanyLoading] = useState(false), [companyError, setCompanyError] = useState("");
  const [companyRetry, setCompanyRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null), pauseRequested = useRef(false), inFlight = useRef(false);
  const chunksRef = useRef<{ hash: string; chunks: ReceivablesSourceRecord[][] } | null>(null);
  const busy = reading || sending || activating;
  const completed = !!status?.alreadyImported || status?.snapshot.status === "complete";
  const dirty = !!parsed && !completed;
  const base = kind === "base";
  const companiesReady = base || (!!companyOptions && companyOptions.baseId === context.baseId && !companyLoading && !companyError);
  const selectionCompanies = parsed?.selectionCompanies || [];

  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!busy && !dirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [busy, dirty]);
  useEffect(() => {
    if (base || !context.baseId) return;
    const controller = new AbortController(), baseId = context.baseId;
    setCompanyOptions(null); setCompanyLoading(true); setCompanyError("");
    const query = new URLSearchParams({ section: "facets", baseId, selectionId: "none" });
    void api<ReceivablesFacets>(`/api/receivables?${query}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setCompanyOptions({ baseId, companies: result.companies }); })
      .catch(cause => { if (!controller.signal.aborted) setCompanyError(errorText(cause)); })
      .finally(() => { if (!controller.signal.aborted) setCompanyLoading(false); });
    return () => controller.abort();
  }, [base, context.baseId, companyRetry]);

  function finish() { onComplete(); onClose(); }
  function close() {
    if (busy || inFlight.current) return;
    if (dirty && !window.confirm(status ? "Esta atualização ainda não foi ativada. A posição atual continua disponível e o mesmo arquivo permite retomar o envio. Deseja fechar?" : "Fechar a conferência deste arquivo? A posição atual continuará disponível.")) return;
    if (completed) finish(); else onClose();
  }
  function reset() {
    if (busy) return;
    setParsed(null); setStatus(null); setReview(null); setReceived(0); setError(""); setPaused(false); setCompanyMappings(new Map()); chunksRef.current = null;
    if (inputRef.current) inputRef.current.value = "";
  }
  async function selectFile(file: File | undefined) {
    if (!file || busy || inFlight.current) return;
    setReading(true); setError(""); setParsed(null); setReview(null); setStatus(null); setReceived(0); setPaused(false); setCompanyMappings(new Map()); chunksRef.current = null;
    try { setParsed(await readReceivablesFile(file, kind)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setReading(false); }
  }
  function reviseCompanies() {
    if (busy || inFlight.current) return;
    // An existing staging import is immutable. Changing a link prepares a new
    // import identity, while the active selection and uploaded file stay intact.
    setStatus(null); setReview(null); setReceived(0); setError(""); setPaused(false);
  }
  async function sendForReview() {
    if (!parsed || parsed.errorCount || !parsed.records.length || inFlight.current || !asOfDate || !companiesReady) return;
    inFlight.current = true; pauseRequested.current = false; setPausing(false); setPaused(false); setSending(true); setReview(null); setError("");
    try {
      const current = await api<ReceivablesContext>("/api/receivables?section=context");
      setExpectedRevision(current.revision);
      if (!base && !current.base) throw new Error("Importe primeiro a base de recebíveis para conferir as notas da seleção.");
      if (!base && current.baseId !== companyOptions?.baseId) throw new Error("A base de recebíveis mudou durante a conferência. Feche esta janela, atualize o painel e envie a lista novamente para conferir as empresas na nova base.");
      if (!chunksRef.current || chunksRef.current.hash !== parsed.fileHash) {
        let offset = 0;
        const chunks = parsed.chunkSizes.map(size => {
          const chunk = parsed.records.slice(offset, offset + size); offset += size; return chunk;
        });
        if (offset !== parsed.records.length || !chunks.length) throw new Error("Não foi possível preparar as partes do arquivo. Selecione o arquivo novamente.");
        chunksRef.current = { hash: parsed.fileHash, chunks };
      }
      const chunks = chunksRef.current.chunks;
      const start: ReceivablesImportStart = { kind, fileName: parsed.fileName, fileHash: parsed.fileHash, asOfDate,
        encoding: parsed.encoding, mode: base ? "replace" : mode, headers: parsed.headers,
        totalRows: parsed.records.length, chunkCount: chunks.length, expectedRevision: current.revision,
        ...(!base ? { companyMappings: selectionCompanies.flatMap(company => {
          const companyCode = companyMappings.get(company.aliasKey);
          return companyCode ? [{ inputAlias: company.inputAlias, companyCode }] : [];
        }) } : {}) };
      const staging = await api<ReceivablesImportStatus>("/api/receivables/imports", { method: "POST", body: JSON.stringify(start) });
      setStatus(staging); setAsOfDate(staging.snapshot.asOfDate); setMode(staging.snapshot.mode);
      if (!base) setCompanyMappings(new Map((staging.snapshot.companyMappings || []).map(mapping => [normalizeReceivableText(mapping.inputAlias), mapping.companyCode])));
      if (staging.alreadyImported || staging.snapshot.status === "complete") return;
      const uploaded = new Set(staging.receivedChunks);
      let receivedRows = chunks.reduce((sum, chunk, index) => sum + (uploaded.has(index) ? chunk.length : 0), 0);
      setReceived(receivedRows);
      for (let index = 0; index < chunks.length; index++) {
        if (pauseRequested.current) { setPaused(true); return; }
        if (uploaded.has(index)) continue;
        await api(`/api/receivables/imports/${encodeURIComponent(staging.snapshot.id)}/chunks/${index}`, { method: "PUT", body: JSON.stringify({ records: chunks[index] }) });
        receivedRows += chunks[index].length; setReceived(receivedRows);
      }
      if (pauseRequested.current) { setPaused(true); return; }
      const result = await api<ReceivablesImportReview>(`/api/receivables/imports/${encodeURIComponent(staging.snapshot.id)}/review`);
      setReview(result);
    } catch (cause) { setError(errorText(cause)); }
    finally { inFlight.current = false; setSending(false); setPausing(false); }
  }
  async function activate() {
    if (!status || !review?.ready || busy || inFlight.current) return;
    if (review.unmatchedCount > 0 || review.ambiguousCount > 0) {
      const impact = review.selectedTitleCount > 0
        ? `A carteira simples ficará com ${count(review.selectedTitleCount)} títulos identificados, no total de ${money(review.selectedBalanceCents)}.`
        : "Nenhum título da seleção foi identificado. A carteira simples ficará sem títulos identificados nesta posição.";
      if (!window.confirm(`${count(review.unmatchedCount)} entrada(s) não encontrada(s) e ${count(review.ambiguousCount)} com empresa ambígua ficarão fora dos valores. Isso não significa que foram recebidas ou que tenham saldo zero.\n\n${impact}\n\nDeseja ${base ? "ativar esta base" : "usar esta seleção"} mesmo assim?`)) return;
    }
    inFlight.current = true; setActivating(true); setError("");
    try {
      const active = await api<ReceivablesContext>(`/api/receivables/imports/${encodeURIComponent(status.snapshot.id)}/commit`, { method: "POST", body: JSON.stringify({ expectedRevision }) });
      const snapshot = base ? active.base : active.selection;
      if (snapshot?.status !== "complete" || snapshot.id !== status.snapshot.id) throw new Error("A posição ativa mudou durante a atualização. Reabra o painel para conferir a versão mais recente.");
      setStatus(current => current ? { ...current, snapshot, alreadyImported: true } : current);
      finish();
    } catch (cause) { setError(errorText(cause)); setReview(null); }
    finally { inFlight.current = false; setActivating(false); }
  }
  function downloadModel() {
    downloadText("modelo-carteira-simples.csv", "\uFEFFNOME_FANTASIA;NOTAFISCAL;DUPLICATA\r\nEMPRESA EMISSORA;12345;\r\nEMPRESA EMISSORA;67890;67890-02\r\n");
  }
  const total = parsed?.records.length || 1, percent = Math.min(100, Math.round(received / total * 100));
  const additionalWarnings = [...new Set(review?.warnings || [])].filter(warning => {
    const normalized = warning.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (review?.coversWholeBase && normalized.includes("100% dos titulos")) return false;
    if (review?.groupFallbackCount && normalized.includes("cliente(s) sem grupo economico")) return false;
    if (review?.unmatchedCount && normalized.includes("regra(s) nao encontrada(s) nesta posicao")) return false;
    if (review?.ambiguousCount && normalized.includes("regra(s) com empresa ambigua")) return false;
    return true;
  });

  return <Modal title={base ? "Atualizar base de recebíveis" : "Selecionar notas da carteira simples"} eyebrow="FINANCEIRO · CONTAS A RECEBER" onClose={close} wide closeDisabled={busy}>
    <div className="rec-import-body" aria-busy={busy}>
      <p className="rec-import-intro">{base ? "Envie a posição completa do ERP. Confira os títulos e os valores antes de ativar esta atualização." : "Envie a lista de notas que devem entrar na sua previsão. A empresa é o nome fantasia da emissora da nota."}</p>
      {!base && <div className="rec-import-model"><p><strong>NOME_FANTASIA + NOTAFISCAL</strong> selecionam todas as parcelas da nota. Preencha <strong>DUPLICATA</strong> apenas para escolher uma parcela específica.</p><button className="button secondary" type="button" onClick={downloadModel} disabled={busy}><Download size={16}/>Baixar modelo CSV</button></div>}
      {error && <ErrorNotice>{error}{status && !completed && " As partes já recebidas serão aproveitadas ao conferir novamente."}</ErrorNotice>}
      {!parsed && <label className="rec-import-picker"><Upload size={30} strokeWidth={1.5}/><strong>{reading ? "Lendo e conferindo o arquivo…" : base ? "Escolher CSV do ERP" : "Escolher CSV ou XLSX da seleção"}</strong><span>Até {count(RECEIVABLES_LIMITS.rows)} linhas · 50 MB</span><input ref={inputRef} type="file" accept={base ? ".csv,text/csv" : ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"} disabled={busy} aria-label={base ? "Selecionar CSV de recebíveis" : "Selecionar lista de notas"} onChange={event => void selectFile(event.target.files?.[0])}/>{reading && <LoaderCircle className="spin" size={22}/>}</label>}
      {parsed && <>
        <div className="rec-import-file"><FileSpreadsheet size={25}/><div><strong>{parsed.fileName}</strong><span>{count(parsed.totalRows)} registros · {parsed.encoding}{parsed.sheetName ? ` · ${parsed.sheetName}` : ""} · {(parsed.fileSize / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB</span></div><button className="icon-button" type="button" aria-label="Escolher outro arquivo" disabled={busy} onClick={reset}><X size={18}/></button></div>
        {completed ? <div className="rec-import-note rec-import-success"><CheckCircle2 size={20}/><p><strong>{base ? "Este arquivo já foi importado." : "Este arquivo, com estes vínculos de empresas, já foi importado."}</strong> O reenvio não duplica títulos e não reativa uma posição antiga. A atualização consta no histórico.{!base && " Para conferir outros vínculos, selecione o mesmo arquivo novamente."}</p></div> : <>
          <div className="rec-import-options"><label>Data desta posição<input type="date" required value={asOfDate} disabled={busy || !!status} onChange={event => setAsOfDate(event.target.value)}/></label><p>{base ? "No painel, os títulos usam a prorrogação válida ou o vencimento original. A data acima identifica o arquivo no histórico." : `A conferência usa a base de ${dateLabel(context.base?.asOfDate || "")} e apresenta o saldo das notas encontradas.`}</p></div>
          {!base && <fieldset className="rec-import-modes" disabled={busy || !!status}><legend>Como aplicar a lista?</legend><label className={mode === "replace" ? "selected" : ""}><input type="radio" name="receivables-selection-mode" checked={mode === "replace"} onChange={() => setMode("replace")}/><span><strong>Substituir seleção</strong><small>A carteira passa a acompanhar somente esta lista.</small></span></label><label className={mode === "add" ? "selected" : ""}><input type="radio" name="receivables-selection-mode" checked={mode === "add"} onChange={() => setMode("add")}/><span><strong>Adicionar à seleção</strong><small>Inclui as notas e preserva as que já estão selecionadas.</small></span></label></fieldset>}
          {!base && !!selectionCompanies.length && <section className="rec-import-companies" aria-labelledby="receivables-company-heading">
            <div className="rec-import-company-heading"><div><h3 id="receivables-company-heading">Confira as empresas da lista</h3><p>Vincule um nome diferente à empresa emissora correta. O vínculo vale somente para esta importação.</p></div>{status && <button className="button secondary" type="button" disabled={busy} onClick={reviseCompanies}>Revisar vínculos</button>}</div>
            <p className="rec-import-company-base">Empresas da base: <strong>{context.base?.fileName}</strong> · posição de {dateLabel(context.base?.asOfDate || "")}</p>
            {companyLoading && <div className="rec-import-company-loading" role="status"><LoaderCircle size={16} className="spin"/>Carregando empresas da base…</div>}
            {companyError && <div className="rec-import-company-error"><ErrorNotice>{companyError}</ErrorNotice><button className="button secondary" type="button" disabled={busy} onClick={() => setCompanyRetry(value => value + 1)}>Tentar novamente</button></div>}
            <fieldset className="rec-import-company-fields" disabled={busy || !!status || !companiesReady}>
              <legend className="sr-only">Vínculo das empresas informadas no arquivo</legend>
              {selectionCompanies.map(company => {
                const selected = companyMappings.get(company.aliasKey) || "";
                const sameNames = companyOptions?.companies.filter(option => normalizeReceivableText(option.label) === company.aliasKey) || [];
                return <div className="rec-import-company-row" key={company.aliasKey}>
                  <div className="rec-import-company-source"><span>Nome no arquivo</span><strong>{company.inputAlias}</strong><small>{count(company.rowCount)} registro(s)</small></div>
                  <label><span>Empresa emissora na base</span><select value={selected} aria-label={`Empresa da base para ${company.inputAlias}`} onChange={event => {
                    const value = event.target.value;
                    setCompanyMappings(previous => { const next = new Map(previous); if (value) next.set(company.aliasKey, value); else next.delete(company.aliasKey); return next; });
                  }}><option value="">{sameNames.length === 1 ? "Usar o mesmo nome do arquivo" : "Manter nome do arquivo, sem vínculo manual"}</option>{companyOptions?.companies.map(option => <option value={option.value} key={option.value}>{option.label} · código {option.value}</option>)}</select><small>{selected ? "Vínculo escolhido por você. As notas serão conferidas nesta empresa." : !companiesReady ? "Aguardando a lista de empresas da base." : sameNames.length === 1 ? "Há uma empresa com este nome. A conferência validará as notas e parcelas." : sameNames.length > 1 ? "Mais de uma empresa usa este nome. Escolha o código correto ou mantenha a pendência para conferência." : "O nome é diferente dos nomes exibidos na base. Escolha a emissora correta ou mantenha o nome para conferência."}</small></label>
                </div>;
              })}
            </fieldset>
            <p className="rec-import-company-help">Nomes iguais são conferidos diretamente. Nenhuma empresa é vinculada por semelhança; registros sem correspondência permanecem como pendências.{status && " Para alterar os vínculos deste arquivo, use Revisar vínculos e envie para uma nova conferência."}</p>
          </section>}
          <section className="rec-import-section"><h3>Conferência do arquivo</h3><div className="rec-import-stats"><div><span>{base ? "Títulos válidos" : "Notas distintas"}</span><strong>{count(base ? parsed.records.length : parsed.uniqueNotes)}</strong></div><div><span>{base ? "Saldo na base" : "Linhas repetidas"}</span><strong>{base ? money(parsed.balanceCents) : count(parsed.duplicateRows)}</strong></div><div><span>{base ? "Notas distintas" : "Registros recebidos"}</span><strong>{count(base ? parsed.uniqueNotes : parsed.totalRows)}</strong></div></div></section>
          {!!parsed.skippedRows && <div className="rec-import-note"><Info size={17}/><p>{count(parsed.skippedRows)} linha(s) vazia(s) ou de rodapé foram identificadas e excluídas dos títulos e dos valores.</p></div>}
          {!base && parsed.duplicateRows > 0 && <div className="rec-import-note"><Info size={17}/><p>As {count(parsed.duplicateRows)} repetição(ões) da lista serão consolidadas. Selecionar uma nota repetida não soma o valor novamente.</p></div>}
          {!!parsed.errorCount && <ErrorNotice>{count(parsed.errorCount)} registro(s) precisam de correção para preservar os valores financeiros. Veja as linhas abaixo e envie o arquivo corrigido.</ErrorNotice>}
          {!!parsed.issues.length && <details className="rec-import-issues" open={parsed.errorCount > 0}><summary>{count(parsed.errorCount)} erro(s) · {count(parsed.warningCount)} aviso(s)</summary><ul>{parsed.issues.map((item, index) => <li key={`${item.row}-${index}`}><strong>{item.row ? `Linha ${count(item.row)} · ` : "Arquivo · "}</strong>{item.message.replace(/^Linha \d+: /, "")}</li>)}</ul>{parsed.errorCount + parsed.warningCount > parsed.issues.length && <p>Exibindo as primeiras {count(parsed.issues.length)} ocorrências.</p>}</details>}
          {base && !!parsed.typeTotals?.length && <section className="rec-import-section"><h3>Tipos de título preservados</h3><div className="rec-import-scroll"><table className="rec-import-table"><thead><tr><th>Tipo de título</th><th className="numeric">Títulos</th><th className="numeric">Saldo</th></tr></thead><tbody>{parsed.typeTotals.map(type => <tr key={type.titleType}><td>{type.titleType}</td><td className="numeric">{count(type.count)}</td><td className="numeric">{money(type.balanceCents)}</td></tr>)}</tbody></table></div></section>}
          {!review && <details className="rec-import-preview"><summary>Ver primeiras {parsed.preview.length} linhas válidas</summary><div className="rec-import-scroll"><table className="rec-import-table"><thead><tr><th>Empresa / nota</th><th>{base ? "Duplicata / cliente" : "Parcela"}</th>{base && <><th>Vencimento efetivo</th><th className="numeric">Saldo</th></>}</tr></thead><tbody>{parsed.preview.map(row => <tr key={row.sourceRow}><td>{row.companyAlias}<small>NF {row.note}</small></td><td>{row.duplicata || "Todas as parcelas"}{base && <small>{(row as ReceivableTitle).clientName}</small>}</td>{base && <><td>{dateLabel((row as ReceivableTitle).effectiveDueOn)}</td><td className="numeric">{money((row as ReceivableTitle).balanceCents)}</td></>}</tr>)}</tbody></table></div></details>}
          {(sending || paused || received > 0) && <div className="rec-import-progress" role="status" aria-live="polite"><div><strong>{sending && <LoaderCircle className="spin" size={16}/>} {paused ? "Envio pausado" : received === total ? review ? "Conferência concluída" : "Conferindo o cruzamento…" : error ? "Envio aguardando retomada" : "Enviando em partes"}</strong><span>{percent}%</span></div><progress value={received} max={total} aria-label="Progresso do envio financeiro"/><small>{count(received)} de {count(parsed.records.length)} registros recebidos. A posição atual permanece disponível até a ativação.</small></div>}
          {review && <section className="rec-import-review" aria-label="Revisão da atualização"><div className="rec-import-review-title"><CheckCircle2 size={22}/><div><h3>{base ? "Base pronta para ativar" : "Seleção conferida na base"}</h3><p>{base ? `${count(review.titleCount)} títulos · ${count(review.noteCount)} notas` : `${count(review.selectedTitleCount)} títulos selecionados · ${count(review.selectedNoteCount)} notas`}</p></div></div><div className="rec-import-review-total"><span>{base ? "Saldo total da nova base" : "Saldo da carteira após esta seleção"}</span><strong>{money(base ? review.balanceCents : review.selectedBalanceCents)}</strong></div>
            {!!review.snapshot.companyMappings?.length && <section className="rec-import-section"><h3>Vínculos aplicados nesta conferência</h3><div className="rec-import-scroll"><table className="rec-import-table"><thead><tr><th>Nome no arquivo</th><th>Empresa emissora na base</th></tr></thead><tbody>{review.snapshot.companyMappings.map(mapping => <tr key={mapping.inputAlias}><td>{selectionCompanies.find(company => company.aliasKey === normalizeReceivableText(mapping.inputAlias))?.inputAlias || mapping.inputAlias}</td><td>{mapping.companyAlias}<small>Código {mapping.companyCode}</small></td></tr>)}</tbody></table></div></section>}
            {review.coversWholeBase && <div className="rec-import-note rec-import-warning"><Info size={20}/><p><strong>A lista seleciona 100% dos títulos da base.</strong> Se deseja retirar títulos antecipados, revise a lista ou ajuste as parcelas em Carteira simples. Você pode continuar com esta seleção.</p></div>}
            {review.groupFallbackCount > 0 && <div className="rec-import-note"><Info size={17}/><p>{count(review.groupFallbackCount)} cliente(s) sem grupo econômico usarão a própria razão social no painel.</p></div>}
            {(review.unmatchedCount > 0 || review.ambiguousCount > 0) && <div className="rec-import-note rec-import-warning"><Info size={20}/><p><strong>{count(review.unmatchedCount)} entrada(s) não encontrada(s) · {count(review.ambiguousCount)} com empresa ambígua.</strong> {base ? "O saldo da base acima inclui todos os títulos válidos. Na carteira simples entram apenas os títulos identificados pela seleção." : "Os valores acima incluem somente os títulos identificados."} Uma nota ausente não significa saldo zero nem recebimento. Revise as pendências abaixo ou continue mediante confirmação; elas continuarão sinalizadas no painel.</p></div>}
            {!!review.examples.length && <div className="rec-import-scroll"><table className="rec-import-table"><thead><tr><th>Empresa / NF</th><th>Pendência na conferência</th></tr></thead><tbody>{review.examples.map((item, index) => <tr key={`${item.company}-${item.note}-${index}`}><td>{item.company}<small>NF {item.note}{item.duplicata ? ` · parcela ${item.duplicata}` : ""}</small></td><td>{item.reason}</td></tr>)}</tbody></table></div>}
            {additionalWarnings.map(warning => <p className="rec-import-review-warning" key={warning}>{warning}</p>)}
            {!review.ready && <ErrorNotice>A conferência ainda não está pronta. Retome o envio para receber todas as partes antes de ativar.</ErrorNotice>}
          </section>}
          <p className="rec-import-footnote">{base ? "A nova base substitui a posição atual, mantendo o histórico e reaplicando a seleção de notas. Títulos ausentes não serão tratados como recebidos." : "Somente os títulos selecionados entram na carteira simples. Uma nota fora da seleção não será marcada como recebida ou antecipada."}</p>
        </>}
      </>}
    </div>
    <footer className="modal-footer rec-import-footer"><span>{review ? "Confira os valores antes de ativar" : "A posição atual fica preservada durante a conferência"}</span><div><button className="button secondary" type="button" disabled={busy} onClick={close}>{completed ? "Voltar ao painel" : "Fechar"}</button>{!completed && (sending ? <button className="button secondary" type="button" disabled={pausing} onClick={() => { pauseRequested.current = true; setPausing(true); }}><Pause size={16}/>{pausing ? "Pausando…" : "Pausar envio"}</button> : review?.ready ? <button className="button primary" type="button" disabled={busy} onClick={() => void activate()}>{activating ? <LoaderCircle className="spin" size={16}/> : <CheckCircle2 size={16}/>} {activating ? "Ativando…" : review.unmatchedCount > 0 || review.ambiguousCount > 0 ? "Continuar com pendências…" : base ? "Ativar nova base" : "Usar esta seleção"}</button> : <button className="button primary" type="button" disabled={busy || !parsed || !!parsed.errorCount || !parsed.records.length || !asOfDate || !companiesReady} onClick={() => void sendForReview()}>{status ? <Play size={16}/> : <Upload size={16}/>} {status ? "Retomar e conferir" : "Enviar para conferência"}</button>)}</div></footer>
  </Modal>;
}
