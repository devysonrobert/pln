"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Download, FileSpreadsheet, LoaderCircle, RefreshCw, Trash2, Upload } from "lucide-react";
import type { SalesKind } from "@/lib/sales-types";
import type { Product } from "@/lib/catalog-types";
import { api, errorText } from "@/lib/catalog-client";
import { normalizeCatalogReference, normalizeColorKey } from "@/lib/catalog-commercial";
import { calculateLineTotal, calculateSalesTotals, formatBRL, formatMoneyInput } from "@/lib/sales-money";
import { proposalCsvTemplate, validateProposalRow, type ParsedProposalImport, type ProposalImportRow } from "@/lib/sales-proposal-import";
import { readProposalFile } from "@/lib/sales-proposal-reader-client";
import { ErrorNotice, Modal } from "@/components/catalog/ui";
import { availableColorNames, draftProduct, type DraftProduct } from "./sales-editor-model";
import { ProductPhoto } from "./sales-products";
import "@/app/sales-proposal-import.css";

type ImportResult = { products: DraftProduct[]; metadata: { customerName: string; title: string }; fileName: string; lineCount: number };
type Props = { kind?: SalesKind; currentCustomerName: string; currentTitle: string; existingCount: number; onClose: () => void; onApply: (result: ImportResult) => void };
type RowField = "reference" | "color" | "quantityText" | "unitPriceText" | "notes";
type RowReview = ReturnType<typeof validateProposalRow> & { row: ProposalImportRow; product?: Product; duplicate?: string };
type DuplicateGroup = { entries: RowReview[]; sum: number | null; canConsolidate: boolean };
type Lookup = { products: Map<string, Product>; checked: Set<string> };
const PAGE_SIZE = 20;
const MAX_REFERENCES = 200;
const number = (value: number) => value.toLocaleString("pt-BR");
const referencesIn = (rows: readonly ProposalImportRow[]) => [...new Set(rows.map(row => normalizeCatalogReference(row.reference)).filter(Boolean))];

async function lookupReferences(rows: readonly ProposalImportRow[], signal: AbortSignal, onProgress: (label: string) => void): Promise<Lookup> {
  const references = referencesIn(rows).filter(reference => reference.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(reference));
  const products = new Map<string, Product>();
  const checked = new Set<string>();
  for (let offset = 0; offset < references.length; offset += 500) {
    signal.throwIfAborted();
    const batch = references.slice(offset, offset + 500);
    onProgress(`Conferindo ${number(batch.length)} referência(s) no acervo…`);
    const response = await api<{ products: Product[]; missing: string[] }>("/api/catalogs/resolve", { method: "POST", body: JSON.stringify({ references: batch }), signal });
    signal.throwIfAborted();
    for (const product of response.products) {
      const key = normalizeCatalogReference(product.reference);
      if (!batch.includes(key)) continue;
      if (products.has(key) && products.get(key)!.id !== product.id) throw new Error(`A referência ${key} corresponde a mais de uma peça. Confira o cadastro antes de importar.`);
      products.set(key, product);
    }
    batch.forEach(reference => checked.add(reference));
    onProgress(`${number(checked.size)} de ${number(references.length)} referências conferidas.`);
  }
  return { products, checked };
}

function duplicateReview(entries: RowReview[]): DuplicateGroup[] {
  const groups = new Map<string, RowReview[]>();
  for (const entry of entries) {
    const reference = normalizeCatalogReference(entry.row.reference);
    if (!reference) continue;
    const key = JSON.stringify([reference, normalizeColorKey(entry.row.color)]);
    const group = groups.get(key);
    if (group) group.push(entry); else groups.set(key, [entry]);
  }
  return [...groups.values()].filter(group => group.length > 1).map(group => {
    const first = group[0];
    let sum: number | null = null;
    if (group.every(entry => !entry.errors.length && entry.quantity !== null && entry.unitPriceCents === first.unitPriceCents && entry.row.notes.trim() === first.row.notes.trim())) {
      const total = group.reduce((value, entry) => value + BigInt(entry.quantity!), 0n);
      if (total <= BigInt(Number.MAX_SAFE_INTEGER)) {
        try { calculateLineTotal(Number(total), first.unitPriceCents); sum = Number(total); } catch { /* The rows remain editable when a sum is too large. */ }
      }
    }
    return { entries: group, sum, canConsolidate: sum !== null };
  });
}

