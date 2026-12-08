"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, BookOpen, Camera, Check, CheckCircle2, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FolderPlus, ImageIcon, Info, Layers, LoaderCircle, Plus, RotateCcw, Search, Trash2, Upload, X } from "lucide-react";
import type { Catalog, CatalogDetail, CatalogPresentation, CatalogProduct, CatalogVariation, Product, ProductSearch } from "@/lib/catalog-types";
import { CATALOG_LIMITS, catalogTotals, catalogSelectionFromProducts, catalogSelectedPhotos, mergeCatalogSelection, normalizeCatalogReference, normalizeColorKey, parseCatalogQuantity } from "@/lib/catalog-commercial";
import { catalogCsvExample, catalogCsvTemplate, decodeCatalogCsvFile, parseCatalogCsv, validateCatalogCsvRow, type CatalogCsvField, type CatalogCsvMapping, type CatalogCsvRow, type ParsedCatalogCsv } from "@/lib/catalog-csv";
import { prepareCatalogCsvContinuation } from "@/lib/catalog-review";
import { saveCatalogSelection } from "@/lib/catalog-save-client";
import { readCatalogDraft, writeCatalogDraft, deleteCatalogDraft, clearOtherCatalogDrafts } from "@/lib/catalog-draft-client";
import { api, downloadText, errorText } from "@/lib/catalog-client";
import { ErrorNotice, Modal } from "./ui";
import { CatalogColorPalette, CatalogEditorialCard, CommercialMetrics } from "./catalog-view";
import { CatalogReviewConfirmation } from "./catalog-review-confirmation";
import { NEW_CATALOG_PRESENTATION, resolveCatalogPresentation } from "@/lib/catalog-presentation";
import type { ColorSnapshot, ColorWorkspace } from "@/lib/color-types";
import { applyCatalogColors, buildCatalogColorIndex, catalogColorKey, type CatalogColorOverrides } from "@/lib/catalog-color-selection";
import CatalogPresentationControls from "./catalog-presentation-controls";
import CatalogColorReview from "./catalog-color-review";

type ImportMode = "merge" | "sum" | "replace";
type RowFilter = "all" | "errors" | "warnings" | "duplicates";
type ManualRow = { id: string; productId: string; color: string; quantityText: string; notes: string; colorSnapshot?: ColorSnapshot | null; colorSnapshotDisabled?: boolean; unquantified?: boolean };
type FileInfo = { name: string; size: number; encoding: string; records: number; };
type SaveAttempt = { key: string; hash: string; targetId?: string };
type SavedDraft = { presentation?: CatalogPresentation; colorOverrides?: CatalogColorOverrides; finalOrder?: string[]; sourceMode?: "manual" | "csv"; saveAttempt?: SaveAttempt | null; version: 1; step: number; targetId: string; baseRevision?: number; name: string; client: string; notes: string; products: Product[]; baseRows: ManualRow[]; baseOrder: string[]; photoPreferences: Record<string, string[] | null>; csvRows: CatalogCsvRow[]; fileInfo: FileInfo | null; hasNotesColumn: boolean; importMode: ImportMode; clearEmptyNotes: boolean; warningsAccepted: boolean; idempotencyKey: string; savedAt: number };
type Props = { initial: CatalogDetail | null; catalogs: Catalog[]; selected: Product[]; onClose: () => void; onSaved: (catalog: CatalogDetail) => void; onOpenMaster: (id: string) => void };
const number = (value: number) => value.toLocaleString("pt-BR");
const uid = () => crypto.randomUUID();
const steps = [{ label: "Identificação", text: "Cliente e montagem" }, { label: "Seleção", text: "Acervo ou planilha" }, { label: "Revisão", text: "Cores e quantidades" }, { label: "Apresentação", text: "Fotos e conferência" }];
const fields: { key: CatalogCsvField; label: string; required?: boolean }[] = [{ key: "reference", label: "Referência", required: true }, { key: "color", label: "Cor", required: true }, { key: "quantity", label: "Quantidade", required: true }, { key: "notes", label: "Observação" }, { key: "description", label: "Descrição (informativa)" }];
const modeLabels: Record<ImportMode, string> = { merge: "Atualizar / mesclar", sum: "Somar quantidades", replace: "Substituir seleção" };
const toManualRows = (items: CatalogProduct[]): ManualRow[] => items.flatMap<ManualRow>(item => item.variations?.length ? item.variations.map(variation => ({ id: uid(), productId: item.id, color: variation.color, quantityText: variation.quantity === null ? "" : String(variation.quantity), notes: variation.notes, colorSnapshot: variation.colorSnapshot, colorSnapshotDisabled: variation.colorSnapshotDisabled })) : [{ id: uid(), productId: item.id, color: "", quantityText: "", notes: "", unquantified: true }]);
const initialItems = (initial: CatalogDetail | null, selected: Product[]): CatalogProduct[] => {
  const values = [...(initial?.items || [])];
  selected.forEach(product => { if (!values.some(item => item.id === product.id)) values.push({ ...product, variations: [] }); });
  return values;
};

