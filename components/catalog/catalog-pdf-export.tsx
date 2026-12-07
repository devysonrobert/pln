"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileDown, LoaderCircle, X } from "lucide-react";
import type { CatalogDetail } from "@/lib/catalog-types";
import { generateCatalogPdf, type CatalogPdfProgress } from "@/lib/catalog-pdf-client";
import { errorText, safeFilename } from "@/lib/catalog-client";

type ReadyPdf = { url: string; name: string; missingCount: number; missingReferences: string[] };

export default function CatalogPdfExport({ catalog }: { catalog: CatalogDetail }) {
  const [progress, setProgress] = useState<CatalogPdfProgress | null>(null);
  const [ready, setReady] = useState<ReadyPdf | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const downloadUrl = useRef<string | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current);
  }, []);

  async function generate() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress({ done: 0, total: catalog.items.length, label: "Preparando o PDF…" });
    setMessage("");
    setError("");
    setReady(null);
    if (downloadUrl.current) { URL.revokeObjectURL(downloadUrl.current); downloadUrl.current = null; }
    try {
      const result = await generateCatalogPdf(catalog, {
        signal: controller.signal,
        onProgress: value => { if (active.current === controller) setProgress(value); },
      });
      if (active.current !== controller || controller.signal.aborted) return;
      const blob = new Blob([new Uint8Array(result.bytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      downloadUrl.current = url;
      const name = safeFilename(catalog.name) + ".pdf";
      setReady({ url, name, missingCount: result.missingPhotos.length, missingReferences: [...new Set(result.missingPhotos.map(photo => photo.reference))] });
      // Keep a visible link as well: some embedded browsers defer automatic downloads.
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (cause) {
      if (active.current !== controller) return;
      if (controller.signal.aborted) setMessage("Geração cancelada. Você pode tentar novamente.");
      else if (cause instanceof Error && cause.name === "TimeoutError") setError("A geração demorou mais que o esperado. Tente novamente ou divida o catálogo em seleções menores.");
      else setError(errorText(cause));
    } finally {
      if (active.current === controller) { active.current = null; setProgress(null); }
    }
  }

  function cancel() {
    active.current?.abort();
    active.current = null;
    setProgress(null);
    setMessage("Geração cancelada. Você pode tentar novamente.");
  }

  return <div className="catalog-pdf-export">
    <button type="button" className="button primary" disabled={!catalog.items.length || !!progress} onClick={generate}>
      {progress ? <LoaderCircle size={17} className="spin"/> : <FileDown size={17}/>}
      {progress ? "Gerando PDF…" : "Baixar PDF"}
    </button>
    {progress && <div className="pdf-export-status" role="status" aria-live="polite">
      <div><span>{progress.label}</span><button type="button" className="text-button" onClick={cancel}><X size={14}/>Cancelar</button></div>
      <progress aria-label="Progresso da geração do PDF" value={progress.done} max={progress.total}/>
      <span>{progress.done} de {progress.total} referências preparadas</span>
    </div>}
    {ready && <div className="pdf-export-status" role="status">
      <strong>{ready.missingCount ? "PDF gerado com fotos indisponíveis" : "PDF pronto para salvar e imprimir"}</strong>
      {ready.missingCount > 0 ? <p>{ready.missingCount} foto(s) não carregada(s) nas referências {ready.missingReferences.join(", ")}. O PDF sinaliza essas imagens. Tente gerar novamente para incluí-las.</p> : <p>Abra o arquivo baixado para imprimir. Se o download não começou, use o link abaixo.</p>}
      <a className="text-button" href={ready.url} download={ready.name}><Download size={15}/>Baixar arquivo PDF</a>
    </div>}
    {error && <div className="pdf-export-status pdf-export-error" role="alert">{error} Clique em Baixar PDF para tentar novamente.</div>}
    {message && <div className="pdf-export-status" role="status">{message}</div>}
  </div>;
}