export default function ProposalImport({ kind = "proposal", currentCustomerName, currentTitle, existingCount, onClose, onApply }: Props) {
  const isOrder = kind === "order";
  const [parsed, setParsed] = useState<ParsedProposalImport | null>(null);
  const [rows, setRows] = useState<ProposalImportRow[]>([]);
  const [customerName, setCustomerName] = useState(currentCustomerName);
  const [title, setTitle] = useState(currentTitle);
  const [lookup, setLookup] = useState<Lookup>({ products: new Map(), checked: new Set() });
  const [operation, setOperation] = useState<"read" | "lookup" | null>(null);
  const [progress, setProgress] = useState("");
  const [readError, setReadError] = useState("");
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [lookupError, setLookupError] = useState("");
  const [notice, setNotice] = useState("");
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const [replacementAccepted, setReplacementAccepted] = useState(false);
  const [sumAccepted, setSumAccepted] = useState(false);
  const [filter, setFilter] = useState<"all" | "errors" | "warnings">("all");
  const [page, setPage] = useState(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(rows);
  const controller = useRef<AbortController | null>(null);
  const operationSource = useRef<"file" | "recheck" | null>(null);
  const generation = useRef(0);
  const id = useId();
  const busy = operation !== null;
  useEffect(() => () => { generation.current++; controller.current?.abort(); }, []);

  const referenceCount = useMemo(() => referencesIn(rows).length, [rows]);
  const baseEntries = useMemo<RowReview[]>(() => rows.map(row => {
    const product = lookup.products.get(normalizeCatalogReference(row.reference));
    return { row, product, ...validateProposalRow(row, product, kind) };
  }), [rows, lookup.products, kind]);
  const duplicates = useMemo(() => duplicateReview(baseEntries), [baseEntries]);
  const entries = useMemo(() => {
    const repeated = new Map<string, string>();
    for (const group of duplicates) {
      const lines = group.entries.slice(0, 5).map(entry => number(entry.row.sourceRow)).join(", ");
      const message = `Referência e cor repetidas nas linhas ${lines}${group.entries.length > 5 ? " e outras" : ""}. ${group.canConsolidate ? "Corrija, exclua ou confirme a consolidação das quantidades." : "Revise quantidade, preço e observação; cada referência e cor deve ter uma única linha."}`;
      group.entries.forEach(entry => repeated.set(entry.row.id, message));
    }
    return baseEntries.map(entry => ({ ...entry, duplicate: repeated.get(entry.row.id), errors: repeated.has(entry.row.id) ? [...entry.errors, repeated.get(entry.row.id)!] : entry.errors }));
  }, [baseEntries, duplicates]);
  const errorRows = entries.filter(entry => entry.errors.length > 0).length;
  const warningRows = entries.filter(entry => entry.warnings.length > 0).length;
  const eligibleDuplicates = duplicates.filter(group => group.canConsolidate);
  const hasWarnings = warningRows > 0 || !!parsed?.warnings.length;
  const preview = useMemo(() => {
    const valid = entries.filter(entry => entry.errors.length === 0);
    const completeCount = valid.filter(entry => entry.quantity !== null && entry.unitPriceCents !== null).length;
    try { return { totals: calculateSalesTotals(valid.map(entry => ({ reference: entry.product?.reference || entry.row.reference, color: entry.row.color, quantity: entry.quantity, unitPriceCents: entry.unitPriceCents }))), validCount: valid.length, completeCount, error: "" }; }
    catch (error) { return { totals: null, validCount: valid.length, completeCount, error: errorText(error) }; }
  }, [entries]);
  const filtered = useMemo(() => entries.filter(entry => filter === "all" || (filter === "errors" ? entry.errors.length > 0 : entry.warnings.length > 0)), [entries, filter]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const limitError = referenceCount > MAX_REFERENCES ? `Esta planilha contém ${number(referenceCount)} referências distintas. Cada ${isOrder ? "pedido" : "proposta"} aceita até 200. Exclua linhas desta revisão ou divida a planilha em documentos menores.` : "";
  const metadataError = customerName.trim().length > 200 || title.trim().length > 200 || /[\u0000-\u001f\u007f]/u.test(customerName + title) ? "Use até 200 caracteres no nome do cliente e no título, sem quebras de linha." : "";
  const blocked = busy || !parsed || !rows.length || !!errorRows || !!limitError || !!lookupError || !!preview.error || !!metadataError || !!parsed.errors.length;
  const canApply = !blocked && !!customerName.trim() && (!hasWarnings || warningsAccepted) && (!existingCount || replacementAccepted);

  function resetConfirmations() { setWarningsAccepted(false); setReplacementAccepted(false); setSumAccepted(false); }
  function replaceRows(next: ProposalImportRow[]) { rowsRef.current = next; setRows(next); resetConfirmations(); }
  function begin(kind: "read" | "lookup", source: "file" | "recheck") {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    operationSource.current = source;
    const seq = ++generation.current;
    setOperation(kind); setNotice("");
    return { next, seq };
  }
  function close() { generation.current++; controller.current?.abort(); onClose(); }
  function cancelOperation() {
    generation.current++; controller.current?.abort(); setOperation(null); setProgress("");
    if (operationSource.current === "recheck") setLookupError("A conferência foi interrompida. Use Reconferir referências para concluí-la.");
    else setNotice(parsed ? "Leitura cancelada. A revisão anterior continua disponível." : "Leitura cancelada. Você pode escolher outra planilha.");
    operationSource.current = null;
  }
  function adoptFile(result: ParsedProposalImport, found: Lookup) {
    setParsed(result); replaceRows(result.rows.map(row => ({ ...row, errors: [...row.errors] })));
    setCustomerName(result.metadata.customerName || currentCustomerName); setTitle(result.metadata.title || currentTitle);
    setLookup(found); setLookupError(""); setPage(1); setFilter("all");
  }

  async function selectFile(file: File) {
    const { next, seq } = begin("read", "file");
    resetConfirmations(); setReadError(""); setFileErrors([]); setProgress("Lendo a planilha…");
    let phase: "read" | "lookup" = "read";
    let candidate: ParsedProposalImport | null = null;
    const report = (label: string) => { if (seq === generation.current) setProgress(label); };
    try {
      const result = await readProposalFile(file, { signal: next.signal, onProgress: report });
      if (seq !== generation.current) return;
      if (result.errors.length || !result.rows.length) {
        setReadError(`Confira o arquivo ${file.name} antes de continuar.${parsed ? " A revisão anterior foi preservada." : ""}`);
        setFileErrors(result.errors.length ? result.errors : ["A planilha não contém itens para importar."]);
        return;
      }
      candidate = result;
      if (referencesIn(result.rows).length > MAX_REFERENCES) {
        adoptFile(result, { products: new Map(), checked: new Set() });
        return;
      }
      phase = "lookup"; setOperation("lookup");
      const found = await lookupReferences(result.rows, next.signal, report);
      if (seq === generation.current) adoptFile(result, found);
    } catch (error) {
      if (seq !== generation.current || next.signal.aborted) return;
      if (phase === "read" || parsed) setReadError(`${errorText(error)}${parsed ? " A revisão anterior foi preservada. Escolha o arquivo novamente para tentar a conferência." : ""}`);
      else {
        if (candidate) adoptFile(candidate, { products: new Map(), checked: new Set() });
        setLookupError(errorText(error));
      }
    } finally { if (seq === generation.current) { setOperation(null); setProgress(""); operationSource.current = null; } }
  }

  async function recheckReferences(force = false) {
    if (busy || !rowsRef.current.length || referencesIn(rowsRef.current).length > MAX_REFERENCES) return;
    const selected = force ? rowsRef.current : rowsRef.current.filter(row => !lookup.checked.has(normalizeCatalogReference(row.reference)));
    if (!selected.length && !lookupError) return;
    const { next, seq } = begin("lookup", "recheck");
    resetConfirmations(); setLookupError(""); setProgress("Conferindo as referências no acervo…");
    try {
      const found = await lookupReferences(force || lookupError ? rowsRef.current : selected, next.signal, label => { if (seq === generation.current) setProgress(label); });
      if (seq !== generation.current) return;
      setLookup(previous => {
        const products = new Map(previous.products);
        for (const key of found.checked) products.delete(key);
        for (const [key, product] of found.products) products.set(key, product);
        return { products, checked: new Set([...previous.checked, ...found.checked]) };
      });
    } catch (error) { if (seq === generation.current && !next.signal.aborted) setLookupError(errorText(error)); }
    finally { if (seq === generation.current) { setOperation(null); setProgress(""); operationSource.current = null; } }
  }

  function changeRow(rowId: string, field: RowField, value: string) {
    replaceRows(rowsRef.current.map(row => row.id === rowId ? { ...row, [field]: value } : row));
    setNotice("");
  }
  function removeRow(row: ProposalImportRow) {
    replaceRows(rowsRef.current.filter(item => item.id !== row.id));
    setNotice(`Linha ${number(row.sourceRow)} excluída da revisão.`);
  }
  function consolidate() {
    if (!sumAccepted || busy || !eligibleDuplicates.length) return;
    const removed = new Set<string>();
    const quantities = new Map<string, string>();
    for (const group of eligibleDuplicates) {
      quantities.set(group.entries[0].row.id, String(group.sum));
      group.entries.slice(1).forEach(entry => removed.add(entry.row.id));
    }
    replaceRows(rowsRef.current.filter(row => !removed.has(row.id)).map(row => quantities.has(row.id) ? { ...row, quantityText: quantities.get(row.id)! } : row));
    setPage(1); setNotice(`${number(eligibleDuplicates.length)} grupo(s) consolidado(s). As quantidades foram somadas; confira os totais atualizados.`);
  }
  function downloadCsv() {
    const url = URL.createObjectURL(new Blob([proposalCsvTemplate(kind)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = isOrder ? "modelo_pedido_pln.csv" : "modelo_proposta_pln.csv";
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function apply() {
    if (!canApply || !parsed) return;
    const products = new Map<string, DraftProduct>();
    for (const entry of entries) {
      if (!entry.product || entry.errors.length) return;
      const product = products.get(entry.product.id) || { ...draftProduct(entry.product), variations: [] };
      // These products are freshly allocated for the result; review state stays immutable.
      product.variations.push({ key: crypto.randomUUID(), color: entry.row.color.trim(), quantity: entry.quantity === null ? "" : String(entry.quantity), price: formatMoneyInput(entry.unitPriceCents), notes: entry.row.notes.trim() });
      products.set(entry.product.id, product);
    }
    onApply({ products: [...products.values()], metadata: { customerName: customerName.trim(), title: title.trim() }, fileName: parsed.fileName, lineCount: rows.length });
  }
  function changePage(next: number) { setPage(next); tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }

  return <Modal title={isOrder ? "Importar pedido" : "Importar proposta"} eyebrow="ATENDIMENTO COMERCIAL" onClose={close} wide descriptionId={`${id}-intro`}>
    <div className="sales-proposal-import">
      <div className="proposal-import-scroll">
        <div className="proposal-import-intro" id={`${id}-intro`}><span><FileSpreadsheet size={24} strokeWidth={1.5}/></span><div><h3>Da planilha para o atendimento.</h3><p>{isOrder ? "Envie um único pedido por arquivo, para um único cliente. Revise os itens antes de confirmar; as fotos vêm do acervo." : "Envie os itens preenchidos, confira as peças e aplique ao rascunho. As fotos vêm das referências do seu acervo."}</p></div></div>

        <section className="proposal-import-upload" aria-labelledby={`${id}-file-heading`}>
          <div className="proposal-import-section-heading"><div><span className="proposal-import-step">01</span><h3 id={`${id}-file-heading`}>Escolha sua planilha</h3></div><span>XLSX ou CSV · até 5 MB</span></div>
          <div className="proposal-import-upload-content"><div><p>Use uma linha por referência e cor, com quantidade e preço unitário.</p><small>Até 10.000 linhas e 200 referências por {isOrder ? "pedido" : "proposta"}. O nome do cliente pode ser preenchido na revisão. {isOrder && "No Excel, mantenha Referência como texto para preservar zeros iniciais. Use uma única aba de itens por arquivo."}</small><div className="proposal-import-template-actions">{!isOrder && <a className="button secondary" href="/templates/modelo_proposta_pln.xlsx" download><Download size={16}/>Baixar modelo Excel</a>}<button type="button" className="button text" onClick={downloadCsv}><Download size={16}/>Modelo CSV</button></div></div><button type="button" className="button primary proposal-import-pick" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={17}/>{parsed ? "Escolher outra planilha" : "Escolher planilha"}</button></div>
          <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label={`Selecionar planilha ${isOrder ? "do pedido" : "da proposta"}`} disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void selectFile(file); }}/>
        </section>

        {busy && <div className="proposal-import-progress" role="status" aria-live="polite"><LoaderCircle size={21} className="spin"/><span>{progress || "Conferindo a planilha…"}</span><button type="button" onClick={cancelOperation}>{operation === "lookup" ? "Cancelar conferência" : "Cancelar leitura"}</button></div>}
        {readError && <ErrorNotice><strong>{readError}</strong>{fileErrors.length > 0 && <ul>{fileErrors.map((error, index) => <li key={index}>{error}</li>)}</ul>}</ErrorNotice>}
        {notice && <div className="proposal-import-notice" role="status"><CheckCircle2 size={18}/><span>{notice}</span></div>}

        {parsed && <>
          <section className="proposal-import-review" aria-labelledby={`${id}-review-heading`} aria-busy={busy}>
            <div className="proposal-import-section-heading"><div><span className="proposal-import-step">02</span><h3 id={`${id}-review-heading`}>Confira {isOrder ? "o pedido" : "a proposta"}</h3></div><span>{number(rows.length)} linha(s) na revisão</span></div>
            <div className="proposal-import-file"><FileSpreadsheet size={18}/><div><strong>{parsed.fileName}</strong><span>{parsed.format}{parsed.sheetName ? ` · ${parsed.sheetName}` : ""} · {number(Math.max(1, Math.ceil(parsed.fileSize / 1024)))} KB</span></div><span className="proposal-import-draft-label">{isOrder ? "Prévia · não salvo" : "Rascunho"}</span></div>
            <div className="proposal-import-fields"><label>Nome do cliente <span aria-hidden="true">*</span><input value={customerName} onChange={event => { setCustomerName(event.target.value); resetConfirmations(); }} disabled={busy} required maxLength={200} autoComplete="organization" placeholder="Ex.: Tesoura de Ouro"/><small>Basta o nome, sem cadastro prévio.</small></label><label>Título {isOrder ? "do pedido" : "da proposta"} <span className="proposal-import-optional">opcional</span><input value={title} onChange={event => { setTitle(event.target.value); resetConfirmations(); }} disabled={busy} maxLength={200} placeholder="Ex.: Inverno 2027"/><small>Você poderá completar as condições no atendimento.</small></label></div>
            {metadataError && <ErrorNotice>{metadataError}</ErrorNotice>}
            <div className="proposal-import-metrics"><div><span>Referências</span><strong>{number(referenceCount)} <small>/ 200</small></strong></div><div><span>Peças informadas</span><strong>{!preview.totals || !preview.validCount ? "A conferir" : preview.totals.missingQuantityCount ? preview.totals.knownQuantity > 0 ? `${number(preview.totals.knownQuantity)} + pendentes` : "A definir" : number(preview.totals.knownQuantity)}</strong></div><div className="proposal-import-total"><span>{errorRows || limitError || lookupError ? "Subtotal dos itens válidos" : "Subtotal dos itens"}</span><strong>{preview.error ? "Revisar valores" : !preview.validCount ? "A calcular" : preview.totals?.subtotalCents == null ? "A calcular" : formatBRL(preview.totals.subtotalCents)}</strong>{preview.completeCount > 0 && preview.totals?.subtotalCents == null && <small>{formatBRL(preview.totals?.knownSubtotalCents ?? null)} em itens com valor</small>}</div></div>
            <p className="proposal-import-total-note">{errorRows || limitError || lookupError ? "Os totais são parciais enquanto houver erros na revisão. " : ""}Desconto, frete e demais condições são ajustados {isOrder ? "no pedido" : "na proposta"}.</p>
            {limitError && <ErrorNotice>{limitError}</ErrorNotice>}
            {lookupError && <ErrorNotice>{lookupError}</ErrorNotice>}
            {preview.error && <ErrorNotice>{preview.error}</ErrorNotice>}
            {parsed.errors.length > 0 && <ErrorNotice><ul>{parsed.errors.map((error, index) => <li key={index}>{error}</li>)}</ul></ErrorNotice>}
            {parsed.warnings.length > 0 && <div className="proposal-import-warning"><AlertCircle size={18}/><div><strong>Observações sobre o arquivo</strong><ul>{parsed.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div></div>}
          </section>

          {duplicates.length > 0 && <section className="proposal-import-duplicates"><div><AlertCircle size={19}/><h3>Há {number(duplicates.length)} combinação(ões) repetida(s)</h3></div><p>Cada referência e cor deve ter uma única linha. Corrija ou exclua as repetições. Você também pode somar linhas com preço e observação iguais, depois de confirmar a intenção.</p>{duplicates.length > eligibleDuplicates.length && <p><strong>{number(duplicates.length - eligibleDuplicates.length)} grupo(s) precisa(m) de ajuste</strong> na quantidade, no preço ou na observação antes de consolidar.</p>}{eligibleDuplicates.length > 0 && <><label className="proposal-import-check"><input type="checkbox" checked={sumAccepted} disabled={busy} onChange={event => setSumAccepted(event.target.checked)}/><span>Confirmo que as quantidades dos {number(eligibleDuplicates.length)} grupos compatíveis devem ser somadas.</span></label><button type="button" className="button secondary" onClick={consolidate} disabled={!sumAccepted || busy}>Consolidar repetições compatíveis</button></>}</section>}

          <section className="proposal-import-items" aria-labelledby={`${id}-items-heading`}>
            <div className="proposal-import-items-heading"><div><h3 id={`${id}-items-heading`}>Itens da planilha</h3><p>Edite os campos abaixo. Alterações de referência são conferidas ao sair do campo.</p></div><button type="button" className="button secondary" disabled={busy || !rows.length || !!limitError} onClick={() => void recheckReferences(true)}><RefreshCw size={16}/>Reconferir referências</button></div>
            <div className="proposal-import-filters" aria-label="Filtrar linhas da revisão"><button type="button" aria-pressed={filter === "all"} onClick={() => { setFilter("all"); setPage(1); }}>Todas <span>{number(rows.length)}</span></button><button type="button" aria-pressed={filter === "errors"} onClick={() => { setFilter("errors"); setPage(1); }}>Com erros <span>{number(errorRows)}</span></button><button type="button" aria-pressed={filter === "warnings"} onClick={() => { setFilter("warnings"); setPage(1); }}>Com avisos <span>{number(warningRows)}</span></button></div>
            <div ref={tableRef} className="proposal-import-table-scroll" tabIndex={0} role="region" aria-label="Tabela editável dos itens. Role horizontalmente para ver todos os campos.">
              <table className="proposal-import-table"><thead><tr><th scope="col">Linha</th><th scope="col">Peça do acervo</th><th scope="col">Cor</th><th scope="col">Quantidade</th><th scope="col">Preço unit. (R$)</th><th scope="col">Total do item</th><th scope="col">Observação</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead><tbody>
                {visibleRows.map(entry => {
                  const { row, product } = entry;
                  const context = `linha ${row.sourceRow}`;
                  const colorListId = `${id}-colors-${row.id}`;
                  const issueId = `${id}-issues-${row.id}`;
                  let lineTotal: number | null = null;
                  try { if (!entry.errors.length) lineTotal = calculateLineTotal(entry.quantity, entry.unitPriceCents); } catch { /* The validator reports the invalid amount. */ }
                  return <Fragment key={row.id}><tr className={entry.errors.length ? "has-errors" : ""}>
                    <th scope="row">{number(row.sourceRow)}</th>
                    <td><div className="proposal-import-product"><ProductPhoto url={product?.coverUrl} reference={row.reference}/><div><input aria-label={`Referência da ${context}`} aria-describedby={entry.errors.length ? issueId : undefined} value={row.reference} disabled={busy} maxLength={80} onChange={event => changeRow(row.id, "reference", event.target.value)} onBlur={() => void recheckReferences()} placeholder="Referência"/><span>{product?.name || (product ? "Peça do acervo" : lookup.checked.has(normalizeCatalogReference(row.reference)) ? "Referência não encontrada" : "Referência a conferir")}</span></div></div></td>
                    <td><input aria-label={`Cor da ${context}`} list={colorListId} value={row.color} disabled={busy} maxLength={200} onChange={event => changeRow(row.id, "color", event.target.value)} placeholder="A definir"/><datalist id={colorListId}>{availableColorNames(product?.colors || "").map(color => <option key={color} value={color}/>)}</datalist></td>
                    <td><input aria-label={`Quantidade da ${context}`} inputMode="numeric" value={row.quantityText} disabled={busy} maxLength={24} onChange={event => changeRow(row.id, "quantityText", event.target.value)} placeholder="A definir"/></td>
                    <td><input aria-label={`Preço unitário da ${context}`} inputMode="decimal" value={row.unitPriceText} disabled={busy} maxLength={32} onChange={event => changeRow(row.id, "unitPriceText", event.target.value)} placeholder="A definir"/></td>
                    <td className="proposal-import-line-total">{entry.errors.length ? "Revisar" : lineTotal === null ? "A calcular" : formatBRL(lineTotal)}</td>
                    <td><input aria-label={`Observação da ${context}`} value={row.notes} disabled={busy} maxLength={4000} onChange={event => changeRow(row.id, "notes", event.target.value)} placeholder="Opcional"/></td>
                    <td><button type="button" className="proposal-import-delete" disabled={busy} aria-label={`Excluir ${context}${row.reference ? `, referência ${row.reference}` : ""}`} onClick={() => removeRow(row)}><Trash2 size={16}/>Excluir</button></td>
                  </tr>{(entry.errors.length > 0 || entry.warnings.length > 0) && <tr className="proposal-import-issues"><td colSpan={8} id={issueId}><div>{entry.errors.map((error, index) => <p className="proposal-import-row-error" key={`error-${index}`}><AlertCircle size={15}/><span>{error}</span></p>)}{entry.warnings.map((warning, index) => <p className="proposal-import-row-warning" key={`warning-${index}`}><AlertCircle size={15}/><span>{warning}</span></p>)}</div></td></tr>}</Fragment>;
                })}
                {!visibleRows.length && <tr><td colSpan={8} className="proposal-import-empty">{rows.length ? "Nenhuma linha neste filtro." : "Todas as linhas foram excluídas. Escolha uma planilha para continuar."}</td></tr>}
              </tbody></table>
            </div>
            <div className="proposal-import-pagination"><span>{filtered.length ? `${number((currentPage - 1) * PAGE_SIZE + 1)}–${number(Math.min(currentPage * PAGE_SIZE, filtered.length))} de ${number(filtered.length)} linhas` : "0 linhas"}</span><div><button type="button" className="button secondary" disabled={currentPage <= 1} onClick={() => changePage(currentPage - 1)}>Anterior</button><span>{currentPage} / {pageCount}</span><button type="button" className="button secondary" disabled={currentPage >= pageCount} onClick={() => changePage(currentPage + 1)}>Próxima</button></div></div>
          </section>

          <section className="proposal-import-confirmations" aria-label="Confirmações para aplicar a planilha">
            {existingCount > 0 && <label className="proposal-import-check"><input type="checkbox" checked={replacementAccepted} disabled={busy} onChange={event => setReplacementAccepted(event.target.checked)}/><span>Substituir as {number(existingCount)} referências do rascunho atual pelos itens desta revisão. As quantidades serão as da planilha.</span></label>}
            {hasWarnings && <label className="proposal-import-check"><input type="checkbox" checked={warningsAccepted} disabled={busy} onChange={event => setWarningsAccepted(event.target.checked)}/><span>{isOrder ? "Conferi os avisos e confirmo as cores informadas para este pedido." : "Conferi os avisos e aceito os campos pendentes e as cores informadas. Posso completar o rascunho antes de avançar a negociação."}</span></label>}
            {!blocked && !hasWarnings && <p className="proposal-import-ready"><CheckCircle2 size={18}/>Itens conferidos e prontos para aplicar.</p>}
            <p>Ao aplicar, você volta {isOrder ? "ao pedido" : "à proposta"} para revisar as condições e {isOrder ? "confirmar o pedido" : "salvar o atendimento"}.</p>
          </section>
        </>}
      </div>
      <footer className="proposal-import-footer"><span>{busy ? "Aguarde a conferência ou cancele a leitura" : !parsed ? "Escolha uma planilha preenchida para começar" : !customerName.trim() ? "Informe o nome do cliente para continuar" : errorRows ? `Corrija ${number(errorRows)} linha(s) com erro antes de aplicar` : blocked ? "Conclua a revisão para aplicar os itens" : hasWarnings && !warningsAccepted ? "Confirme os avisos da revisão" : existingCount && !replacementAccepted ? "Confirme a substituição dos itens do rascunho" : "Aplicação ao rascunho pronta para conferir"}</span><div><button type="button" className="button secondary" onClick={close}>Voltar {isOrder ? "ao pedido" : "à proposta"}</button><button type="button" className="button primary" disabled={!canApply} onClick={apply}><Check size={17}/>Aplicar {isOrder ? "ao pedido" : "à proposta"}</button></div></footer>
    </div>
  </Modal>;
}
