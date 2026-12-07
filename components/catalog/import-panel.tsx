"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Upload, FolderOpen, FileSpreadsheet, Download, ImagePlus, ArrowRight, Check, AlertCircle, LoaderCircle, X, ChevronLeft, ChevronRight, Info } from "lucide-react";
import type { PhotoView, Product, ProductInput, ProductPhoto } from "@/lib/catalog-types";
import { api, errorText, downloadText } from "@/lib/catalog-client";
import { CSV_IMPORT_MAX_BYTES, CSV_IMPORT_MAX_ROWS, PHOTO_IMPORT_MAX_REFERENCES, PHOTO_IMPORT_MAX_FILES, PHOTO_IMPORT_MAX_FILE_BYTES } from "@/lib/catalog-import-limits";
import { guessPhoto, parseProductCsv, templateCsv } from "./import-utils";
import { emptyCsvCheckpoint, importCsvBatches, type CsvBatchResult } from "./csv-batch-import";
import { importPhotoBatch, photoReferenceCount, validatePhotoBatch } from "./photo-batch-import";
import { ErrorNotice, views } from "./ui";

type PhotoDraft = { id: number; file: File; preview: string; reference: string; view: PhotoView; selected: boolean; status: "pending" | "done" | "duplicate" | "error"; error?: string };