export default function CatalogWizard({ initial, catalogs, selected, onClose, onSaved, onOpenMaster }: Props) {
  const seedItems = useRef(initialItems(initial, selected));
  const [step, setStep] = useState(0);
  const [targetId, setTargetId] = useState(initial?.id || "new");
  const [baseRevision, setBaseRevision] = useState(initial?.revision ?? 0);
  const [name, setName] = useState(initial?.name || "");
  const [client, setClient] = useState(initial?.client || "");
  const [notes, setNotes] = useState(initial?.notes || "");
  const [presentation, setPresentation] = useState<CatalogPresentation>(() => initial ? resolveCatalogPresentation(initial.presentation) : { ...NEW_CATALOG_PRESENTATION });
  const [colorOverrides, setColorOverrides] = useState<CatalogColorOverrides>({});
  const [colorWorkspace, setColorWorkspace] = useState<ColorWorkspace | null>(null);
  const [colorLoading, setColorLoading] = useState(false);
  const [colorError, setColorError] = useState("");
  const colorLoadGeneration = useRef(0);
  const [missingReferences, setMissingReferences] = useState<string[]>([]);
  const [products, setProducts] = useState<Record<string, Product>>(() => Object.fromEntries(seedItems.current.map(product => [product.id, product])));
  const [baseRows, setBaseRows] = useState<ManualRow[]>(() => toManualRows(seedItems.current));
  const [baseOrder, setBaseOrder] = useState<string[]>(() => seedItems.current.map(product => product.id));
  const [photoPreferences, setPhotoPreferences] = useState<Record<string, string[] | null>>(() => Object.fromEntries(seedItems.current.map(product => [product.id, product.selectedPhotoIds ?? null])));
  const [csvRows, setCsvRows] = useState<CatalogCsvRow[]>([]);
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [hasNotesColumn, setHasNotesColumn] = useState(false);
  const [sourceMode, setSourceMode] = useState<"manual" | "csv">(selected.length ? "manual" : "csv");
  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [clearEmptyNotes, setClearEmptyNotes] = useState(false);
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(uid);
  const [scope, setScope] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [draftStatus, setDraftStatus] = useState("Preparando rascunho…");
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [closePrompt, setClosePrompt] = useState(false);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedCatalogCsv | null>(null);
  const [fileText, setFileText] = useState("");
  const [encoding, setEncoding] = useState<"auto" | "utf-8" | "windows-1252">("auto");
  const [needsEncodingConfirmation, setNeedsEncodingConfirmation] = useState(false);
  const [encodingConfirmed, setEncodingConfirmed] = useState(false);
  const [delimiter, setDelimiter] = useState<"auto" | ";" | "," | "\t">("auto");
  const [mapping, setMapping] = useState<CatalogCsvMapping>({});
  const [ignoreUnknownColumns, setIgnoreUnknownColumns] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [fileProgress, setFileProgress] = useState("");
  const [reviewTab, setReviewTab] = useState<"csv" | "manual">("csv");
  const [filter, setFilter] = useState<RowFilter>("all");
  const [query, setQuery] = useState("");
  const [reviewPage, setReviewPage] = useState(0);
  const [manualPage, setManualPage] = useState(0);
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState<Product[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [lookupRow, setLookupRow] = useState<string | null>(null);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<Product[]>([]);
  const [duplicateReview, setDuplicateReview] = useState(false);
  const [continueReview, setContinueReview] = useState(false);
  const [duplicateNotes, setDuplicateNotes] = useState<Record<string, string>>({});
  const [finalOrder, setFinalOrder] = useState<string[]>([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [saveAttempt, setSaveAttempt] = useState<SaveAttempt | null>(null);
  const [conflictLatest, setConflictLatest] = useState<CatalogDetail | null>(null);
  const [conflictApproved, setConflictApproved] = useState(false);
  const [presentationView, setPresentationView] = useState<"photos" | "preview">("photos");
  const draftTimer = useRef<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const rawPendingFile = useRef<File | null>(null);
  const activeGeneration = useRef(0);
  const referenceRequests = useRef(new Map<string, symbol>());
  const draftKey = scope ? `pln:catalog-draft:v1:${scope}:${initial?.id || "new"}` : "";
  const requestClose = () => { if (!busy) setClosePrompt(true); };

  const loadColorWorkspace = useCallback(async () => {
    const generation = ++colorLoadGeneration.current;
    setColorLoading(true); setColorError("");
    try {
      const data = await api<{ workspace: ColorWorkspace }>("/api/colors", { method: "POST", body: JSON.stringify({ action: "bootstrap" }) });
      if (generation === colorLoadGeneration.current) setColorWorkspace(data.workspace);
    } catch (cause) { if (generation === colorLoadGeneration.current) setColorError(errorText(cause)); }
    finally { if (generation === colorLoadGeneration.current) setColorLoading(false); }
  }, []);
  useEffect(() => { void loadColorWorkspace(); return () => { colorLoadGeneration.current++; }; }, [loadColorWorkspace]);
  const colorIndex = useMemo(() => buildCatalogColorIndex(colorWorkspace), [colorWorkspace]);

  const addProducts = useCallback(async (values: Product[]) => {
    const complete: Product[] = [];
    for (let offset = 0; offset < values.length; offset += 8) {
      const resolved = await Promise.all(values.slice(offset, offset + 8).map(async product => {
        if (Array.isArray(product.photos)) return product;
        const previous = products[product.id];
        if (previous?.updatedAt === product.updatedAt && Array.isArray(previous.photos)) return { ...product, photos: previous.photos };
        const detail = await api<Product>(`/api/products/${encodeURIComponent(product.id)}`);
        if (!Array.isArray(detail.photos)) throw new Error("Não foi possível conferir todas as fotografias desta referência. Tente novamente antes de salvar.");
        return { ...product, ...detail };
      }));
      complete.push(...resolved);
    }
    const changed = complete.some(product => products[product.id] && products[product.id].updatedAt !== product.updatedAt);
    setProducts(old => {
      const next = { ...old };
      for (const product of complete) {
        if (Array.isArray(product.photos)) next[product.id] = product;
        else if (old[product.id]?.updatedAt === product.updatedAt) next[product.id] = { ...product, photos: old[product.id].photos };
      }
      return next;
    });
    if (changed) {
      setWarningsAccepted(false); setReplaceConfirmed(false);
      setMessage("Informações do acervo foram atualizadas. Confira as referências e suas fotografias antes de salvar.");
      setStep(current => current === 3 ? 2 : current);
    }
  }, [products]);
  const byReference = useMemo(() => new Map(Object.values(products).filter(product => !missingReferences.includes(normalizeCatalogReference(product.reference))).map(product => [normalizeCatalogReference(product.reference), product])), [products, missingReferences]);

  useEffect(() => {
    let mounted = true;
    api<{ scope: string }>("/api/session").then(async result => {
      if (!mounted) return;
      const key = `pln:catalog-draft:v1:${result.scope}:${initial?.id || "new"}`;
      setScope(result.scope);
      await clearOtherCatalogDrafts(result.scope);
      const saved = await readCatalogDraft<SavedDraft>(key);
      if (!mounted) return;
      if (saved) {
        try {
          if (saved.version === 1 && Array.isArray(saved.baseRows) && Array.isArray(saved.csvRows)) {
            setStep(Math.min(saved.step, 3)); setTargetId(saved.targetId); setBaseRevision(saved.baseRevision ?? 0);
            setName(saved.name); setClient(saved.client); setNotes(saved.notes);
            setPresentation(saved.presentation ? resolveCatalogPresentation(saved.presentation) : saved.targetId === "new" ? { ...NEW_CATALOG_PRESENTATION } : resolveCatalogPresentation(initial?.presentation));
            setColorOverrides(saved.colorOverrides || {});
            setProducts(Object.fromEntries(saved.products.map(product => [product.id, product])));
            setBaseRows(saved.baseRows); setBaseOrder(saved.baseOrder); setPhotoPreferences(saved.photoPreferences);
            setCsvRows(saved.csvRows); setFileInfo(saved.fileInfo); setHasNotesColumn(saved.hasNotesColumn);
            setImportMode(saved.importMode); setClearEmptyNotes(saved.clearEmptyNotes); setWarningsAccepted(saved.warningsAccepted);
            setIdempotencyKey(saved.idempotencyKey); setSaveAttempt(saved.saveAttempt || null); setFinalOrder(saved.finalOrder || []); setSourceMode(saved.sourceMode || "csv"); setRestored(true); setReviewTab(saved.csvRows.length ? "csv" : "manual");
          }
        } catch { await deleteCatalogDraft(key); }
      }
      setHydrated(true);
    }).catch(cause => { if (mounted) { setError(errorText(cause)); setDraftStatus("Rascunho apenas nesta tela"); setHydrated(true); } });
    return () => { mounted = false; activeGeneration.current++; };
  }, [initial?.id]);

  function stopDraftTimer() { if (draftTimer.current !== null) { window.clearTimeout(draftTimer.current); draftTimer.current = null; } }

  async function persistDraft(attemptOverride: SaveAttempt | null = saveAttempt, metadata?: { targetId: string; baseRevision: number }) {
    if (!draftKey) return false;
    const neededIds = new Set(baseOrder);
    const neededReferences = new Set(csvRows.map(row => normalizeCatalogReference(row.reference)));
    const savedProducts = Object.values(products).filter(product => neededIds.has(product.id) || neededReferences.has(normalizeCatalogReference(product.reference)));
    const value: SavedDraft = { version: 1, step, targetId: metadata?.targetId ?? targetId, baseRevision: metadata?.baseRevision ?? baseRevision, name, client, notes, presentation, colorOverrides, products: savedProducts, baseRows, baseOrder, photoPreferences, csvRows, fileInfo, hasNotesColumn, importMode, clearEmptyNotes, warningsAccepted, idempotencyKey, finalOrder, sourceMode, saveAttempt: attemptOverride, savedAt: Date.now() };
    try { await writeCatalogDraft(draftKey, value); setDraftStatus("Rascunho salvo nesta sessão"); return true; }
    catch { setDraftStatus("Rascunho apenas nesta tela — armazenamento indisponível"); return false; }
  }

  useEffect(() => {
    if (!hydrated || !draftKey || busy) return;
    setDraftStatus("Salvando rascunho…");
    draftTimer.current = window.setTimeout(() => { draftTimer.current = null; void persistDraft(); }, 300);
    return stopDraftTimer;
  }, [hydrated, draftKey, busy, step, targetId, baseRevision, name, client, notes, presentation, colorOverrides, products, baseRows, baseOrder, photoPreferences, csvRows, fileInfo, hasNotesColumn, importMode, clearEmptyNotes, warningsAccepted, idempotencyKey, finalOrder, sourceMode, saveAttempt]);

  useEffect(() => {
    if (!hydrated) return;
    const references = [...baseOrder.map(id => products[id]?.reference || ""), ...csvRows.map(row => row.reference)];
    if (references.length) void resolveReferences(references).catch(cause => setError(errorText(cause))).finally(() => setFileProgress(""));
  }, [hydrated]);

  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [step]);
  useEffect(() => { setReviewPage(0); }, [filter, query, reviewTab]);
  useEffect(() => { setManualPage(page => Math.min(page, Math.max(0, Math.ceil(baseRows.length / 25) - 1))); }, [baseRows.length]);
  useEffect(() => {
    if (!closePrompt && !lookupRow && !duplicateReview && !conflictLatest && !continueReview) return;
    const overlay = document.querySelector<HTMLDivElement>(".wizard-overlay:last-child");
    if (!overlay) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(overlay.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'));
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (continueReview) setContinueReview(false); else if (duplicateReview) setDuplicateReview(false); else if (lookupRow) setLookupRow(null); else if (conflictLatest) setConflictLatest(null); else setClosePrompt(false);
      }
      if (event.key !== "Tab") return;
      const entries = focusable(), first = entries[0], last = entries[entries.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (!overlay.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", trap, true);
    return () => { document.removeEventListener("keydown", trap, true); previous?.focus(); };
  }, [closePrompt, lookupRow, duplicateReview, conflictLatest, continueReview]);

  function tableKeyboard(event: React.KeyboardEvent<HTMLTableElement>) {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const inputs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, textarea, button:not([disabled])"));
    inputs[inputs.indexOf(event.target) + 1]?.focus();
  }

  async function resolveReferences(references: string[]) {
    const unique = [...new Set(references.map(reference => normalizeCatalogReference(reference)).filter(Boolean))];
    const tokens = new Map(unique.map(reference => {
      const token = Symbol(reference);
      referenceRequests.current.set(reference, token);
      return [reference, token] as const;
    }));
    const found: Product[] = [];
    const missing: string[] = [];
    for (let offset = 0; offset < unique.length; offset += 500) {
      setFileProgress(`Conferindo referências ${Math.min(offset + 500, unique.length)} de ${number(unique.length)}…`);
      const response = await api<{ products: Product[]; missing: string[] }>("/api/catalogs/resolve", { method: "POST", body: JSON.stringify({ references: unique.slice(offset, offset + 500) }) });
      found.push(...response.products); missing.push(...response.missing);
    }
    const current = (reference: string) => {
      const normalized = normalizeCatalogReference(reference), token = tokens.get(normalized);
      return token !== undefined && referenceRequests.current.get(normalized) === token;
    };
    const currentProducts = found.filter(product => current(product.reference));
    await addProducts(currentProducts);
    const checked = new Set(unique.filter(current));
    setMissingReferences(old => [...old.filter(reference => !checked.has(reference)), ...missing.map(normalizeCatalogReference).filter(current)]);
    return currentProducts;
  }

  function beginExplicitReference(reference: string) {
    const normalized = normalizeCatalogReference(reference);
    referenceRequests.current.set(normalized, Symbol(normalized));
  }

  function confirmExplicitReference(reference: string) {
    const normalized = normalizeCatalogReference(reference);
    referenceRequests.current.set(normalized, Symbol(normalized));
    setMissingReferences(old => old.filter(value => value !== normalized));
  }

  async function selectDestination(id: string) {
    if (id === targetId) return;
    setBusy(true); setError("");
    try {
      const catalog = id === "new" ? null : await api<CatalogDetail>(`/api/catalogs/${encodeURIComponent(id)}`);
      const items = initialItems(catalog, selected);
      // Complete all fallible reads before switching the destination or its selection.
      await addProducts(items);
      setTargetId(id); setBaseRevision(catalog?.revision ?? 0);
      setName(catalog?.name || ""); setClient(catalog?.client || ""); setNotes(catalog?.notes || "");
      setPresentation(catalog ? resolveCatalogPresentation(catalog.presentation) : { ...NEW_CATALOG_PRESENTATION }); setColorOverrides({});
      setBaseRows(toManualRows(items)); setBaseOrder(items.map(product => product.id));
      setPhotoPreferences(Object.fromEntries(items.map(product => [product.id, product.selectedPhotoIds ?? null])));
      setIdempotencyKey(uid()); setFinalOrder([]); setReplaceConfirmed(false);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function loadFile(file: File, selectedEncoding = encoding) {
    if (file.size > CATALOG_LIMITS.bytes) { setError("O CSV deve ter até 5 MiB. Divida o arquivo e importe uma seleção por vez."); return; }
    const generation = ++activeGeneration.current;
    setBusy(true); setError(""); setFileProgress("Lendo a planilha…"); setPendingFile(file); rawPendingFile.current = file;
    try {
      const decoded = await decodeCatalogCsvFile(file, selectedEncoding);
      if (generation !== activeGeneration.current) return;
      const result = parseCatalogCsv(decoded.text, { ...(delimiter !== "auto" ? { delimiter } : {}) });
      setFileText(decoded.text); setParsed(result); setMapping(result.mapping); setIgnoreUnknownColumns(false);
      setNeedsEncodingConfirmation(decoded.needsEncodingConfirmation); setEncodingConfirmed(!decoded.needsEncodingConfirmation);
      setFileInfo({ name: file.name, size: file.size, encoding: decoded.encoding, records: result.totalRecords });
      setMessage("");
    } catch (cause) { if (generation === activeGeneration.current) { setError(errorText(cause)); setParsed(null); } }
    finally { if (generation === activeGeneration.current) { setBusy(false); setFileProgress(""); } }
  }

  function remap(nextMapping = mapping, nextDelimiter = delimiter, ignore = ignoreUnknownColumns) {
    const result = parseCatalogCsv(fileText, { ...(nextDelimiter !== "auto" ? { delimiter: nextDelimiter } : {}), mapping: nextMapping, ignoreUnknownColumns: ignore });
    setParsed(result);
    return result;
  }

  async function acceptFile() {
    const result = remap();
    if (result.errors.length || result.mappingRequired || result.tooManyRows || (result.delimiterAmbiguous && delimiter === "auto") || (needsEncodingConfirmation && !encodingConfirmed)) { setError("Revise a interpretação da planilha antes de continuar."); return; }
    if (!result.rows.length) { setError("A planilha não contém registros de dados. A seleção atual foi preservada."); return; }
    setBusy(true); setError("");
    try {
      await resolveReferences(result.rows.map(row => row.reference));
      setCsvRows(result.rows); setHasNotesColumn(result.hasNotesColumn); setWarningsAccepted(false); setReplaceConfirmed(false);
      setFileInfo(old => old ? { ...old, records: result.totalRecords } : old);
      setReviewTab("csv"); setReviewPage(0); setParsed(null); setPendingFile(null); setFileText(""); setIdempotencyKey(uid()); setFinalOrder([]); setStep(2);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); setFileProgress(""); }
  }

  async function searchProducts(event?: React.FormEvent) {
    event?.preventDefault(); setSearchBusy(true); setError("");
    try { const result = await api<ProductSearch>(`/api/products?q=${encodeURIComponent(productQuery)}&pageSize=18`); setProductResults(result.products); }
    catch (cause) { setError(errorText(cause)); }
    finally { setSearchBusy(false); }
  }

  async function addManual(product: Product) {
    if (baseOrder.includes(product.id)) return;
    setError("");
    beginExplicitReference(product.reference);
    try {
      const detail = await api<Product>(`/api/products/${encodeURIComponent(product.id)}`);
      await addProducts([detail]); confirmExplicitReference(detail.reference); setBaseOrder(old => [...old, detail.id]);
      setBaseRows(old => [...old, { id: uid(), productId: detail.id, color: "", quantityText: "", notes: "", unquantified: true }]);
      setMessage(`${detail.reference} adicionada à seleção.`); setFinalOrder([]);
    } catch (cause) { setError(errorText(cause)); }
  }

  async function lookup(event?: React.FormEvent) {
    event?.preventDefault(); setSearchBusy(true);
    try { const result = await api<ProductSearch>(`/api/products?q=${encodeURIComponent(lookupQuery)}&pageSize=12`); setLookupResults(result.products); }
    catch (cause) { setError(errorText(cause)); }
    finally { setSearchBusy(false); }
  }

  async function chooseReference(product: Product) {
    beginExplicitReference(product.reference);
    try {
      const detail = await api<Product>(`/api/products/${encodeURIComponent(product.id)}`);
      await addProducts([detail]); confirmExplicitReference(detail.reference); setCsvRows(old => old.map(row => row.id === lookupRow ? { ...row, reference: detail.reference } : row));
      setLookupRow(null); setLookupResults([]); setWarningsAccepted(false);
    } catch (cause) { setError(errorText(cause)); }
  }

  const duplicateGroups = useMemo(() => {
    const groups = new Map<string, CatalogCsvRow[]>();
    for (const row of csvRows) {
      if (!row.reference.trim() || !row.color.trim()) continue;
      const key = `${normalizeCatalogReference(row.reference)}\u0000${normalizeColorKey(row.color)}`;
      const group = groups.get(key);
      if (group) group.push(row); else groups.set(key, [row]);
    }
    return [...groups.entries()].filter(([, rows]) => rows.length > 1);
  }, [csvRows]);
  const duplicateIds = useMemo(() => new Set(duplicateGroups.flatMap(([, rows]) => rows.map(row => row.id))), [duplicateGroups]);
  const reviewedRows = useMemo(() => csvRows.map(row => {
    const product = byReference.get(normalizeCatalogReference(row.reference));
    const validation = validateCatalogCsvRow(row, product);
    const duplicate = duplicateIds.has(row.id);
    return { row, product, ...validation, duplicate, status: validation.errors.length || duplicate ? "error" : validation.warnings.length ? "warning" : "valid" };
  }), [csvRows, byReference, duplicateIds]);
  const validCsvPieces = reviewedRows.filter(value => !value.errors.length && !value.duplicate).reduce((total, value) => total + (value.quantity || 0), 0);
  const errorCount = reviewedRows.filter(value => value.errors.length || value.duplicate).length;
  const warningCount = reviewedRows.filter(value => value.warnings.length).length;
  const filteredRows = reviewedRows.filter(value => {
    const textMatch = !query || [value.row.reference, value.row.color, value.product?.name || ""].join(" ").toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR"));
    const statusMatch = filter === "all" || (filter === "errors" && (value.errors.length > 0 || value.duplicate)) || (filter === "warnings" && value.warnings.length > 0) || (filter === "duplicates" && value.duplicate);
    return textMatch && statusMatch;
  });
  const reviewPages = Math.max(1, Math.ceil(filteredRows.length / 25));
  const currentReviewPage = Math.min(reviewPage, reviewPages - 1);

  const baseSelection = useMemo(() => {
    const errors: string[] = [];
    const items: CatalogProduct[] = [];
    const rowsByProduct = new Map<string, ManualRow[]>();
    for (const row of baseRows) { const group = rowsByProduct.get(row.productId); if (group) group.push(row); else rowsByProduct.set(row.productId, [row]); }
    for (const productId of baseOrder) {
      const product = products[productId];
      if (!product) { errors.push("Uma referência da seleção precisa ser consultada novamente."); continue; }
      if (missingReferences.includes(normalizeCatalogReference(product.reference))) { errors.push(`${product.reference}: não foi localizada no acervo atual. Remova esta referência e selecione o código correto.`); }
      const rows = rowsByProduct.get(productId) || [];
      const variations: CatalogVariation[] = [];
      const seen = new Set<string>();
      for (const row of rows) {
        if (row.unquantified && !row.color.trim() && !row.quantityText.trim() && !row.notes.trim()) continue;
        if (!row.color.trim()) { errors.push(`${product.reference}: informe a cor da variação.`); continue; }
        if (row.color.length > CATALOG_LIMITS.color || row.notes.length > CATALOG_LIMITS.variationNotes) { errors.push(`${product.reference}: cor ou observação excede o limite permitido.`); continue; }
        const parsedQuantity = row.quantityText.trim() ? parseCatalogQuantity(row.quantityText) : { value: null };
        if (parsedQuantity.error) errors.push(`${product.reference} / ${row.color}: ${parsedQuantity.error}`);
        const key = normalizeColorKey(row.color);
        if (seen.has(key)) errors.push(`${product.reference}: a cor ${row.color} está repetida na seleção atual.`);
        seen.add(key);
        variations.push({ color: row.color.trim(), quantity: parsedQuantity.value, notes: row.notes, ...(row.colorSnapshot !== undefined ? { colorSnapshot: row.colorSnapshot } : {}), ...(row.colorSnapshotDisabled !== undefined ? { colorSnapshotDisabled: row.colorSnapshotDisabled } : {}) });
      }
      items.push({ ...product, variations, selectedPhotoIds: photoPreferences[productId] ?? null });
    }
    return { items, errors };
  }, [baseOrder, baseRows, products, photoPreferences, missingReferences]);

  const incomingItems = useMemo(() => {
    const map = new Map<string, CatalogProduct>();
    for (const value of reviewedRows) {
      if (value.errors.length || value.duplicate || !value.product || value.quantity === null) continue;
      const item = map.get(value.product.id) || { ...value.product, variations: [], selectedPhotoIds: photoPreferences[value.product.id] ?? null };
      item.variations!.push({ color: value.row.color.trim(), quantity: value.quantity, notes: value.row.notes });
      map.set(item.id, item);
    }
    return [...map.values()];
  }, [reviewedRows, photoPreferences]);

  const result = useMemo(() => {
    try {
      const value = csvRows.length ? mergeCatalogSelection(baseSelection.items, incomingItems, importMode, { clearEmptyNotes, notesColumnPresent: hasNotesColumn }) : mergeCatalogSelection([], baseSelection.items, "replace");
      const position = new Map(finalOrder.map((id, index) => [id, index]));
      const originalPosition = new Map(value.items.map((item, index) => [item.id, index]));
      value.items.sort((a, b) => (position.get(a.id) ?? finalOrder.length + originalPosition.get(a.id)!) - (position.get(b.id) ?? finalOrder.length + originalPosition.get(b.id)!));
      value.items = value.items.map(product => ({ ...product, selectedPhotoIds: photoPreferences[product.id] ?? product.selectedPhotoIds ?? null }));
      return { value, error: "" };
    } catch (cause) { return { value: null, error: errorText(cause) }; }
  }, [baseSelection.items, incomingItems, importMode, clearEmptyNotes, hasNotesColumn, csvRows.length, finalOrder, photoPreferences]);
  const finalItems = useMemo(() => applyCatalogColors(result.value?.items || [], colorIndex, colorOverrides), [result.value, colorIndex, colorOverrides]);
  const manualWarnings = useMemo(() => baseRows.flatMap(row => {
    const product = products[row.productId];
    if (!product || !row.color.trim()) return [];
    const warning = validateCatalogCsvRow({ id: row.id, record: 0, sourceLines: [], reference: product.reference, color: row.color, quantityText: row.quantityText || "1", notes: row.notes, structuralErrors: [] }, product).warnings;
    return warning.map(text => `${product.reference} / ${row.color}: ${text}`);
  }), [baseRows, products]);
  const allWarningCount = warningCount + manualWarnings.length;
  const canReview = baseOrder.length > 0 || csvRows.length > 0;
  const reviewBlocked = errorCount > 0 || baseSelection.errors.length > 0 || !!result.error || !finalItems.length || (allWarningCount > 0 && !warningsAccepted);
  const replacementPending = csvRows.length > 0 && importMode === "replace" && baseOrder.length > 0 && !replaceConfirmed;
  const continuation = useMemo(() => {
    if (!continueReview) return null;
    const plan = prepareCatalogCsvContinuation(csvRows, byReference);
    const errors = [...plan.errors, ...baseSelection.errors];
    let selection: ReturnType<typeof mergeCatalogSelection> | null = null;
    if (!errors.length) {
      try {
        const incoming = new Map<string, CatalogProduct>();
        for (const row of plan.rows) {
          const product = byReference.get(normalizeCatalogReference(row.reference));
          if (!product) throw new Error(`A referência ${row.reference} precisa ser consultada novamente.`);
          const quantity = parseCatalogQuantity(row.quantityText);
          if (quantity.error || quantity.value === null) throw new Error(quantity.error || "Informe a quantidade.");
          const item = incoming.get(product.id) || { ...product, variations: [], selectedPhotoIds: photoPreferences[product.id] ?? null };
          item.variations!.push({ color: row.color.trim(), quantity: quantity.value, notes: row.notes });
          incoming.set(product.id, item);
        }
        selection = csvRows.length
          ? mergeCatalogSelection(baseSelection.items, [...incoming.values()], importMode, { clearEmptyNotes, notesColumnPresent: hasNotesColumn })
          : mergeCatalogSelection([], baseSelection.items, "replace");
      } catch (cause) { errors.push(errorText(cause)); }
    }
    return { plan, selection, errors: [...new Set(errors)] };
  }, [continueReview, csvRows, byReference, baseSelection, photoPreferences, importMode, clearEmptyNotes, hasNotesColumn]);

  function confirmReviewContinuation() {
    if (!continuation?.selection || continuation.errors.length) return;
    const { plan } = continuation;
    // Apply the reviewed selection itself. A blanket validation bypass would
    // lose duplicate quantities and still be rejected when saving the catalog.
    if (csvRows.length) setCsvRows(plan.rows);
    setWarningsAccepted(true);
    if (csvRows.length && importMode === "replace" && baseOrder.length) setReplaceConfirmed(true);
    setDuplicateNotes({}); setContinueReview(false); setError("");
    const details = ["Revisão confirmada. Confira a apresentação e clique em Criar catálogo ou Salvar alterações."];
    if (plan.duplicateGroups.length) details.push(`${number(plan.duplicateGroups.length)} grupo(s) repetido(s) reunido(s), com as quantidades somadas e as observações preservadas.`);
    if (plan.invalidRows.length) details.push(`${number(plan.invalidRows.length)} linha(s) inválida(s) ficaram fora desta seleção, conforme sua confirmação.`);
    setMessage(details.join(" "));
    setStep(3);
  }

  function updateCsv(id: string, patch: Partial<CatalogCsvRow>) { setCsvRows(old => old.map(row => row.id === id ? { ...row, ...patch } : row)); setWarningsAccepted(false); setReplaceConfirmed(false); }
  function updateManual(id: string, patch: Partial<ManualRow>) { setBaseRows(old => old.map(row => row.id === id ? { ...row, ...patch, ...(patch.color !== undefined && normalizeColorKey(patch.color) !== normalizeColorKey(row.color) ? { colorSnapshot: undefined, colorSnapshotDisabled: undefined } : {}), unquantified: false } : row)); setWarningsAccepted(false); }
  function removeManual(productId: string) { setBaseOrder(old => old.filter(id => id !== productId)); setBaseRows(old => old.filter(row => row.productId !== productId)); }
  function moveItem(id: string, direction: number) {
    const ids = finalItems.map(product => product.id); const index = ids.indexOf(id); const next = index + direction;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]]; setFinalOrder(ids);
  }
  function togglePhoto(product: CatalogProduct, photoId: string) {
    const ids = catalogSelectedPhotos(product).map(photo => photo.id);
    setPhotoPreferences(old => ({ ...old, [product.id]: ids.includes(photoId) ? ids.filter(id => id !== photoId) : [...ids, photoId].slice(0, 4) }));
  }
  function movePhoto(product: CatalogProduct, photoId: string, direction: number) {
    const ids = catalogSelectedPhotos(product).map(photo => photo.id), index = ids.indexOf(photoId), next = index + direction;
    if (index < 0 || next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    setPhotoPreferences(old => ({ ...old, [product.id]: ids }));
  }
  function makePhotoFirst(product: CatalogProduct, photoId: string) {
    const ids = catalogSelectedPhotos(product).map(photo => photo.id);
    setPhotoPreferences(old => ({ ...old, [product.id]: [photoId, ...ids.filter(id => id !== photoId)].slice(0, 4) }));
  }

  function consolidateDuplicates() {
    const changes = new Map<string, CatalogCsvRow>(); const removing = new Set<string>(); let unresolved = 0;
    for (const [key, rows] of duplicateGroups) {
      const invalidRow = rows.some(row => validateCatalogCsvRow(row, byReference.get(normalizeCatalogReference(row.reference))).errors.length > 0);
      if (invalidRow) { unresolved++; continue; }
      const quantities = rows.map(row => parseCatalogQuantity(row.quantityText));
      if (quantities.some(value => value.error || value.value === null)) { unresolved++; continue; }
      const total = quantities.reduce((sum, value) => sum + value.value!, 0);
      if (!Number.isSafeInteger(total)) { unresolved++; continue; }
      const differentNotes = [...new Set(rows.map(row => row.notes).filter(Boolean))];
      const notesChoice = duplicateNotes[key];
      if (differentNotes.length > 1 && !notesChoice) { unresolved++; continue; }
      const notesValue = notesChoice === "combine" ? differentNotes.join("\n") : notesChoice?.startsWith("note:") ? differentNotes[Number(notesChoice.slice(5))] : differentNotes[0] || "";
      if (notesValue.length > CATALOG_LIMITS.variationNotes) { unresolved++; continue; }
      changes.set(rows[0].id, { ...rows[0], quantityText: String(total), notes: notesValue, sourceLines: rows.flatMap(row => row.sourceLines) });
      rows.slice(1).forEach(row => removing.add(row.id));
    }
    setCsvRows(old => old.filter(row => !removing.has(row.id)).map(row => changes.get(row.id) || row));
    setDuplicateReview(false); setWarningsAccepted(false);
    setMessage(`${changes.size} grupo(s) consolidado(s).${unresolved ? ` ${unresolved} grupo(s) permanece(m) pendente(s) para correção.` : ""}`);
  }

  function errorReport() {
    const csv = "\uFEFFLinha;Referência;Coluna;Valor recebido;Motivo\r\n" + reviewedRows.flatMap(value => [...value.errors, ...value.warnings, ...(value.duplicate ? ["Referência e cor duplicadas: consolidar ou corrigir"] : [])].map(reason => [value.row.sourceLines.join(", "), value.row.reference, "Revisão", `${value.row.color} / ${value.row.quantityText}`, reason].map(field => `"${(/^[=+@\-\t\r\n]/.test(String(field)) ? "\t" : "") + String(field).replace(/"/g, '""')}"`).join(";"))).join("\r\n");
    downloadText("pendencias-catalogo-pln.csv", csv);
  }

  function advance() {
    setError(""); setMessage("");
    if (step === 0 && !name.trim()) { setError("Informe o nome do catálogo."); return; }
    if (step === 1 && !canReview) { setError("Selecione ao menos uma referência ou importe um CSV."); return; }
    if (step === 2 && (reviewBlocked || replacementPending)) { setContinueReview(true); return; }
    if (step === 1) setReviewTab(csvRows.length ? "csv" : "manual");
    setStep(value => Math.min(3, value + 1));
  }

  async function readOperation(key: string) {
    let response: Response;
    try {
      response = await fetch(`/api/catalogs/save-operations/${encodeURIComponent(key)}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new Error("A conexão não confirmou o envio anterior. Tente novamente; seu rascunho e a chave de gravação foram preservados.");
    }
    const isJson = /application\/json/i.test(response.headers.get("content-type") || "");
    if (response.status === 401 || response.status === 403 || (!isJson && response.ok) || (response.url && new URL(response.url).origin !== window.location.origin)) {
      throw new Error("Sua sessão expirou. Entre novamente para conferir a gravação anterior. Seu rascunho foi preservado.");
    }
    if (!isJson) throw new Error("Não foi possível conferir o envio anterior. Tente novamente antes de iniciar outro envio.");
    if (response.status === 404) return null;
    const value = await response.json() as { status: "staging" | "complete" | "committing"; catalogId?: string; revision?: number; error?: string };
    if (!response.ok) throw new Error(value.error || "Não foi possível conferir o envio anterior. Tente novamente antes de iniciar outro envio.");
    return value;
  }

  async function save() {
    if (!name.trim()) { setError("Informe o nome do catálogo."); setStep(0); return; }
    if (reviewBlocked || replacementPending) { setError(""); setStep(2); setContinueReview(true); return; }
    if (!scope || !draftKey) {
      setError("Não foi possível preparar a recuperação desta gravação na sua sessão. Verifique a conexão e tente novamente. Mantenha esta tela aberta para preservar suas alterações.");
      setDraftStatus("Gravação não iniciada — alterações nesta tela");
      return;
    }
    stopDraftTimer();
    setBusy(true); setError(""); setSaveProgress({ done: 0, total: 1, label: "Preparando gravação…" });
    let recoveryPersisted = false;
    let payload = { ...(targetId !== "new" ? { catalogId: targetId, baseRevision } : {}), name: name.trim(), client: client.trim(), notes, presentation, items: catalogSelectionFromProducts(finalItems) };
    const hashPayload = async () => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)))), value => value.toString(16).padStart(2, "0")).join("");
    try {
      let hash = await hashPayload();
      let key = saveAttempt?.key || idempotencyKey;
      if (saveAttempt && hash !== saveAttempt.hash) {
        let prior = await readOperation(saveAttempt.key);
        if (prior?.status === "staging") {
          const discarded = await api<{ discarded: boolean; status: string }>(`/api/catalogs/save-operations/${encodeURIComponent(saveAttempt.key)}`, { method: "DELETE" });
          prior = discarded.discarded ? null : await readOperation(saveAttempt.key);
        }
        if (prior?.status === "complete" && prior.catalogId && (targetId === (saveAttempt.targetId || "new") || targetId === prior.catalogId)) {
          const recovered = await api<CatalogDetail>(`/api/catalogs/${prior.catalogId}`);
          if (recovered.revision !== prior.revision) {
            setTargetId(recovered.id); setConflictLatest(recovered); setConflictApproved(false);
            throw new Error("O envio anterior foi salvo e o catálogo recebeu outra alteração. Compare a versão atual antes de aplicar seu rascunho.");
          }
          payload = { ...payload, catalogId: recovered.id, baseRevision: recovered.revision ?? 0 };
          setTargetId(recovered.id); setBaseRevision(recovered.revision ?? 0);
          hash = await hashPayload();
          setMessage("O envio anterior foi recuperado. As alterações deste rascunho serão aplicadas ao mesmo catálogo.");
        } else if (prior && prior.status !== "complete") throw new Error("O envio anterior ainda está sendo concluído. Aguarde a confirmação antes de salvar alterações adicionais.");
        key = uid(); setIdempotencyKey(key);
      }
      const attempt = { key, hash, targetId: payload.catalogId || "new" };
      setSaveAttempt(attempt);
      recoveryPersisted = await persistDraft(attempt, { targetId: payload.catalogId || "new", baseRevision: payload.baseRevision ?? 0 });
      if (!recoveryPersisted) throw new Error("Não foi possível guardar o rascunho e a identificação desta gravação. O envio não foi iniciado. Mantenha esta tela aberta e tente novamente para preservar suas alterações.");
      const saved = await saveCatalogSelection(payload, { idempotencyKey: key, onProgress: setSaveProgress });
      if (draftKey) await deleteCatalogDraft(draftKey);
      setDraftStatus("Catálogo salvo"); onSaved(saved);
    } catch (cause) { setError(errorText(cause)); setDraftStatus(recoveryPersisted ? "Falha ao salvar — rascunho preservado" : "Gravação não iniciada — alterações nesta tela"); }
    finally { setBusy(false); setSaveProgress(null); }
  }

  async function refreshConflict() {
    if (targetId === "new") return;
    setBusy(true);
    try {
      const latest = await api<CatalogDetail>(`/api/catalogs/${targetId}`);
      setConflictLatest(latest); setConflictApproved(false);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function refreshMaster() {
    setBusy(true); setError("");
    try {
      await resolveReferences([...baseOrder.map(id => products[id]?.reference || ""), ...csvRows.map(row => row.reference)]);
      setWarningsAccepted(false); setReplaceConfirmed(false); setStep(2);
      setMessage("Os dados do acervo foram consultados novamente. Confira a revisão e confirme os avisos antes de salvar.");
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); setFileProgress(""); }
  }

  return <Modal title={initial ? "Editar catálogo" : "Montar catálogo"} eyebrow="PLN · SELEÇÃO COMERCIAL" wide onClose={requestClose}>
    <div className="catalog-wizard">
      <nav className="wizard-steps" aria-label="Etapas do catálogo">{steps.map((item, index) => <button type="button" key={item.label} className={`${index === step ? "active" : ""} ${index < step ? "complete" : ""}`} disabled={busy || index > step} aria-current={index === step ? "step" : undefined} onClick={() => setStep(index)}><span>{index < step ? <Check size={15}/> : String(index + 1).padStart(2, "0")}</span><div><strong>{item.label}</strong><small>{item.text}</small></div></button>)}</nav>
      <div className="wizard-body" ref={body}>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {message && <div className="commercial-info" role="status"><Info size={17}/><p>{message}</p></div>}
        {restored && <div className="wizard-restored"><RotateCcw size={16}/><span>Seu rascunho desta sessão foi recuperado.</span><button className="text-button" onClick={() => setRestored(false)} aria-label="Fechar aviso de recuperação"><X size={15}/></button></div>}
        {!hydrated ? <div className="loading-state"><LoaderCircle className="spin" size={22}/>Preparando a seleção…</div> : <>
          {step === 0 && <div className="wizard-identification"><section><div className="wizard-section-heading"><span className="eyebrow">01 · IDENTIFICAÇÃO</span><h3>Uma seleção para a próxima conversa.</h3><p>Identifique a apresentação e escolha como reunir suas referências.</p></div><div className="form-grid single">
            {!initial && !!catalogs.length && <label>Destino da seleção<select value={targetId} onChange={event => void selectDestination(event.target.value)} disabled={busy}><option value="new">Criar um novo catálogo</option>{catalogs.map(catalog => <option value={catalog.id} key={catalog.id}>{catalog.name}{catalog.client ? ` · ${catalog.client}` : ""}</option>)}</select></label>}
            <label>Nome do catálogo <span className="required">*</span><input value={name} maxLength={CATALOG_LIMITS.name} onChange={event => setName(event.target.value)} placeholder="Ex.: Alto Verão · Seleção comercial" autoFocus/></label>
            <label>Cliente / comprador <span className="field-optional">opcional</span><input value={client} maxLength={CATALOG_LIMITS.client} onChange={event => setClient(event.target.value)} placeholder="Para quem é esta apresentação?"/></label>
            <label>Observações gerais <span className="field-optional">opcional</span><textarea rows={3} value={notes} maxLength={CATALOG_LIMITS.notes} onChange={event => setNotes(event.target.value)} placeholder="Contexto e informações para esta seleção."/></label>
          </div></section><aside className="wizard-intro-panel"><span className="wizard-intro-icon"><BookOpen size={34} strokeWidth={1.2}/></span><span className="eyebrow">DO ACERVO À APRESENTAÇÃO</span><h3>Referências certas.<br/>Quantidades claras.</h3><p>Escolha peças do acervo ou traga uma planilha com cores e quantidades.</p><div className="wizard-source-choices">{[{ id: "csv" as const, icon: FileSpreadsheet, title: "Importar uma planilha", text: "Modelo padrão com referência, cor e quantidade." }, { id: "manual" as const, icon: Layers, title: "Selecionar no acervo", text: "Busque peças e monte a seleção manualmente." }].map(choice => <button type="button" key={choice.id} className={sourceMode === choice.id ? "active" : ""} aria-pressed={sourceMode === choice.id} onClick={() => setSourceMode(choice.id)}><choice.icon size={22}/><span><strong>{choice.title}</strong><small>{choice.text}</small></span><span className="choice-radio">{sourceMode === choice.id && <Check size={12}/>}</span></button>)}</div>{!!baseOrder.length && <p className="wizard-existing-count"><CheckCircle2 size={16}/>{number(baseOrder.length)} referência(s) já na seleção</p>}</aside></div>}
          {step === 1 && <section><div className="wizard-section-heading"><span className="eyebrow">02 · ORIGEM DA SELEÇÃO</span><h3>Traga sua seleção comercial.</h3><p>Combine referências escolhidas no acervo com uma planilha. A gravação acontece após a conferência.</p></div><div className="filter-tabs wizard-source-tabs" role="group" aria-label="Forma de montagem"><button className={sourceMode === "csv" ? "active" : ""} aria-pressed={sourceMode === "csv"} onClick={() => setSourceMode("csv")}><FileSpreadsheet size={16}/>Importar CSV</button><button className={sourceMode === "manual" ? "active" : ""} aria-pressed={sourceMode === "manual"} onClick={() => setSourceMode("manual")}><Layers size={16}/>Selecionar no acervo<span>{baseOrder.length}</span></button></div>
            {sourceMode === "csv" ? <><div className="wizard-import-layout"><div className={`wizard-dropzone ${dragOver ? "drag-over" : ""}`} onDragOver={event => { event.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={event => { event.preventDefault(); setDragOver(false); if (!busy && event.dataTransfer.files[0]) void loadFile(event.dataTransfer.files[0]); }}><span className="wizard-upload-icon"><Upload size={29} strokeWidth={1.3}/></span><h4>Arraste sua planilha CSV</h4><p>Até 10.000 registros · 5 MiB</p><button type="button" className="button primary" disabled={busy} onClick={() => fileInput.current?.click()}><FolderPlus size={17}/>Selecionar CSV</button><input ref={fileInput} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" className="sr-only" onChange={event => { if (event.target.files?.[0]) void loadFile(event.target.files[0]); event.target.value = ""; }}/><small>Referência + cor + quantidade em cada linha.</small></div><aside className="wizard-template-card"><span className="eyebrow">COMECE PELO MODELO</span><h4>Uma planilha simples. <br/>Uma revisão completa.</h4><div className="template-columns"><span>Referência</span><span>Cor</span><span>Quantidade</span><span>Observação <small>opcional</small></span></div><button className="button secondary" onClick={() => downloadText("modelo-catalogo-pln.csv", catalogCsvTemplate())}><Download size={16}/>Baixar modelo padrão</button><button className="text-button" onClick={() => downloadText("exemplo-catalogo-pln.csv", catalogCsvExample())}><FileSpreadsheet size={15}/>Baixar exemplo preenchido</button><p>O exemplo é demonstrativo e usa referências que precisam existir no seu acervo.</p></aside></div><div className="commercial-info"><Info size={18}/><p>No Excel, importe ou preencha <strong>Referência como Texto</strong> para preservar zeros e sufixos. Informe quantidades inteiras, como <strong>1200</strong>, sem pontos ou unidades.</p></div>
              {(fileInfo || pendingFile) && <div className="wizard-file-card"><FileSpreadsheet size={24}/><div><strong>{pendingFile?.name || fileInfo?.name}</strong><span>{number(fileInfo?.records || 0)} registro(s) · {((pendingFile?.size || fileInfo?.size || 0) / 1024).toFixed(1)} KiB · {fileInfo?.encoding?.toUpperCase()}</span></div>{!parsed && !!csvRows.length && <span className="wizard-status valid"><CheckCircle2 size={14}/>Na revisão</span>}</div>}
              {busy && <div className="wizard-progress" role="status"><LoaderCircle className="spin" size={18}/>{fileProgress || "Preparando…"}</div>}
              {parsed && <section className="wizard-file-mapping"><div className="wizard-section-heading"><h4>Confira a leitura do arquivo</h4><p>Colunas extras podem ser ignoradas; dados técnicos do acervo permanecem preservados.</p></div><div className="form-grid"><label>Codificação<select value={encoding} onChange={event => { const value = event.target.value as typeof encoding; setEncoding(value); if (rawPendingFile.current) void loadFile(rawPendingFile.current, value); }}><option value="auto">Detectar automaticamente</option><option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252 (Excel legado)</option></select></label><label>Separador<select value={delimiter} onChange={event => { const value = event.target.value as typeof delimiter; setDelimiter(value); const next = parseCatalogCsv(fileText, { ...(value !== "auto" ? { delimiter: value } : {}) }); setParsed(next); setMapping(next.mapping); }}><option value="auto">Detectar automaticamente</option><option value=";">Ponto e vírgula (;)</option><option value=",">Vírgula (,)</option><option value={"\t"}>Tabulação</option></select></label></div><div className="wizard-mapping-grid">{fields.map(field => <label key={field.key}>{field.label}{field.required && <span className="required"> *</span>}<select value={mapping[field.key] ?? ""} onChange={event => { const next = { ...mapping }; if (event.target.value === "") delete next[field.key]; else next[field.key] = Number(event.target.value); setMapping(next); remap(next); }}><option value="">{field.required ? "Escolha uma coluna" : "Não utilizar"}</option>{parsed.headers.map((header, index) => <option key={index} value={index}>{index + 1}. {header || "Sem título"}</option>)}</select></label>)}</div>{needsEncodingConfirmation && <label className="wizard-check warning"><input type="checkbox" checked={encodingConfirmed} onChange={event => setEncodingConfirmed(event.target.checked)}/>Conferi a prévia e confirmo a leitura em Windows-1252.</label>}{parsed.unknownColumns.length > 0 && <label className="wizard-check"><input type="checkbox" checked={ignoreUnknownColumns} onChange={event => { setIgnoreUnknownColumns(event.target.checked); remap(mapping, delimiter, event.target.checked); }}/>Ignorar colunas extras: {parsed.unknownColumns.map(column => column.header).join(", ")}</label>}{parsed.delimiterAmbiguous && delimiter === "auto" && <p className="wizard-field-error">Escolha o separador para confirmar a leitura.</p>}{parsed.errors.map((value, index) => <p className="wizard-field-error" key={index}>{value}</p>)}<div className="table-scroll mapping-preview"><table><thead><tr><th>Referência</th><th>Cor</th><th>Quantidade</th><th>Observação</th></tr></thead><tbody>{parsed.rows.slice(0, 3).map(row => <tr key={row.id}><td>{row.reference}</td><td>{row.color}</td><td>{row.quantityText}</td><td>{row.notes}</td></tr>)}</tbody></table></div><div className="button-row"><button className="button secondary" onClick={() => { setParsed(null); setPendingFile(null); setFileText(""); setError(""); }}>Cancelar leitura</button><button className="button primary" disabled={busy || parsed.tooManyRows || (needsEncodingConfirmation && !encodingConfirmed)} onClick={() => void acceptFile()}>Usar esta planilha <ArrowRight size={16}/></button></div></section>}
            </> : <><form className="wizard-search" onSubmit={searchProducts}><label><Search size={18}/><input value={productQuery} onChange={event => setProductQuery(event.target.value)} placeholder="Busque referência, descrição, tecido ou cor" aria-label="Buscar no acervo"/></label><button className="button secondary" disabled={searchBusy}>{searchBusy ? <LoaderCircle size={16} className="spin"/> : <Search size={16}/>}Buscar</button></form><div className="wizard-product-results">{productResults.map(product => <button className={baseOrder.includes(product.id) ? "selected" : ""} key={product.id} onClick={() => void addManual(product)} disabled={baseOrder.includes(product.id)}><span className="wizard-product-thumb">{product.coverUrl ? <img src={product.coverUrl} alt="" loading="lazy"/> : <ImageIcon size={22}/>}</span><span><strong>{product.reference}</strong><small>{product.name || "Sem descrição"}</small></span>{baseOrder.includes(product.id) ? <CheckCircle2 size={18}/> : <Plus size={18}/>}</button>)}</div>{!productResults.length && <div className="wizard-manual-empty"><Search size={26}/><p>Busque no acervo para adicionar peças à seleção.</p></div>}</>}
            {!!baseOrder.length && <section className="wizard-selected-chips"><div><strong>Seleção atual</strong><span>{number(baseOrder.length)} referência(s)</span></div><div>{baseOrder.map(id => <span key={id}><strong>{products[id]?.reference || id}</strong><button onClick={() => removeManual(id)} aria-label={`Remover ${products[id]?.reference} da seleção`}><X size={13}/></button></span>)}</div></section>}
          </section>}
          {step === 2 && <section><div className="wizard-section-heading"><span className="eyebrow">03 · REVISÃO COMERCIAL</span><h3>Confira cada cor. Valide cada quantidade.</h3><p>Os campos comerciais são editáveis. Descrição, tecido e fotografias vêm do acervo.</p></div><div className="wizard-review-tabs"><div className="filter-tabs" role="group" aria-label="Revisar origem"><button className={reviewTab === "csv" ? "active" : ""} disabled={!csvRows.length} aria-pressed={reviewTab === "csv"} onClick={() => setReviewTab("csv")}><FileSpreadsheet size={16}/>Planilha<span>{number(csvRows.length)}</span></button><button className={reviewTab === "manual" ? "active" : ""} aria-pressed={reviewTab === "manual"} onClick={() => setReviewTab("manual")}><Layers size={16}/>Seleção atual<span>{number(baseOrder.length)}</span></button></div><button className="text-button" onClick={() => setStep(1)}><Plus size={15}/>Adicionar referências</button></div>
            {reviewTab === "csv" && !!csvRows.length ? <><div className="wizard-review-metrics"><div><span>Registros recebidos</span><strong>{number(fileInfo?.records || csvRows.length)}</strong></div><div><span>Referências válidas</span><strong>{number(incomingItems.length)}</strong></div><div><span>Variações válidas</span><strong>{number(reviewedRows.filter(value => !value.errors.length && !value.duplicate).length)}</strong></div><div><span>{errorCount ? "Subtotal provisório" : "Peças na planilha"}</span><strong>{Number.isSafeInteger(validCsvPieces) ? number(validCsvPieces) : "Acima do limite"}</strong></div><div className={errorCount ? "metric-error" : ""}><span>Pendências</span><strong>{number(errorCount)}</strong></div><div className={warningCount ? "metric-warning" : ""}><span>Avisos</span><strong>{number(warningCount)}</strong></div></div>
              <div className="wizard-review-toolbar"><div className="filter-tabs" role="group" aria-label="Filtrar revisão">{[{ value: "all" as const, label: "Todas" }, { value: "errors" as const, label: "Erros", count: errorCount }, { value: "warnings" as const, label: "Avisos", count: warningCount }, { value: "duplicates" as const, label: "Duplicidades", count: duplicateGroups.length }].map(item => <button key={item.value} className={filter === item.value ? "active" : ""} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div><label className="wizard-filter-search"><Search size={15}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Filtrar referência, nome ou cor" aria-label="Filtrar linhas da planilha"/></label></div>
              <div className="wizard-review-actions">{!!duplicateGroups.length && <button className="button secondary" onClick={() => { setDuplicateReview(true); setDuplicateNotes({}); }}><Layers size={16}/>Revisar {duplicateGroups.length} duplicidade(s)</button>}{(errorCount > 0 || warningCount > 0) && <button className="text-button" onClick={errorReport}><Download size={15}/>Baixar pendências</button>}<button className="text-button" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await resolveReferences(csvRows.map(row => row.reference)); } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); setFileProgress(""); } }}><RotateCcw size={15}/>Conferir códigos no acervo</button></div>
              <div className="wizard-review-table-wrap"><table className="wizard-review-table" onKeyDown={tableKeyboard}><thead><tr><th>Origem</th><th>Referência / acervo</th><th>Cor selecionada</th><th className="numeric">Quantidade</th><th>Observação comercial</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>{filteredRows.slice(currentReviewPage * 25, currentReviewPage * 25 + 25).map(({ row, product, errors, warnings, duplicate, status }) => <tr key={row.id} className={`review-row-${status}`}><td className="row-source"><span>Linha</span><strong title={row.sourceLines.join(", ")}>{row.sourceLines.length > 2 ? `${row.sourceLines[0]} +${row.sourceLines.length - 1}` : row.sourceLines.join(", ")}</strong></td><td><div className="review-product-cell"><span className="review-thumb">{product?.coverUrl ? <img src={product.coverUrl} alt="" loading="lazy"/> : <ImageIcon size={17}/>}</span><div><input className={!product ? "field-invalid" : ""} value={row.reference} maxLength={80} aria-label={`Referência da linha ${row.sourceLines[0]}`} onChange={event => updateCsv(row.id, { reference: event.target.value })} onBlur={() => { if (row.reference.trim() && !byReference.has(normalizeCatalogReference(row.reference))) void resolveReferences([row.reference]).catch(cause => setError(errorText(cause))).finally(() => setFileProgress("")); }}/><span className="review-description" title={product?.name || "Referência não vinculada"}>{product?.name || "Não encontrada no acervo"}</span><button className="text-button" onClick={() => { setLookupRow(row.id); setLookupQuery(row.reference); setLookupResults([]); }}><Search size={12}/>Buscar / corrigir</button></div></div></td><td><input value={row.color} maxLength={CATALOG_LIMITS.color} aria-label={`Cor da linha ${row.sourceLines[0]}`} onChange={event => updateCsv(row.id, { color: event.target.value })}/>{product?.colors && <span className="review-master-colors" title={product.colors}>Acervo: {product.colors}</span>}</td><td className="numeric"><input value={row.quantityText} inputMode="numeric" className="numeric" aria-label={`Quantidade da linha ${row.sourceLines[0]}`} onChange={event => updateCsv(row.id, { quantityText: event.target.value })}/></td><td><textarea value={row.notes} rows={1} maxLength={CATALOG_LIMITS.variationNotes} aria-label={`Observação da linha ${row.sourceLines[0]}`} onChange={event => { setHasNotesColumn(true); updateCsv(row.id, { notes: event.target.value }); }}/></td><td className="review-row-status"><span className={`wizard-status ${status}`}>{status === "valid" ? <CheckCircle2 size={13}/> : status === "warning" ? <AlertTriangle size={13}/> : <AlertCircle size={13}/>} {duplicate ? "Duplicada" : status === "error" ? "Corrigir" : status === "warning" ? "Conferir" : "Válida"}</span>{[...errors, ...warnings, ...(duplicate ? ["Mesma referência + cor em outras linhas. Consolide ou corrija."] : [])].map((text, index) => <small key={index}>{text}</small>)}</td><td><button className="icon-button danger" aria-label={`Excluir linha ${row.sourceLines[0]} da seleção`} onClick={() => { setCsvRows(old => old.filter(item => item.id !== row.id)); setWarningsAccepted(false); }}><Trash2 size={15}/></button></td></tr>)}</tbody></table>{!filteredRows.length && <div className="wizard-table-empty">Nenhuma linha neste filtro.</div>}</div>
              <div className="wizard-review-pagination"><span>{filteredRows.length ? currentReviewPage * 25 + 1 : 0}–{Math.min(currentReviewPage * 25 + 25, filteredRows.length)} de {number(filteredRows.length)} registros</span><div><button className="button secondary" disabled={!currentReviewPage} onClick={() => setReviewPage(currentReviewPage - 1)}><ChevronLeft size={15}/>Anterior</button><span>{currentReviewPage + 1} / {reviewPages}</span><button className="button secondary" disabled={currentReviewPage + 1 >= reviewPages} onClick={() => setReviewPage(currentReviewPage + 1)}>Próxima<ChevronRight size={15}/></button></div></div>

            </> : <><div className="commercial-info"><Info size={17}/><p>Referências manuais podem permanecer sem quantidade. Ao preencher uma quantidade, informe também a cor correspondente.</p></div>{baseSelection.errors.map((value, index) => <p className="wizard-field-error" key={index}>{value}</p>)}<div className="wizard-review-table-wrap"><table className="wizard-review-table manual-review-table" onKeyDown={tableKeyboard}><thead><tr><th>Referência / acervo</th><th>Cor selecionada</th><th className="numeric">Quantidade</th><th>Observação comercial</th><th>Ações</th></tr></thead><tbody>{baseRows.slice(manualPage * 25, manualPage * 25 + 25).map(row => { const product = products[row.productId]; return <tr key={row.id}><td><div className="review-product-cell"><span className="review-thumb">{product?.coverUrl ? <img src={product.coverUrl} alt="" loading="lazy"/> : <ImageIcon size={17}/>}</span><div><strong>{product?.reference || "Referência"}</strong><span className="review-description">{product?.name}</span><button className="text-button" onClick={() => onOpenMaster(row.productId)}>Ver ficha <ArrowUpRight size={12}/></button></div></div></td><td><input value={row.color} maxLength={CATALOG_LIMITS.color} aria-label={`Cor de ${product?.reference}`} placeholder="Ainda não selecionada" onChange={event => updateManual(row.id, { color: event.target.value })}/>{product?.colors && <span className="review-master-colors" title={product.colors}>Acervo: {product.colors}</span>}</td><td><input className="numeric" value={row.quantityText} inputMode="numeric" placeholder="Não informada" aria-label={`Quantidade de ${product?.reference}`} onChange={event => updateManual(row.id, { quantityText: event.target.value })}/></td><td><textarea rows={1} value={row.notes} maxLength={CATALOG_LIMITS.variationNotes} aria-label={`Observação de ${product?.reference}`} onChange={event => updateManual(row.id, { notes: event.target.value })}/></td><td><div className="button-row"><button className="icon-button" aria-label={`Adicionar cor a ${product?.reference}`} onClick={() => setBaseRows(old => [...old, { id: uid(), productId: row.productId, color: "", quantityText: "", notes: "" }])}><Plus size={16}/></button><button className="icon-button danger" aria-label={`Remover variação de ${product?.reference}`} onClick={() => { if (baseRows.filter(value => value.productId === row.productId).length === 1) removeManual(row.productId); else setBaseRows(old => old.filter(value => value.id !== row.id)); }}><Trash2 size={15}/></button></div></td></tr>; })}</tbody></table>{!baseRows.length && <div className="wizard-table-empty">A seleção atual está vazia. Adicione referências ou utilize a planilha importada.</div>}</div>{baseRows.length > 25 && <div className="wizard-review-pagination"><span>{manualPage * 25 + 1}–{Math.min(manualPage * 25 + 25, baseRows.length)} de {number(baseRows.length)} linhas</span><div><button className="button secondary" disabled={!manualPage} onClick={() => setManualPage(manualPage - 1)}><ChevronLeft size={15}/>Anterior</button><button className="button secondary" disabled={(manualPage + 1) * 25 >= baseRows.length} onClick={() => setManualPage(manualPage + 1)}>Próxima<ChevronRight size={15}/></button></div></div>}<CommercialMetrics items={baseSelection.items} compact/></>}
            {!!manualWarnings.length && <div className="wizard-manual-warnings"><strong>Avisos da seleção atual</strong>{manualWarnings.slice(0, 10).map((text, index) => <p key={index}>{text}</p>)}{manualWarnings.length > 10 && <p>Mais {manualWarnings.length - 10} aviso(s). Revise os campos comerciais na aba Seleção atual.</p>}</div>}
            {!!allWarningCount && <label className="wizard-check warning"><input type="checkbox" checked={warningsAccepted} onChange={event => setWarningsAccepted(event.target.checked)}/><span>Revisei os {number(allWarningCount)} aviso(s) e confirmo essas cores para este catálogo. O cadastro do acervo será preservado.</span></label>}
            {!!csvRows.length && <section className="wizard-merge-section"><div><span className="eyebrow">APLICAÇÃO DA PLANILHA</span><h4>Como aplicar as quantidades?</h4><p>A prévia é recalculada sem gravar o catálogo.</p></div><div className="wizard-mode-cards">{([{ value: "merge", text: "Atualiza combinações existentes, adiciona novas e preserva as demais." }, { value: "sum", text: "Soma às quantidades conhecidas e mantém os itens ausentes do CSV." }, { value: "replace", text: "Mantém somente as referências e cores presentes nesta planilha." }] as const).map(mode => <button type="button" key={mode.value} className={importMode === mode.value ? "active" : ""} aria-pressed={importMode === mode.value} onClick={() => { setImportMode(mode.value); setReplaceConfirmed(false); }}><span className="choice-radio">{importMode === mode.value && <Check size={12}/>}</span><strong>{modeLabels[mode.value]}{mode.value === "merge" && <small>Padrão</small>}</strong><p>{mode.text}</p></button>)}</div>{hasNotesColumn && <label className="wizard-check"><input type="checkbox" checked={clearEmptyNotes} onChange={event => setClearEmptyNotes(event.target.checked)}/><span>Limpar observações existentes quando a célula Observação estiver vazia nesta importação.</span></label>}{result.error && <ErrorNotice>{result.error}</ErrorNotice>}</section>}
          </section>}
          {step === 3 && <section><div className="wizard-section-heading"><span className="eyebrow">04 · APRESENTAÇÃO E CONFERÊNCIA</span><h3>Pronto para apresentar.</h3><p>Confira o resultado, escolha as fotografias e organize a ordem das referências.</p></div><div className="wizard-final-heading"><div><h4>{name}</h4>{client && <p>{client}</p>}{notes && <p className="wizard-general-notes">{notes}</p>}</div><span className="wizard-status valid"><CheckCircle2 size={14}/>{targetId === "new" ? "Novo catálogo" : "Alteração de catálogo"}</span></div><CommercialMetrics items={finalItems}/>
            {result.value && !!csvRows.length && <div className="wizard-impact"><div><span>Antes</span><strong>{number(result.value.before.references)} ref. · {number(result.value.before.pieces)} peças informadas</strong></div><ArrowRight size={19}/><div><span>Após {modeLabels[importMode].toLocaleLowerCase("pt-BR")}</span><strong>{number(result.value.after.references)} ref. · {number(result.value.after.pieces)} peças informadas</strong></div><p>{result.value.changes.addedReferences} referência(s) incluída(s) · {result.value.changes.removedReferences} removida(s) · {result.value.changes.addedVariations} variação(ões) incluída(s) · {result.value.changes.changedVariations} alterada(s) · {result.value.changes.removedVariations} removida(s)</p></div>}
            {!!csvRows.length && importMode === "replace" && !!baseOrder.length && <label className="wizard-check warning"><input type="checkbox" checked={replaceConfirmed} onChange={event => setReplaceConfirmed(event.target.checked)}/><span>Conferi o impacto e confirmo a substituição da seleção deste catálogo. As referências do acervo permanecem preservadas.</span></label>}
            {!catalogTotals(finalItems).complete && <div className="commercial-info"><Info size={17}/><p>Esta seleção contém referências sem quantidade. O PDF identificará as peças informadas e as pendências, sem apresentar um total completo.</p></div>}
            <CatalogPresentationControls value={presentation} onChange={setPresentation}/><CatalogColorReview items={finalItems} workspace={colorWorkspace} error={colorError} loading={colorLoading} onRetry={() => void loadColorWorkspace()} onSet={(key, snapshot) => setColorOverrides(current => ({ ...current, [key]: snapshot }))} onAuto={key => { setColorOverrides(current => { const next = { ...current }; delete next[key]; return next; }); setBaseRows(current => current.map(row => catalogColorKey(row.productId, row.color) === key ? { ...row, colorSnapshot: undefined, colorSnapshotDisabled: false } : row)); }} onApply={changes => setColorOverrides(current => ({ ...current, ...Object.fromEntries(changes.map(change => [change.key, change.snapshot])) }))}/>
            <div className="wizard-review-tabs"><div className="filter-tabs" role="group" aria-label="Organizar apresentação"><button className={presentationView === "photos" ? "active" : ""} aria-pressed={presentationView === "photos"} onClick={() => setPresentationView("photos")}><Camera size={16}/>Fotos e ordem</button><button className={presentationView === "preview" ? "active" : ""} aria-pressed={presentationView === "preview"} onClick={() => setPresentationView("preview")}><BookOpen size={16}/>Prévia comercial</button></div><span className="fine-print">As escolhas de fotos valem apenas para este catálogo.</span></div>
            {presentationView === "photos" ? <div className="wizard-photo-selection">{finalItems.map((product, index) => { const selectedPhotos = catalogSelectedPhotos(product); const unavailablePhotoIds = (product.selectedPhotoIds || []).filter(id => !(product.photos || []).some(photo => photo.id === id)); return <article key={product.id} className="wizard-photo-reference"><header><span className="wizard-reference-position">{String(index + 1).padStart(2, "0")}</span><div><strong>{product.reference}</strong><p>{product.name}</p></div><div className="button-row"><button className="icon-button" aria-label={`Mover ${product.reference} para cima`} disabled={!index} onClick={() => moveItem(product.id, -1)}><ArrowUp size={16}/></button><button className="icon-button" aria-label={`Mover ${product.reference} para baixo`} disabled={index === finalItems.length - 1} onClick={() => moveItem(product.id, 1)}><ArrowDown size={16}/></button></div></header>{unavailablePhotoIds.length > 0 && <div className="wizard-photo-warning"><AlertTriangle size={15}/><span>{unavailablePhotoIds.length} foto(s) escolhida(s) foi(ram) removida(s) do acervo. Revise as imagens abaixo.</span><button className="text-button" onClick={() => setPhotoPreferences(old => ({ ...old, [product.id]: selectedPhotos.map(photo => photo.id) }))}>Confirmar fotos disponíveis</button></div>}{product.photos?.length ? <div className="wizard-photo-options">{[...selectedPhotos, ...product.photos.filter(photo => !selectedPhotos.some(selected => selected.id === photo.id))].map(photo => { const selectedIndex = selectedPhotos.findIndex(value => value.id === photo.id); return <div className={`wizard-photo-option ${selectedIndex >= 0 ? "selected" : ""}`} key={photo.id}><button className="wizard-photo-toggle" type="button" onClick={() => togglePhoto(product, photo.id)} aria-pressed={selectedIndex >= 0} aria-label={`${selectedIndex >= 0 ? "Remover" : "Incluir"} foto ${photo.view} de ${product.reference}`}><img src={photo.url} alt={`${product.reference} — ${photo.view}`} loading="lazy"/><span className="photo-choice-check">{selectedIndex >= 0 && <Check size={13}/>}</span>{selectedIndex === 0 && <span className="photo-cover-badge">Principal</span>}</button><div><span>{photo.view !== "outro" ? photo.view : "Fotografia"}</span>{selectedIndex > 0 && <button className="text-button" onClick={() => makePhotoFirst(product, photo.id)}>Usar como principal</button>}{selectedIndex === 0 && <small>Foto de abertura</small>}{selectedIndex >= 0 && <span className="wizard-photo-order"><button className="icon-button" aria-label={`Mover foto de ${product.reference} para antes`} disabled={!selectedIndex} onClick={() => movePhoto(product, photo.id, -1)}><ChevronLeft size={12}/></button><small>{selectedIndex + 1} de {selectedPhotos.length}</small><button className="icon-button" aria-label={`Mover foto de ${product.reference} para depois`} disabled={selectedIndex === selectedPhotos.length - 1} onClick={() => movePhoto(product, photo.id, 1)}><ChevronRight size={12}/></button></span>}</div></div>; })}</div> : <p className="wizard-no-photos"><ImageIcon size={17}/>Esta referência não tem fotografias no acervo.</p>}{product.notes && <p className="wizard-photo-editorial-note">Confira as observações técnicas junto das imagens: <strong>{product.notes}</strong><button className="text-button" onClick={() => onOpenMaster(product.id)}>Revisar ficha do acervo <ArrowUpRight size={12}/></button></p>}<footer><span>{product.variations?.length || 0} variação(ões) de cor · {selectedPhotos.length} foto(s) selecionada(s)</span><button className="text-button" onClick={() => { setPreviewIndex(index); setPresentationView("preview"); }}>Conferir ficha <ArrowUpRight size={14}/></button></footer></article>; })}</div> : <div className="wizard-editorial-preview"><div className="wizard-preview-selector"><label>Referência<select value={Math.min(previewIndex, Math.max(0, finalItems.length - 1))} onChange={event => setPreviewIndex(Number(event.target.value))}>{finalItems.map((product, index) => <option value={index} key={product.id}>{index + 1}. {product.reference} · {product.name}</option>)}</select></label><span>{presentation.showSummary ? "Apresentação com resumo comercial ao final." : "Apresentação limpa, com fotos e cores selecionadas."}</span></div>{finalItems[Math.min(previewIndex, finalItems.length - 1)] && <CatalogEditorialCard product={finalItems[Math.min(previewIndex, finalItems.length - 1)]} index={Math.min(previewIndex, finalItems.length - 1)} count={finalItems.length} presentation={presentation}/>}<CatalogColorPalette items={finalItems} presentation={presentation}/></div>}
            {allWarningCount > 0 && <div className="wizard-confirmed-warnings"><CheckCircle2 size={16}/>{number(allWarningCount)} aviso(s) da seleção revisado(s) e confirmado(s).</div>}
            {error && /alterad|revis|conflit|acervo/i.test(error) && <div className="wizard-conflict-actions">{targetId !== "new" && <button className="button secondary" onClick={() => void refreshConflict()}><RotateCcw size={16}/>Comparar versão salva</button>}<button className="button secondary" onClick={() => void refreshMaster()}><RotateCcw size={16}/>Conferir dados atuais do acervo</button></div>}
          </section>}
        </>}
      </div>
      <footer className="wizard-footer"><div className="wizard-draft-state"><span className={busy ? "saving" : ""}/><span>{saveProgress?.label || draftStatus}</span></div>{saveProgress && <progress max={saveProgress.total} value={saveProgress.done} aria-label="Progresso da gravação"/>}<div className="button-row">{step > 0 ? <button type="button" className="button secondary" disabled={busy} onClick={() => { setError(""); setStep(step - 1); }}><ArrowLeft size={16}/>Voltar</button> : <button type="button" className="button ghost" disabled={busy} onClick={requestClose}>Fechar</button>}{step < 3 ? <button type="button" className="button primary" disabled={busy || !hydrated || (step === 1 && !!parsed)} onClick={advance}>Continuar <ArrowRight size={17}/></button> : <button type="button" className="button primary" disabled={busy || !hydrated} onClick={() => void save()}>{busy ? <LoaderCircle className="spin" size={17}/> : <CheckCircle2 size={17}/>} {targetId === "new" ? "Criar catálogo" : "Salvar alterações"}</button>}</div></footer>
      {continueReview && continuation && <CatalogReviewConfirmation plan={continuation.plan} selection={continuation.selection} errors={continuation.errors} warningCount={allWarningCount} replaceSelection={csvRows.length > 0 && importMode === "replace" && baseOrder.length > 0} onConfirm={confirmReviewContinuation} onCancel={() => setContinueReview(false)} onDownloadIssues={errorReport}/>}
      {closePrompt && <div className="wizard-overlay" role="alertdialog" aria-modal="true" aria-labelledby="draft-close-title"><div className="wizard-overlay-card"><BookOpen size={28}/><h3 id="draft-close-title">Continuar depois?</h3><p>O rascunho fica disponível nesta sessão. A seleção definitiva só muda ao salvar o catálogo.</p><div className="button-row"><button className="button secondary" onClick={() => setClosePrompt(false)}>Continuar editando</button><button className="button secondary" onClick={async () => { stopDraftTimer(); if (await persistDraft()) onClose(); else { setClosePrompt(false); setError("Não foi possível guardar o rascunho. Mantenha esta tela aberta para preservar suas alterações."); } }}>Fechar e manter rascunho</button><button className="button primary" onClick={() => { setClosePrompt(false); if (step === 3) { void save(); return; } if (!name.trim()) { setStep(0); setError("Informe o nome do catálogo antes de salvar."); return; } if (parsed || !canReview) { setStep(1); setMessage("Conclua a seleção das referências antes de salvar."); return; } setStep(2); setMessage("Confira a seleção e continue para salvar o catálogo."); }}>{step === 3 ? "Salvar catálogo e sair" : "Revisar e salvar catálogo"}</button></div><button className="text-button danger" onClick={async () => { stopDraftTimer(); if (draftKey) await deleteCatalogDraft(draftKey); onClose(); }}>Descartar rascunho</button></div></div>}
      {conflictLatest && <div className="wizard-overlay" role="dialog" aria-modal="true" aria-labelledby="conflict-title"><div className="wizard-overlay-card conflict-card"><header><div><span className="eyebrow">EDIÇÃO SIMULTÂNEA</span><h3 id="conflict-title">Compare as seleções</h3></div><button className="icon-button" aria-label="Fechar comparação" onClick={() => setConflictLatest(null)}><X size={20}/></button></header><p>Outra gravação alterou este catálogo. Seu rascunho foi preservado. Confira as diferenças antes de aplicar a sua seleção.</p><h4>Versão salva agora</h4><p>{conflictLatest.name}{conflictLatest.client ? ` · ${conflictLatest.client}` : ""}</p>{conflictLatest.notes && <p>{conflictLatest.notes}</p>}<CommercialMetrics items={conflictLatest.items} compact/><div className="wizard-conflict-list">{conflictLatest.items.map(product => <p key={product.id}><strong>{product.reference}</strong> {(product.variations || []).map(row => `${row.color}: ${row.quantity === null ? "não informada" : number(row.quantity)}${row.notes ? ` (${row.notes})` : ""}`).join(" · ") || "Sem quantidades"}</p>)}</div><h4>Seu rascunho</h4><p>{name}{client ? ` · ${client}` : ""}</p>{notes && <p>{notes}</p>}<CommercialMetrics items={finalItems} compact/><div className="wizard-conflict-list">{finalItems.map(product => <p key={product.id}><strong>{product.reference}</strong> {(product.variations || []).map(row => `${row.color}: ${row.quantity === null ? "não informada" : number(row.quantity)}${row.notes ? ` (${row.notes})` : ""}`).join(" · ") || "Sem quantidades"}</p>)}</div><label className="wizard-check warning"><input type="checkbox" checked={conflictApproved} onChange={event => setConflictApproved(event.target.checked)}/><span>Comparei as versões e quero salvar a seleção do meu rascunho. Alterações da versão salva que não constam neste rascunho serão substituídas.</span></label><div className="button-row"><button className="button secondary" onClick={() => setConflictLatest(null)}>Continuar revisando</button><button className="button primary" disabled={!conflictApproved} onClick={() => { setBaseRevision(conflictLatest.revision ?? 0); setTargetId(conflictLatest.id); setSaveAttempt(null); setIdempotencyKey(uid()); setConflictLatest(null); setConflictApproved(false); setError(""); setMessage("Revisão atual adotada após comparação. Confira sua seleção e clique em Salvar alterações."); }}>Usar revisão conferida</button></div></div></div>}
      {lookupRow && <div className="wizard-overlay" role="dialog" aria-modal="true" aria-labelledby="lookup-title"><div className="wizard-overlay-card lookup-card"><header><div><span className="eyebrow">VINCULAR AO ACERVO</span><h3 id="lookup-title">Encontre a referência correta</h3></div><button className="icon-button" aria-label="Fechar busca" onClick={() => setLookupRow(null)}><X size={20}/></button></header><form className="wizard-search" onSubmit={lookup}><label><Search size={17}/><input autoFocus value={lookupQuery} onChange={event => setLookupQuery(event.target.value)} placeholder="Código ou descrição" aria-label="Buscar referência para corrigir linha"/></label><button className="button primary" disabled={searchBusy}>Buscar</button></form><div className="wizard-product-results">{lookupResults.map(product => <button type="button" key={product.id} onClick={() => void chooseReference(product)}><span className="wizard-product-thumb">{product.coverUrl ? <img src={product.coverUrl} alt=""/> : <ImageIcon size={20}/>}</span><span><strong>{product.reference}</strong><small>{product.name}</small></span><ArrowRight size={16}/></button>)}</div></div></div>}
      {duplicateReview && <div className="wizard-overlay" role="dialog" aria-modal="true" aria-labelledby="duplicates-title"><div className="wizard-overlay-card duplicates-card"><header><div><span className="eyebrow">RESOLUÇÃO DE DUPLICIDADES</span><h3 id="duplicates-title">Conferir antes de consolidar</h3></div><button className="icon-button" aria-label="Fechar revisão de duplicidades" onClick={() => setDuplicateReview(false)}><X size={20}/></button></header><p>As quantidades serão somadas. Observações diferentes exigem uma escolha; grupos inválidos permanecem pendentes.</p><div className="wizard-duplicate-groups">{duplicateGroups.slice(0, 100).map(([key, rows]) => { const notes = [...new Set(rows.map(row => row.notes).filter(Boolean))]; const quantities = rows.map(row => parseCatalogQuantity(row.quantityText)); const valid = quantities.every(value => !value.error && value.value !== null); const total = quantities.reduce((sum, value) => sum + (value.value || 0), 0); return <article key={key}><div><strong>{rows[0].reference} · {rows[0].color}</strong><span>Linhas {rows.flatMap(row => row.sourceLines).join(", ")}</span></div><p>{valid && Number.isSafeInteger(total) ? `${rows.map(row => row.quantityText).join(" + ")} = ${number(total)} peças` : "Corrija as quantidades antes de consolidar este grupo."}</p>{notes.length > 1 && <label>Observações diferentes<select value={duplicateNotes[key] ?? ""} onChange={event => setDuplicateNotes(old => ({ ...old, [key]: event.target.value }))}><option value="">Manter pendente para revisão</option><option value="combine">Combinar todas as observações</option>{notes.map((note, index) => <option value={`note:${index}`} key={index}>Manter: {note.slice(0, 150)}</option>)}</select></label>}</article>; })}</div>{duplicateGroups.length > 100 && <p>Exibindo os primeiros 100 grupos. Grupos adicionais sem conflito de observação também serão consolidados; conflitos permanecerão na revisão.</p>}<div className="button-row"><button className="button secondary" onClick={() => setDuplicateReview(false)}>Voltar à revisão</button><button className="button primary" onClick={consolidateDuplicates}><Layers size={16}/>Consolidar grupos resolvidos</button></div></div></div>}
    </div>
  </Modal>;
}
