"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileDown, FileSpreadsheet, LoaderCircle, X } from "lucide-react";
import type { SalesDocument } from "@/lib/sales-types";
import { generateSalesExport, type SalesExportFormat, type SalesExportProgress } from "@/lib/sales-export-client";
import { errorText, safeFilename } from "@/lib/catalog-client";

export default function SalesExport({ document: salesDocument, disabled = false }: { document: SalesDocument; disabled?: boolean }) {
  const [progress, setProgress] = useState<SalesExportProgress | null>(null);
  const [format, setFormat] = useState<SalesExportFormat>("pdf");
  const [ready, setReady] = useState<{ url: string; filename: string; format: SalesExportFormat } | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(() => {
    active.current?.abort(); active.current = null;
    if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
    setProgress(null); setReady(null); setError(""); setMessage("");
    return () => {
      active.current?.abort(); active.current = null;
      if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
    };
  }, [salesDocument.id, salesDocument.revision]);

  async function generate(nextFormat: SalesExportFormat) {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setFormat(nextFormat); setReady(null); setError(""); setMessage("");
    if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
    setProgress({ done: 0, total: salesDocument.totals.lineCount, label: "Carregando os itens salvos…" });
    try {
      const result = await generateSalesExport(salesDocument, nextFormat, {
        signal: controller.signal,
        onProgress: value => { if (active.current === controller) setProgress(value); },
      });
      if (active.current !== controller || controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: result.mime }));
      objectUrl.current = url;
      const filename = `${safeFilename(salesDocument.code)}-${safeFilename(salesDocument.title)}.${result.extension}`;
      setReady({ url, filename, format: nextFormat });
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
    } catch (cause) {
      if (active.current !== controller) return;
      if (controller.signal.aborted) setMessage("Exportação cancelada. Você pode tentar novamente.");
      else setError(errorText(cause));
    } finally {
      if (active.current === controller) { active.current = null; setProgress(null); }
    }
  }
  function cancel() {
    active.current?.abort(); active.current = null; setProgress(null);
    setMessage("Exportação cancelada. Você pode tentar novamente.");
  }

  return <div className="sales-export">
    <div className="sales-export-actions">
      <button type="button" className="button secondary" disabled={disabled || !!progress} onClick={() => void generate("pdf")}>
        {progress && format === "pdf" ? <LoaderCircle size={16} className="spin"/> : <FileDown size={16}/>}
        {progress && format === "pdf" ? "Gerando PDF…" : "Baixar PDF"}
      </button>
      <button type="button" className="button secondary" disabled={disabled || !!progress} onClick={() => void generate("csv")}>
        {progress && format === "csv" ? <LoaderCircle size={16} className="spin"/> : <FileSpreadsheet size={16}/>}
        {progress && format === "csv" ? "Exportando…" : "Exportar CSV"}
      </button>
    </div>
    {progress && <div className="pdf-export-status" role="status" aria-live="polite">
      <div><span>{progress.label}</span><button type="button" className="text-button" onClick={cancel}><X size={14}/>Cancelar</button></div>
      <progress value={progress.done} max={Math.max(1, progress.total)} aria-label="Progresso da exportação"/>
      <span>{progress.done.toLocaleString("pt-BR")} de {progress.total.toLocaleString("pt-BR")} linhas</span>
    </div>}
    {ready && <div className="pdf-export-status" role="status">
      <strong>{ready.format === "pdf" ? "PDF pronto para salvar e imprimir" : "Planilha CSV pronta"}</strong>
      <p>{ready.format === "pdf" ? "Abra o arquivo baixado para imprimir. Se o download não começou, use o link abaixo." : "Todas as linhas desta revisão. No Excel, importe Referência, CPF/CNPJ e Telefone como Texto para preservar os códigos. Os totais do documento se repetem em cada linha; não devem ser somados."}</p>
      <a className="text-button" href={ready.url} download={ready.filename}><Download size={15}/>Baixar arquivo {ready.format.toUpperCase()}</a>
    </div>}
    {error && <div className="pdf-export-status pdf-export-error" role="alert">{error} Você pode tentar exportar novamente.</div>}
    {message && <div className="pdf-export-status" role="status">{message}</div>}
  </div>;
}