export default function ImportPanel({ onChanged, onReferences, onBusyChange, onDirtyChange }: { onChanged: () => void; onReferences: () => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [mode, setMode] = useState<"photos" | "csv">("photos");
  const [drafts, setDrafts] = useState<PhotoDraft[]>([]);
  const draftsRef = useRef<PhotoDraft[]>([]);
  const [reviewPage, setReviewPage] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState("");
  const [csv, setCsv] = useState<{ name: string; products: ProductInput[]; errors: string[] } | null>(null);
  const [csvProgress, setCsvProgress] = useState(emptyCsvCheckpoint);
  const [csvHasStarted, setCsvHasStarted] = useState(false);
  const [readingCsv, setReadingCsv] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const cancel = useRef(false);
  const images = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);
  const pendingPhotos = drafts.some(draft => draft.selected && draft.status !== "done" && draft.status !== "duplicate");
  const pendingCsv = !!csv && csv.products.length > csvProgress.done;
  const pendingImport = pendingPhotos || pendingCsv;
  useEffect(() => { draftsRef.current = drafts; }, [drafts]);
  useEffect(() => () => { draftsRef.current.forEach(draft => URL.revokeObjectURL(draft.preview)); cancel.current = true; }, []);
  useEffect(() => { onBusyChange?.(busy || readingCsv); return () => onBusyChange?.(false); }, [busy, readingCsv, onBusyChange]);
  useEffect(() => { onDirtyChange?.(pendingImport); return () => onDirtyChange?.(false); }, [pendingImport, onDirtyChange]);
  useEffect(() => {
    if (!busy && !pendingImport) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, pendingImport]);

  function selectFiles(list: FileList | null) {
    if (!list?.length) return;
    setError(""); setSummary(""); setReviewPage(1);
    const valid = Array.from(list).filter(file => /^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name));
    const oversized = valid.filter(file => file.size > PHOTO_IMPORT_MAX_FILE_BYTES);
    const selected = valid.filter(file => file.size <= PHOTO_IMPORT_MAX_FILE_BYTES);
    if (selected.length > PHOTO_IMPORT_MAX_FILES) {
      setError(`Você selecionou ${selected.length.toLocaleString("pt-BR")} imagens válidas. Escolha até ${PHOTO_IMPORT_MAX_FILES.toLocaleString("pt-BR")} fotos para até ${PHOTO_IMPORT_MAX_REFERENCES.toLocaleString("pt-BR")} peças por lote. Nenhum arquivo desta seleção foi importado.`);
      if (images.current) images.current.value = "";
      if (folder.current) folder.current.value = "";
      return;
    }
    if (pendingPhotos && !window.confirm("Há fotos ainda não confirmadas neste lote. Deseja substituir a seleção e descartar sua revisão?")) {
      if (images.current) images.current.value = "";
      if (folder.current) folder.current.value = "";
      return;
    }
    draftsRef.current.forEach(draft => URL.revokeObjectURL(draft.preview));
    setDrafts(selected.map((file, id) => {
      const guessed = guessPhoto(file.name);
      if (!guessed.reference && file.webkitRelativePath) {
        const parents = file.webkitRelativePath.split("/").slice(0, -1).reverse();
        for (const parent of parents) { const found = guessPhoto(parent + ".jpg"); if (found.reference) { guessed.reference = found.reference; break; } }
      }
      return { id, file, preview: URL.createObjectURL(file), ...guessed, selected: true, status: "pending" };
    }));
    const notices = [];
    if (list.length - valid.length) notices.push(`${list.length - valid.length} arquivo(s) de formato não aceito ignorado(s).`);
    if (oversized.length) notices.push(`${oversized.length} foto(s) acima de 15 MB ignorada(s).`);
    if (!selected.length) notices.push("Nenhuma imagem válida encontrada. Use JPG, PNG ou WebP com até 15 MB.");
    setNotice(notices.join(" "));
    if (images.current) images.current.value = "";
    if (folder.current) folder.current.value = "";
  }
  function changeDraft(id: number, patch: Partial<PhotoDraft>) { setDrafts(old => old.map(draft => draft.id === id ? { ...draft, ...patch } : draft)); }
  async function importPhotos() {
    if (busy) return;
    const pending = drafts.filter(draft => draft.selected && draft.status !== "done" && draft.status !== "duplicate");
    if (!pending.length) return;
    try { validatePhotoBatch(drafts.filter(draft => draft.selected)); } catch (e) { setError(errorText(e)); return; }
    setBusy(true); setError(""); setSummary(""); setStopRequested(false); cancel.current = false; setProgress({ done: 0, total: pending.length });
    try {
      const result = await importPhotoBatch(pending, {
        ensureProduct: async reference => (await api<Product>("/api/products", { method: "POST", body: JSON.stringify({ reference }) })).id,
        upload: async (draft, productId) => {
          const form = new FormData(); form.append("file", draft.file); form.append("view", draft.view);
          return api<ProductPhoto & { duplicate?: boolean }>(`/api/products/${productId}/photos`, { method: "POST", body: form });
        },
        onResult: (draft, result) => changeDraft(draft.id, result),
        onProgress: setProgress,
        shouldStop: () => cancel.current,
      });
      setSummary(`${result.added.toLocaleString("pt-BR")} foto(s) importada(s)${result.duplicates ? ` · ${result.duplicates.toLocaleString("pt-BR")} repetida(s), já no acervo` : ""}${result.failed ? ` · ${result.failed.toLocaleString("pt-BR")} com erro (veja a revisão abaixo)` : ""}${result.stopped ? " · importação pausada; continue para enviar as restantes" : ""}.`);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); setStopRequested(false); onChanged(); }
  }
  async function selectCsv(file: File | undefined) {
    if (!file || busy || readingCsv) return;
    setError(""); setSummary("");
    if (csvInput.current) csvInput.current.value = "";
    if (file.size > CSV_IMPORT_MAX_BYTES) {
      setError(`Use um CSV de até ${CSV_IMPORT_MAX_BYTES / 1024 / 1024} MB e ${CSV_IMPORT_MAX_ROWS.toLocaleString("pt-BR")} linhas de dados por importação.`);
      return;
    }
    if (pendingCsv && !window.confirm("Há linhas ainda não confirmadas na planilha atual. Deseja substituí-la?")) return;
    setReadingCsv(true);
    try {
      setCsv({ name: file.name, ...parseProductCsv(await file.text()) });
      setCsvProgress(emptyCsvCheckpoint());
      setCsvHasStarted(false);
      setStopRequested(false);
    } catch (e) { setError(errorText(e)); }
    finally { setReadingCsv(false); }
  }
  function removeCsv() {
    setCsv(null); setCsvProgress(emptyCsvCheckpoint()); setCsvHasStarted(false);
    setStopRequested(false); setError(""); setSummary("");
  }
  async function importCsv() {
    if (!csv?.products.length || busy || readingCsv) return;
    setBusy(true); setError(""); setSummary(""); setCsvHasStarted(true);
    setStopRequested(false); cancel.current = false;
    try {
      const result = await importCsvBatches(csv.products, {
        checkpoint: csvProgress,
        sendBatch: products => api<CsvBatchResult>("/api/import", { method: "POST", body: JSON.stringify({ products }) }),
        onProgress: setCsvProgress,
        shouldStop: () => cancel.current,
      });
      setCsvProgress({ done: result.done, created: result.created, updated: result.updated, countsExact: result.countsExact });
      if (result.status === "complete") {
        const processed = result.done.toLocaleString("pt-BR");
        const details = result.countsExact ? ` ${result.created.toLocaleString("pt-BR")} criada(s) e ${result.updated.toLocaleString("pt-BR")} atualizada(s).` : "";
        setSummary(`Importação concluída: ${processed} referência(s) processada(s).${details}`);
        setCsv(null); setCsvHasStarted(false); setCsvProgress(emptyCsvCheckpoint());
      } else if (result.status === "failed") {
        setError(`${errorText(result.error)} O progresso confirmado foi mantido. Clique em “Continuar importação” para retomar.`);
      }
      // A failed response may still have committed data; refresh the acervo too.
      onChanged();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); setStopRequested(false); }
  }
  const selectedCount = drafts.filter(draft => draft.selected && draft.status !== "done" && draft.status !== "duplicate").length;
  const selectedReferences = photoReferenceCount(drafts.filter(draft => draft.selected));
  const tooManyPieces = selectedReferences > PHOTO_IMPORT_MAX_REFERENCES;
  const reviewPages = Math.ceil(drafts.length / 20);
  return <div className="import-area">
    <div className="segmented import-tabs" role="group" aria-label="Tipo de importação"><button aria-pressed={mode === "photos"} className={mode === "photos" ? "active" : ""} disabled={busy || readingCsv} onClick={() => { setMode("photos"); setError(""); }}><ImagePlus size={17}/>Fotos e pastas</button><button aria-pressed={mode === "csv"} className={mode === "csv" ? "active" : ""} disabled={busy || readingCsv} onClick={() => { setMode("csv"); setError(""); }}><FileSpreadsheet size={17}/>Planilha CSV</button></div>
    {error && <ErrorNotice>{error}</ErrorNotice>}
    {summary && <div className="success-notice" role="status"><Check size={19}/><span>{summary}</span><button className="text-button" onClick={onReferences}>Ver acervo <ArrowRight size={15}/></button></div>}
    {mode === "photos" ? <>
      <section className="upload-zone" onDragOver={event => { event.preventDefault(); }} onDrop={event => { event.preventDefault(); if (!busy) selectFiles(event.dataTransfer.files); }}>
        <div className="upload-symbol"><Upload size={29} strokeWidth={1.5}/></div><h2>Traga as fotos do seu acervo</h2><p>Arraste imagens para cá ou escolha uma pasta.<br/>Você revisa os códigos e os ângulos antes de importar.</p>
        <div className="button-row"><button className="button primary" disabled={busy} onClick={() => images.current?.click()}><ImagePlus size={17}/>Escolher fotos</button><button className="button secondary" disabled={busy} onClick={() => folder.current?.click()}><FolderOpen size={17}/>Escolher pasta</button></div>
        <span className="fine-print">Até {PHOTO_IMPORT_MAX_REFERENCES.toLocaleString("pt-BR")} peças por lote · até {PHOTO_IMPORT_MAX_FILES.toLocaleString("pt-BR")} fotos · JPG, PNG e WebP · até 15 MB por foto</span>
        <input ref={images} hidden type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => selectFiles(e.target.files)}/>
        <input ref={folder} hidden type="file" multiple {...({ webkitdirectory: "" } as InputHTMLAttributes<HTMLInputElement>)} onChange={e => selectFiles(e.target.files)}/>
      </section>
      <div className="import-note"><Info size={18}/><p>O nome do arquivo ajuda a sugerir o código e o ângulo. Exemplo: <strong>A2124_frente.jpg</strong>. A identificação é feita pelo nome, sem análise visual da peça. Pastas do computador ou da rede precisam ser selecionadas por você.</p></div>
      {notice && <div className="warning-notice" role="status"><AlertCircle size={18}/><span>{notice}</span></div>}
      {drafts.length > 0 && <section className="panel review-panel">
        <div className="section-line"><div><p className="eyebrow">ANTES DE IMPORTAR</p><h2>Revise suas imagens</h2><p>{selectedReferences.toLocaleString("pt-BR")} de {PHOTO_IMPORT_MAX_REFERENCES.toLocaleString("pt-BR")} peças selecionadas · até 4 fotos por referência. Arquivos repetidos são identificados pelo conteúdo.</p></div><span className="pill">{drafts.length.toLocaleString("pt-BR")} imagens</span></div>
        {tooManyPieces && <div className="warning-notice" role="alert"><AlertCircle size={18}/><span>Há {selectedReferences.toLocaleString("pt-BR")} peças selecionadas. Desmarque {Math.max(0, selectedReferences - PHOTO_IMPORT_MAX_REFERENCES).toLocaleString("pt-BR")} peça(s) para respeitar o limite de 1.000 por lote.</span></div>}
        {busy && <div className="import-progress"><div><span role="status">{stopRequested ? "Finalizando os envios em andamento" : "Importando"} {progress.done.toLocaleString("pt-BR")} de {progress.total.toLocaleString("pt-BR")}</span><button type="button" className="text-button" disabled={stopRequested} onClick={() => { cancel.current = true; setStopRequested(true); }}>{stopRequested ? "Pausando…" : "Pausar após os envios em andamento"}</button></div><progress aria-label="Progresso do upload das fotos" value={progress.done} max={progress.total}/></div>}
        <div className="table-scroll"><table className="review-table"><thead><tr><th><span className="sr-only">Selecionar</span></th><th>Imagem</th><th>Referência</th><th>Ângulo</th><th>Situação</th></tr></thead><tbody>{drafts.slice((reviewPage - 1) * 20, reviewPage * 20).map(draft => <tr key={draft.id}>
          <td><input type="checkbox" aria-label={`Importar ${draft.file.name}`} checked={draft.selected} disabled={busy || draft.status === "done" || draft.status === "duplicate"} onChange={e => changeDraft(draft.id, { selected: e.target.checked })}/></td>
          <td><div className="file-cell"><img src={draft.preview} alt=""/><div><strong title={draft.file.name}>{draft.file.name}</strong><small>{(draft.file.size / 1024 / 1024).toFixed(1)} MB</small></div></div></td>
          <td><input aria-label={`Referência de ${draft.file.name}`} value={draft.reference} maxLength={80} disabled={busy || draft.status === "done" || draft.status === "duplicate"} placeholder="Informe o código" onChange={e => changeDraft(draft.id, { reference: e.target.value.toUpperCase() })}/></td>
          <td><select aria-label={`Ângulo de ${draft.file.name}`} value={draft.view} disabled={busy || draft.status === "done" || draft.status === "duplicate"} onChange={e => changeDraft(draft.id, { view: e.target.value as PhotoView })}>{views.map(view => <option key={view.value} value={view.value}>{view.label}</option>)}</select></td>
          <td>{draft.status === "done" ? <span className="status-done"><Check size={14}/>Importada</span> : draft.status === "duplicate" ? <span className="muted">Já no acervo</span> : draft.status === "error" ? <span className="row-error">{draft.error}</span> : <span className="muted">{draft.reference ? "Pronta para importar" : "Código pendente"}</span>}</td>
        </tr>)}</tbody></table></div>
        <div className="review-footer"><div className="pagination"><button className="icon-button" aria-label="Página anterior" disabled={reviewPage <= 1} onClick={() => setReviewPage(page => page - 1)}><ChevronLeft size={18}/></button><span>{reviewPage} de {reviewPages}</span><button className="icon-button" aria-label="Próxima página" disabled={reviewPage >= reviewPages} onClick={() => setReviewPage(page => page + 1)}><ChevronRight size={18}/></button></div><button className="button primary" disabled={busy || selectedCount === 0 || tooManyPieces} onClick={importPhotos}>{busy ? <LoaderCircle size={17} className="spin"/> : <Upload size={17}/>}Importar {selectedCount.toLocaleString("pt-BR")} foto{selectedCount !== 1 ? "s" : ""}</button></div>
      </section>}
    </> : <>
      <section className="csv-intro panel"><div className="csv-icon"><FileSpreadsheet size={31} strokeWidth={1.4}/></div><div><h2>Seus dados, organizados por referência</h2><p>Importe códigos, descrições, tecidos, cores, tamanhos e coleção. No Excel, salve a planilha como <strong>CSV UTF-8</strong>.</p><div className="button-row"><button className="button primary" disabled={busy || readingCsv} onClick={() => csvInput.current?.click()}>{readingCsv ? <LoaderCircle size={17} className="spin"/> : <Upload size={17}/>} {readingCsv ? "Lendo CSV…" : "Escolher CSV"}</button><button className="button secondary" onClick={() => downloadText("modelo_referencias_pln.csv", templateCsv())}><Download size={17}/>Baixar modelo</button></div></div><input ref={csvInput} hidden type="file" accept=".csv,text/csv" onChange={e => selectCsv(e.target.files?.[0])}/></section>
      <div className="import-note"><Info size={18}/><p>A coluna <strong>Referência</strong> é obrigatória. Códigos já cadastrados terão os campos presentes no CSV atualizados, inclusive campos vazios. As fotos existentes são preservadas. Até <strong>{CSV_IMPORT_MAX_ROWS.toLocaleString("pt-BR")} linhas de dados</strong> por importação, além do cabeçalho.</p></div>
      {csv && <section className="panel review-panel"><div className="section-line"><div><p className="eyebrow">REVISÃO DA PLANILHA</p><h2>{csv.name}</h2><p>{csv.products.length.toLocaleString("pt-BR")} referência(s) válidas. Prévia das primeiras 8 linhas.</p></div><button className="icon-button" aria-label="Remover planilha selecionada" disabled={busy || readingCsv} onClick={removeCsv}><X size={19}/></button></div>
        {csv.errors.length > 0 && <div className="warning-notice"><AlertCircle size={18}/><div>{csv.errors.slice(0, 8).map((message, index) => <p key={index}>{message}</p>)}{csv.errors.length > 8 && <p>Mais {csv.errors.length - 8} aviso(s). Revise o arquivo original.</p>}</div></div>}
        {csvHasStarted && <div className="import-progress"><div><span role="status" aria-live="polite">{busy ? stopRequested ? "Finalizando etapa atual" : "Importando" : "Importação pausada"}: {csvProgress.done.toLocaleString("pt-BR")} de {csv.products.length.toLocaleString("pt-BR")} referências confirmadas</span>{busy && <button type="button" className="text-button" disabled={stopRequested} onClick={() => { cancel.current = true; setStopRequested(true); }}>{stopRequested ? "Parando…" : "Parar após esta etapa"}</button>}</div><progress aria-label="Progresso da importação CSV" value={csvProgress.done} max={csv.products.length}/>{!busy && <p className="fine-print">Continue para importar as referências restantes. O progresso é mantido enquanto esta tela permanecer aberta.</p>}</div>}
        {csv.products.length > 0 && <div className="table-scroll"><table><thead><tr><th>Referência</th><th>Nome</th><th>Categoria</th><th>Tecido</th><th>Cores</th></tr></thead><tbody>{csv.products.slice(0, 8).map((product, i) => <tr key={`${product.reference}-${i}`}><td><strong>{product.reference}</strong></td><td>{product.name || "—"}</td><td>{product.category || "—"}</td><td>{product.fabric || "—"}</td><td>{product.colors || "—"}</td></tr>)}</tbody></table></div>}
        <div className="review-footer"><span className="fine-print">{csvHasStarted ? `${(csv.products.length - csvProgress.done).toLocaleString("pt-BR")} referência(s) aguardando confirmação.` : "Revise as informações antes de confirmar a importação."}</span><button className="button primary" disabled={busy || readingCsv || !csv.products.length} onClick={importCsv}>{busy ? <LoaderCircle size={17} className="spin"/> : <Upload size={17}/>} {busy ? "Importando…" : csvHasStarted ? "Continuar importação" : "Importar referências"}</button></div>
      </section>}
    </>}
  </div>;
}
