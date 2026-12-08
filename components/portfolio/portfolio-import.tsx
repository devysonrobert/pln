"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Info, LoaderCircle, Pause, Play, Upload, X } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import { preparePortfolioFile, type PortfolioFileReader } from "@/lib/portfolio-reader-client";
import type { PortfolioFileReview } from "@/lib/portfolio-worker-types";
import { PORTFOLIO_LIMITS, type PortfolioImportInput, type PortfolioImportStatus, type PortfolioMeasures, type PortfolioSnapshot } from "@/lib/portfolio-types";
import { ErrorNotice, Modal } from "@/components/catalog/ui";
import { todayBrazil } from "@/components/sales/sales-ui";
import { count, dateLabel, money } from "./portfolio-ui";

type Progress = { current: number; total: number; phase: "sending" | "confirming" | "paused" };

export default function PortfolioImport({ onClose, onImported, onBusyChange, onDirtyChange }: { onClose: () => void; onImported: (snapshot: PortfolioSnapshot, existed: boolean) => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [parsed, setParsed] = useState<PortfolioFileReview | null>(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [asOfDate, setAsOfDate] = useState(todayBrazil);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [staging, setStaging] = useState<PortfolioImportStatus | null>(null);
  const [originalPosition, setOriginalPosition] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const pauseRequested = useRef(false);
  const prepared = useRef<PortfolioFileReader | null>(null);
  const readController = useRef<AbortController | null>(null);
  const sendController = useRef<AbortController | null>(null);
  const busy = reading || sending;

  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useEffect(() => { onDirtyChange?.(!!parsed); return () => onDirtyChange?.(false); }, [parsed, onDirtyChange]);
  useEffect(() => () => { readController.current?.abort(); sendController.current?.abort(); prepared.current?.dispose(); }, []);
  useEffect(() => {
    if (!busy && !parsed) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [busy, parsed]);

  function close() {
    if (inFlight.current || reading) return;
    if (parsed && !window.confirm(staging ? "O envio ainda não foi confirmado. Fechar esta revisão mantém a carteira atual. Você poderá selecionar o mesmo CSV para retomar. Deseja fechar?" : "Fechar a revisão deste CSV? A carteira atual permanece disponível.")) return;
    onClose();
  }
  function reset() {
    if (busy) return;
    if (staging && !window.confirm("Deseja escolher outro CSV? O envio anterior ainda não altera os indicadores da carteira.")) return;
    prepared.current?.dispose(); prepared.current = null;
    setParsed(null); setStaging(null); setOriginalPosition(null); setProgress(null); setError("");
    if (inputRef.current) inputRef.current.value = "";
  }
  async function selectFile(file: File | undefined) {
    if (!file || inFlight.current || reading || readController.current) return;
    const controller = new AbortController(); readController.current = controller;
    if (inputRef.current) inputRef.current.value = "";
    prepared.current?.dispose(); prepared.current = null;
    setReading(true); setParsed(null); setStaging(null); setOriginalPosition(null); setProgress(null); setError("");
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error("Selecione o arquivo CSV exportado do ERP.");
      if (file.size > PORTFOLIO_LIMITS.fileBytes) throw new Error("O CSV aceita até 50 MB. Exporte um arquivo dentro desse limite.");
      const result = await preparePortfolioFile(file, { signal: controller.signal });
      if (controller.signal.aborted || readController.current !== controller) { result.dispose(); return; }
      prepared.current = result; setParsed(result.review);
    } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
    finally { if (readController.current === controller) { readController.current = null; setReading(false); } }
  }
  async function send() {
    if (!parsed || parsed.errorCount || !parsed.validRows || inFlight.current || !asOfDate) return;
    const controller = new AbortController(); sendController.current = controller;
    inFlight.current = true; pauseRequested.current = false; setPausing(false); setSending(true); setError("");
    try {
      const reader = prepared.current;
      if (!reader || reader.review.fileHash !== parsed.fileHash) throw new Error("A revisão do arquivo não está mais disponível. Selecione o CSV novamente.");
      const input: PortfolioImportInput = { fileName: parsed.fileName, fileHash: parsed.fileHash, totalRows: parsed.totalRows, chunkCount: parsed.chunkCount, asOfDate, encoding: parsed.encoding, headers: parsed.headers };
      const status = await api<PortfolioImportStatus>("/api/portfolio/imports", { method: "POST", body: JSON.stringify(input), signal: controller.signal });
      setStaging(status);
      setAsOfDate(status.snapshot.asOfDate);
      setOriginalPosition(status.receivedChunks.length || status.snapshot.asOfDate !== asOfDate ? status.snapshot.asOfDate : null);
      if (status.snapshot.status === "complete" || status.alreadyImported) { onImported(status.snapshot, true); return; }
      const received = new Set(status.receivedChunks);
      let current = parsed.chunkRowCounts.reduce((sum, count, index) => sum + (received.has(index) ? count : 0), 0);
      setProgress({ current, total: parsed.totalRows, phase: "sending" });
      for (let index = 0; index < parsed.chunkCount; index++) {
        controller.signal.throwIfAborted();
        if (pauseRequested.current) { setProgress({ current, total: parsed.totalRows, phase: "paused" }); return; }
        if (received.has(index)) continue;
        const body = await reader.chunkBody(index);
        await api<{ received: true; index: number }>(`/api/portfolio/imports/${encodeURIComponent(status.snapshot.id)}/chunks/${index}`, { method: "PUT", body, signal: controller.signal });
        current += parsed.chunkRowCounts[index];
        setProgress({ current, total: parsed.totalRows, phase: "sending" });
      }
      if (pauseRequested.current) { setProgress({ current, total: parsed.totalRows, phase: "paused" }); return; }
      setProgress({ current, total: parsed.totalRows, phase: "confirming" });
      const snapshot = await api<PortfolioSnapshot>(`/api/portfolio/imports/${encodeURIComponent(status.snapshot.id)}/commit`, { method: "POST", body: "{}", signal: controller.signal });
      if (snapshot.status !== "complete") throw new Error("A confirmação ainda não foi concluída. Retome o envio para conferir o resultado.");
      onImported(snapshot, false);
    } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
    finally { if (sendController.current === controller) sendController.current = null; inFlight.current = false; setSending(false); }
  }
  const percent = progress ? Math.min(100, Math.round(progress.current / Math.max(1, progress.total) * 100)) : 0;

  return <Modal title="Atualizar carteira por CSV" eyebrow="VENDIDOS · FATURADOS · SALDO A FATURAR" onClose={close} wide closeDisabled={busy}>
    <div className="portfolio-import-body" aria-busy={busy}>
      <p className="portfolio-import-intro">Selecione o CSV exportado do ERP e confira os totais. Cada atualização guarda uma posição da carteira; o arquivo só entra nos indicadores após a confirmação completa.</p>
      {error && <ErrorNotice>{error}{staging && " Você pode retomar o envio; as partes já recebidas serão aproveitadas."}</ErrorNotice>}
      {!parsed && <label className="portfolio-file-picker"><Upload size={28} strokeWidth={1.5}/><strong>{reading ? "Lendo e conferindo o arquivo…" : "Selecione o CSV da carteira"}</strong><span>Até {count(PORTFOLIO_LIMITS.rows)} linhas · 50 MB · UTF-8 ou Windows-1252</span><input ref={inputRef} type="file" accept=".csv,text/csv" disabled={busy} aria-label="Selecionar CSV da carteira" onChange={event => void selectFile(event.target.files?.[0])}/>{reading && <LoaderCircle size={20} className="spin"/>}</label>}
      {parsed && <>
        <div className="portfolio-file-selected"><FileSpreadsheet size={25} strokeWidth={1.5}/><div><strong>{parsed.fileName}</strong><p>{count(parsed.totalRows)} linhas · {parsed.fileSize < 1024 * 1024 ? `${Math.max(1, Math.round(parsed.fileSize / 1024)).toLocaleString("pt-BR")} KB` : `${(parsed.fileSize / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`} · {parsed.encoding}</p></div><button type="button" className="icon-button" disabled={busy} aria-label="Escolher outro CSV" onClick={reset}><X size={17}/></button></div>
        <div className="portfolio-import-position"><label>Data desta posição<input type="date" value={asOfDate} required disabled={busy || !!staging} onChange={event => setAsOfDate(event.target.value)}/></label><p>Identifica esta atualização no histórico. Os meses dos indicadores são definidos pela coluna <strong>ENTREGA</strong> de cada pedido.</p></div>
        {originalPosition && <div className="portfolio-import-note"><Info size={16}/><p>Retomando a posição de <strong>{dateLabel(originalPosition)}</strong>. A data original é mantida e as partes já recebidas são aproveitadas.</p></div>}
        <section className="portfolio-import-section"><h3>Conferência do arquivo completo</h3><p>Totais de todas as linhas e anos deste CSV. Após importar, o painel abre em 2026, com SALDOS separado.</p><div className="portfolio-import-totals portfolio-table-scroll"><table className="portfolio-table"><thead><tr><th>Visão</th><th className="numeric">Vendidos</th><th className="numeric">Faturados</th><th className="numeric">Saldo a faturar</th></tr></thead><tbody><ScopeTotals label="Coleções · sem SALDOS" totals={parsed.scopes.regular}/><ScopeTotals label="SALDOS · sobras" totals={parsed.scopes.saldos}/><ScopeTotals label="Arquivo completo" totals={parsed.totals}/></tbody></table></div></section>
        {parsed.years.length > 1 && <div className="portfolio-import-note"><Info size={16}/><p>O arquivo contém entregas em {parsed.years.join(", ")}. Todos os anos serão preservados, e você poderá escolher o ano de entrega no painel.</p></div>}
        {parsed.duplicateRowCount > 0 && <div className="portfolio-import-note attention" role="status"><AlertTriangle size={16}/><p><strong>{count(parsed.duplicateRowCount)} {parsed.duplicateRowCount === 1 ? "linha repetida" : "linhas repetidas"} neste CSV.</strong> {parsed.duplicateRowCount === 1 ? "Ela é idêntica" : "Elas são idênticas"} a uma linha anterior em todas as colunas e {parsed.duplicateRowCount === 1 ? "entra" : "entram"} nos totais, como no ERP. Confira no Systêxtil antes de usar os números; as linhas estão nos avisos abaixo.</p></div>}
        {!!parsed.errorCount && <ErrorNotice>{count(parsed.errorCount)} inconsistência(s) impedem a importação. Corrija os dados indicados e selecione o CSV novamente.</ErrorNotice>}
        {!!parsed.issues.length && <details className="portfolio-import-issues" open={parsed.errorCount > 0}><summary>{count(parsed.errorCount)} erro(s) · {count(parsed.warningCount)} aviso(s) para conferência</summary><ul>{parsed.issues.map((issue, index) => <li key={`${issue.row}-${index}`}><strong>{issue.row > 0 ? `Linha ${count(issue.row)}: ` : "Arquivo: "}</strong>{issue.message}</li>)}</ul>{parsed.errorCount + parsed.warningCount > parsed.issues.length && <p>Exibindo as primeiras {count(parsed.issues.length)} ocorrências.</p>}</details>}
        <section className="portfolio-import-section"><h3>Prévia das primeiras {parsed.preview.length} linhas válidas</h3><div className="portfolio-import-totals portfolio-table-scroll"><table className="portfolio-table"><thead><tr><th>Pedido / grupo</th><th>Referência / cor</th><th>Entrega</th><th className="numeric">Vendidos</th><th className="numeric">Faturados</th><th className="numeric">Saldo</th></tr></thead><tbody>{parsed.preview.map(row => <tr key={row.sourceRow}><td>{row.orderCode}<small className="sales-table-caption">{row.economicGroup}</small></td><td>{row.reference}<small className="sales-table-caption">{row.color || row.colorCode}</small></td><td>{dateLabel(row.deliveryDate)}</td><td className="numeric">{count(row.soldQuantity)}</td><td className="numeric">{count(row.invoicedQuantity)}</td><td className="numeric">{count(row.balanceQuantity)}</td></tr>)}</tbody></table></div></section>
        <div className="portfolio-import-note"><CheckCircle2 size={16}/><p>O CSV atualiza uma posição completa. Reenviar o mesmo arquivo não duplica os indicadores. A coleção <strong>SALDOS</strong> fica em uma visão própria, e as posições anteriores continuam no histórico.</p></div>
        {progress && <div className="portfolio-progress" role="status" aria-live="polite"><div><strong>{sending && <LoaderCircle size={15} className="spin"/>}{progress.phase === "confirming" ? "Conferindo e confirmando a posição…" : progress.phase === "paused" ? "Envio pausado" : error ? "Envio aguardando retomada" : "Enviando a carteira…"}</strong><span>{percent}%</span></div><progress aria-label="Progresso de importação da carteira" value={progress.current} max={Math.max(1, progress.total)}/><small>{count(progress.current)} de {count(progress.total)} linhas recebidas. {progress.phase === "confirming" ? "A nova posição ficará disponível após esta conferência." : "Você pode pausar e retomar. A posição anterior permanece disponível até a confirmação."}</small></div>}
      </>}
    </div>
    <footer className="modal-footer portfolio-import-footer"><span>{parsed ? `${count(parsed.totalRows)} linhas para conferir` : "Importação da carteira comercial"}</span><div>{reading && <button type="button" className="button secondary" onClick={() => readController.current?.abort()}><X size={15}/>Cancelar leitura</button>}<button type="button" className="button secondary" disabled={busy} onClick={close}>Fechar</button>{sending && progress?.phase !== "confirming" ? <button type="button" className="button secondary" disabled={pausing} onClick={() => { pauseRequested.current = true; setPausing(true); }}><Pause size={15}/>{pausing ? "Pausando…" : "Pausar"}</button> : <button type="button" className="button primary" disabled={busy || !parsed || !!parsed.errorCount || !parsed.validRows || !asOfDate} onClick={() => void send()}>{sending ? <LoaderCircle className="spin" size={16}/> : staging ? <Play size={15}/> : <Upload size={16}/>}<span>{sending ? "Confirmando…" : staging ? "Retomar envio" : "Confirmar importação"}</span></button>}</div></footer>
  </Modal>;
}

function ScopeTotals({ label, totals }: { label: string; totals: PortfolioMeasures }) {
  return <tr><td><strong>{label}</strong><small className="sales-table-caption">{count(totals.rowCount)} linhas</small></td><td className="numeric"><strong>{money(totals.soldValueCents)}</strong><small>{count(totals.soldQuantity)} peças</small></td><td className="numeric"><strong>{money(totals.invoicedValueCents)}</strong><small>{count(totals.invoicedQuantity)} peças</small></td><td className="numeric"><strong>{money(totals.balanceValueCents)}</strong><small>{count(totals.balanceQuantity)} peças</small></td></tr>;
}
