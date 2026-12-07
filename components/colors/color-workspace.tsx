"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CheckCheck, ChevronDown, Copy, Download, FileDown, FileSpreadsheet, Filter, ImageIcon, Layers, LoaderCircle, Palette, Pencil, Plus, RefreshCw, Search, Shirt, Trash2, Upload, X } from "lucide-react";
import type { ColorImportPreview, ColorInput, ColorRecord, ColorTable, ColorTableInput, ColorTableItem, ColorWorkspace as Workspace } from "@/lib/color-types";
import { normalizeColorSearch, snapshotColor } from "@/lib/color-model";
import { colorCsvTemplate, colorsToCsv, parseColorCsv } from "@/lib/color-csv";
import { buildColorLibraryExport, filterColorLibrary, type ColorLibraryExportChoice } from "@/lib/color-library-export";
import { api, downloadText, errorText, safeFilename } from "@/lib/catalog-client";
import { ErrorNotice, Loading, Modal } from "@/components/catalog/ui";

type Tab = "tables" | "library" | "fabrics";
type Draft = Omit<ColorTableInput, "items"> & { items: ColorTableItem[] };
type ImportReview = { createCount: number; updateCount: number; errors: { row: number; message: string }[]; warnings: string[] };
type Reply = { workspace: Workspace; tableId?: string; preview?: ImportReview; total?: number; duplicate?: boolean };
type Confirmation = { title: string; message: string; label: string; danger?: boolean; apply: () => Promise<void> | void };
const EMPTY: Workspace = { colors: [], tables: [], fabrics: [], links: [], sources: [] };
const number = (value: number) => value.toLocaleString("pt-BR");
const date = (value: string) => new Date(value).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const keyOf = (item: { colorId: string; fabric: string }) => `${normalizeColorSearch(item.fabric)}\u0000${item.colorId}`;
const signature = (draft: Draft) => JSON.stringify(draft);

function Swatch({ hex, name, compact = false }: { hex: string | null; name: string; compact?: boolean }) {
  return <span className={`color-sample ${compact ? "is-compact" : ""} ${hex ? "" : "is-undefined"}`} style={hex ? { backgroundColor: hex } : undefined} role="img" aria-label={hex ? `Amostra digital de ${name}` : `Amostra de ${name} não definida`}>{!hex && !compact ? <span>Amostra não definida</span> : null}</span>;
}

function ColorCard({ color, selected, onSelect, onEdit }: { color: ColorRecord; selected?: boolean; onSelect?: () => void; onEdit?: () => void }) {
  return <div className={`color-library-card ${selected ? "is-selected" : ""}`}>
    <button type="button" className="color-card-main" onClick={onSelect || onEdit} aria-pressed={onSelect ? !!selected : undefined} aria-label={onSelect ? `${selected ? "Desmarcar" : "Selecionar"} ${color.name}, ${color.collection || "sem coleção"}` : `Editar ${color.name}`}>
      <Swatch hex={color.hex} name={color.name}/>
      {onSelect ? <span className="color-card-check" aria-hidden="true">{selected ? <Check size={14}/> : null}</span> : null}
      <span className="color-card-caption"><strong>{color.name}</strong><span>{color.pantone || "Pantone não informado"}</span>{color.internalCode ? <small>{color.internalCode}</small> : null}<small>{color.collection || "Sem coleção"}</small></span>
    </button>
    {color.issues.length ? <span className="color-card-review" title={color.issues.join(" · ")}>Conferir origem</span> : null}
    {onSelect && onEdit ? <button type="button" className="color-card-detail" onClick={onEdit} aria-label={`Ver dados de ${color.name}`}><Pencil size={13}/></button> : null}
  </div>;
}

function TablePreview({ table, onClose }: { table: ColorTable; onClose: () => void }) {
  const groups = useMemo(() => {
    const result: { fabric: string; items: ColorTableItem[] }[] = [];
    for (const item of table.items) {
      const fabric = item.fabric || "Seleção de cores";
      const last = result[result.length - 1];
      if (last?.fabric === fabric) last.items.push(item);
      else result.push({ fabric, items: [item] });
    }
    return result;
  }, [table.items]);
  return <Modal title="Prévia da tabela" eyebrow="Apresentação PLN" onClose={onClose} wide><div className="color-table-preview"><header><img src="/pln-logo.svg" alt="PLN Confecções"/><div><h2>{table.name}</h2>{table.client ? <p>{table.client}</p> : null}<small>{number(table.items.length)} cores · revisão {table.revision || 1}</small></div></header>{table.notes ? <p className="color-preview-notes">{table.notes}</p> : null}{groups.map((group, index) => <section key={`${index}-${group.fabric}`}><h3>{group.fabric}</h3><div className="color-preview-grid">{group.items.map((item, i) => <article key={`${item.colorId}-${i}`}><Swatch hex={item.snapshot.hex} name={item.snapshot.name}/><strong>{item.snapshot.name}</strong>{item.snapshot.internalCode ? <small>{item.snapshot.internalCode}</small> : null}{item.snapshot.pantone ? <span>{item.snapshot.pantone}</span> : null}{item.snapshot.collection ? <small>{item.snapshot.collection}</small> : null}</article>)}</div></section>)}<footer>Referências digitais. Confirme a tonalidade na amostra física.</footer></div><div className="modal-footer"><button type="button" className="button secondary" onClick={onClose}>Fechar prévia</button></div></Modal>;
}

function TableExport({ table: savedTable, library, onClose, onBusyChange }: { table: ColorTable; library?: ColorLibraryExportChoice; onClose: () => void; onBusyChange: (busy: boolean) => void }) {
  const [exportScope, setExportScope] = useState<"filtered" | "all">(library?.initialScope || "filtered");
  const selection = library?.[exportScope];
  const table = selection?.table || savedTable;
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => { onBusyChange(!!progress); }, [progress, onBusyChange]);
  useEffect(() => () => { onBusyChange(false); }, [onBusyChange]);
  useEffect(() => () => { files.forEach(file => URL.revokeObjectURL(file.url)); }, [files]);
  async function generate(format: "pdf" | "png") {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setFiles([]); setProgress("Preparando arquivos…");
    try {
      const { generateColorTableFiles } = await import("@/lib/color-export-client");
      const result = await generateColorTableFiles(table, format, { signal: controller.signal, onProgress: setProgress, headerSummary: selection?.summary, groupByCollection: !!library });
      if (active.current !== controller || controller.signal.aborted) return;
      const ready = result.map(file => ({ name: file.name, url: URL.createObjectURL(file.blob) }));
      setFiles(ready);
      if (format === "pdf") { const a = document.createElement("a"); a.href = ready[0].url; a.download = ready[0].name; document.body.appendChild(a); a.click(); a.remove(); }
    } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
    finally { if (active.current === controller) { active.current = null; setProgress(""); } }
  }
  function csv() {
    const cell = (value: unknown) => { const s = String(value ?? ""); const safe = /^[=+\-@\t\r]/u.test(s) ? "'" + s : s; return '"' + safe.replace(/"/g, '""') + '"'; };
    const rows = table.items.map((item, i) => [item.colorId, item.snapshot.revision, item.snapshot.collection, item.fabric, item.snapshot.name, item.snapshot.internalCode, item.snapshot.pantone, item.snapshot.hex || "", item.snapshot.origin, "", table.name, table.client, i + 1].map(cell).join(";"));
    downloadText(`${safeFilename(table.name)}.csv`, "\uFEFFCorID;VersaoAmostraID;Colecao;Tecido;NomeCor;CodigoInterno;Pantone;HEX;OrigemAmostra;ObservacoesInternas;Tabela;Cliente;Ordem\r\n" + rows.join("\r\n"));
  }
  return <Modal title={library ? "Baixar PDF da biblioteca" : "Baixar tabela"} eyebrow={library ? "Tabelas de cores PLN" : table.name} onClose={onClose} closeDisabled={!!progress}><div className="color-download-panel">
    {library ? <><p>Baixe a biblioteca inteira ou somente as cores da sua busca, sem precisar criar uma tabela.</p><fieldset className="color-export-scopes"><legend>Quais cores incluir?</legend>{([{ id: "filtered", label: "Resultado dos filtros" }, { id: "all", label: "Biblioteca completa" }] as const).map(option => <label key={option.id} className={`color-export-scope ${exportScope === option.id ? "is-selected" : ""}`}><input type="radio" name="color-library-export-scope" value={option.id} checked={exportScope === option.id} disabled={!!progress} onChange={() => { setExportScope(option.id); setFiles([]); setError(""); }}/><span><strong>{option.label}<small>{number(library[option.id].colorCount)} cores</small></strong><span>{library[option.id].description}</span></span></label>)}</fieldset><p className="color-export-selection" aria-live="polite">{selection?.summary}{selection?.fabricCount ? ` · ${number(selection.fabricCount)} tecido(s)` : ""}{selection?.unlinkedColorCount ? <><br/>{number(selection.unlinkedColorCount)} cor(es) sem tecido associado, agrupadas por coleção.</> : null}</p>{!table.items.length ? <div className="color-export-empty">Nenhuma cor neste resultado. Escolha a biblioteca completa ou ajuste os filtros.</div> : null}</> : <p>Escolha o formato. Os arquivos usam as cores e a ordem desta versão salva.</p>}
    <div className="color-download-options"><button className="button primary" type="button" disabled={!!progress || !table.items.length} onClick={() => void generate("pdf")}><FileDown size={17}/>{library ? "Gerar PDF" : "PDF"}</button>{!library ? <><button className="button secondary" type="button" disabled={!!progress} onClick={() => void generate("png")}><ImageIcon size={17}/>PNG por página</button><button className="button secondary" type="button" disabled={!!progress} onClick={csv}><FileSpreadsheet size={17}/>CSV</button></> : null}</div>{progress ? <div className="color-export-progress" role="status"><LoaderCircle size={18} className="spin"/><span>{progress}</span><button type="button" className="text-button" onClick={() => { active.current?.abort(); active.current = null; setProgress(""); }}>Cancelar</button></div> : null}{error ? <ErrorNotice>{error}</ErrorNotice> : null}{files.length ? <div className="color-ready-downloads" role="status"><strong>{files.length === 1 ? "Arquivo pronto" : `${files.length} imagens prontas`}</strong>{files.map(file => <a key={file.url} className="text-button" href={file.url} download={file.name}><Download size={15}/>{file.name}</a>)}</div> : null}</div></Modal>;
}

export default function ColorWorkspace({ onDirtyChange, onBusyChange }: { onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void }) {
  const [workspace, setWorkspace] = useState<Workspace>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("tables");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const search = normalizeColorSearch(useDeferredValue(query));
  const [collection, setCollection] = useState("");
  const [libraryFabric, setLibraryFabric] = useState("");
  const [pantoneFilter, setPantoneFilter] = useState<"all" | "with" | "without">("all");
  const [archived, setArchived] = useState(false);
  const [limit, setLimit] = useState(72);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [scope, setScope] = useState("");
  const [fabric, setFabric] = useState("");
  const [onlyLinked, setOnlyLinked] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [colorEditor, setColorEditor] = useState<ColorInput | null>(null);
  const [editingColor, setEditingColor] = useState<ColorRecord | null>(null);
  const [fabricEditor, setFabricEditor] = useState<string | null>(null);
  const [fabricName, setFabricName] = useState("");
  const [fabricSelection, setFabricSelection] = useState<Set<string>>(new Set());
  const [fabricRevision, setFabricRevision] = useState(0);
  const [fabricQuery, setFabricQuery] = useState("");
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [exitDraft, setExitDraft] = useState(false);
  const [preview, setPreview] = useState<ColorTable | null>(null);
  const [exportTable, setExportTable] = useState<ColorTable | null>(null);
  const [libraryExport, setLibraryExport] = useState<ColorLibraryExportChoice | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState("");
  const [importParsed, setImportParsed] = useState<ColorImportPreview | null>(null);
  const [importReview, setImportReview] = useState<ImportReview | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = !!draft && signature(draft) !== baseline;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onBusyChange?.(busy || importLoading || exportBusy); }, [busy, importLoading, exportBusy, onBusyChange]);
  useEffect(() => () => { onDirtyChange?.(false); onBusyChange?.(false); }, [onDirtyChange, onBusyChange]);
  const currentColorMap = useMemo(() => new Map(workspace.colors.map(color => [color.id, color])), [workspace.colors]);
  const collectionOptions = useMemo(() => [...new Set(workspace.colors.map(color => color.collection).filter(Boolean))].sort((a, b) => b.localeCompare(a, "pt-BR")), [workspace.colors]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const [response, session] = await Promise.all([api<Reply>("/api/colors", { method: "POST", body: JSON.stringify({ action: "bootstrap" }), signal: controller.signal }), api<{ scope: string }>("/api/session", { signal: controller.signal })]);
        if (controller.signal.aborted) return;
        setWorkspace(response.workspace); setScope(session.scope);
        try {
          const stored = sessionStorage.getItem(`pln-colors-draft-v1:${session.scope}`);
          if (stored) { const value = JSON.parse(stored); if (value?.draft && typeof value.draft.name === "string" && Array.isArray(value.draft.items) && value.draft.items.every((item: ColorTableItem) => typeof item?.colorId === "string" && typeof item?.fabric === "string" && item.snapshot && typeof item.snapshot.name === "string")) { setDraft(value.draft); setBaseline(typeof value.baseline === "string" ? value.baseline : ""); setNotice("Seu rascunho da tabela foi recuperado."); } }
        } catch { /* A stale local draft never blocks server data. */ }
      } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!scope) return;
    const key = `pln-colors-draft-v1:${scope}`;
    try { if (draft && dirty) sessionStorage.setItem(key, JSON.stringify({ draft, baseline })); else sessionStorage.removeItem(key); } catch { /* Editing and server saving remain available. */ }
  }, [draft, baseline, scope, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function mutate(payload: Record<string, unknown>, success = "") {
    if (busy) throw new Error("Aguarde a operação em andamento.");
    setBusy(true); setError("");
    try {
      const reply = await api<Reply>("/api/colors", { method: "POST", body: JSON.stringify(payload) });
      if (reply.workspace) setWorkspace(reply.workspace);
      if (success) setNotice(success);
      return reply;
    } catch (cause) { setError(errorText(cause)); throw cause; }
    finally { setBusy(false); }
  }
  function safely(action: () => Promise<unknown>) { void action().catch(() => undefined); }
  function resetFilters() { setQuery(""); setCollection(""); setLibraryFabric(""); setPantoneFilter("all"); setLimit(72); }
  function newTable(table?: ColorTable) {
    const value: Draft = table ? { name: `${table.name} — cópia`, client: table.client, notes: table.notes, items: structuredClone(table.items) } : { name: "", client: "", notes: "", items: [] };
    setDraft(value); setBaseline(""); setFabric(table?.items[0]?.fabric || ""); setSelected(new Set()); setOnlyLinked(true); resetFilters(); setArchived(false); setNotice("");
  }
  function editTable(table: ColorTable) {
    const value: Draft = { id: table.id, revision: table.revision, name: table.name, client: table.client, notes: table.notes, items: structuredClone(table.items) };
    setDraft(value); setBaseline(signature(value)); setFabric(table.items[0]?.fabric || ""); setSelected(new Set()); setOnlyLinked(true); resetFilters(); setArchived(false); setNotice("");
  }
  function closeDraft() { if (dirty) setExitDraft(true); else { setDraft(null); resetFilters(); } }
  async function saveTable(close = false) {
    if (!draft) return;
    if (!draft.name.trim()) { setError("Dê um nome à tabela antes de salvar."); return; }
    if (!draft.items.length) { setError("Adicione pelo menos uma cor à tabela."); return; }
    const response = await mutate({ action: "save-table", table: draft }, "Tabela salva. A versão das cores foi preservada.");
    const saved = response.workspace.tables.find(table => table.id === response.tableId) || response.workspace.tables.find(table => table.id === draft.id) || [...response.workspace.tables].filter(table => table.name === draft.name.trim()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (saved) { const value: Draft = { id: saved.id, revision: saved.revision, name: saved.name, client: saved.client, notes: saved.notes, items: structuredClone(saved.items) }; setDraft(close ? null : value); setBaseline(signature(value)); setExitDraft(false); }
  }
  const linkedIds = useMemo(() => new Set(workspace.links.filter(link => normalizeColorSearch(link.fabric) === normalizeColorSearch(fabric)).map(link => link.colorId)), [workspace.links, fabric]);
  const filteredColors = useMemo(() => {
    const results = filterColorLibrary(workspace, { query: search, collection, fabric: draft ? "" : libraryFabric, pantone: draft ? "all" : pantoneFilter, archived: draft ? false : archived });
    return draft && onlyLinked && fabric.trim() ? results.filter(color => linkedIds.has(color.id)) : results;
  }, [workspace.colors, workspace.links, draft, archived, collection, libraryFabric, pantoneFilter, fabric, onlyLinked, linkedIds, search]);
  function openLibraryExport() {
    const filters = { query: search, collection, fabric: libraryFabric, pantone: pantoneFilter, archived };
    setLibraryExport({ filtered: buildColorLibraryExport(workspace, "filtered", filters), all: buildColorLibraryExport(workspace, "all"), initialScope: search || collection || libraryFabric || archived || pantoneFilter !== "all" ? "filtered" : "all" });
  }
  const filteredTables = useMemo(() => workspace.tables.filter(table => table.archived === archived && (!search || normalizeColorSearch([table.name, table.client, ...table.items.flatMap(item => [item.fabric, item.snapshot.name, item.snapshot.pantone, item.snapshot.collection])].join(" ")).includes(search))), [workspace.tables, archived, search]);
  const fabricList = useMemo(() => [...new Set([...workspace.fabrics, ...workspace.links.map(link => link.fabric)])].sort((a, b) => a.localeCompare(b, "pt-BR")), [workspace.fabrics, workspace.links]);

  function toggleSelected(id: string) { setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; }); }
  function appendSelection() {
    const picked = workspace.colors.filter(color => selected.has(color.id) && !color.archived);
    setDraft(previous => {
      if (!previous) return previous;
      const keys = new Set(previous.items.map(keyOf));
      const added = picked.map(color => ({ colorId: color.id, fabric: fabric.trim(), snapshot: snapshotColor(color) })).filter(item => !keys.has(keyOf(item)));
      return { ...previous, items: [...previous.items, ...added] };
    });
    setSelected(new Set());
  }
  function addSelection() {
    if (!fabric.trim()) { setError("Escolha ou informe um tecido para adicionar as cores."); return; }
    const ids = [...selected].filter(id => currentColorMap.get(id) && !currentColorMap.get(id)?.archived);
    if (!ids.length) return;
    const newIds = ids.filter(id => !linkedIds.has(id));
    if (newIds.length) setConfirm({ title: "Associar cores ao tecido?", message: `${newIds.length} cor(es) selecionada(s) ainda não estão associadas a ${fabric.trim()}. A confirmação registra que a PLN trabalha essa combinação e adiciona as cores à tabela.`, label: "Associar e adicionar", apply: async () => { await mutate({ action: "save-links", fabric: fabric.trim(), colorIds: [...new Set([...linkedIds, ...ids])] }); appendSelection(); } });
    else appendSelection();
  }
  function openColor(color?: ColorRecord) { setEditingColor(color || null); setColorEditor(color ? { id: color.id, revision: color.revision, name: color.name, internalCode: color.internalCode, pantone: color.pantone, hex: color.hex, collection: color.collection, aliases: color.aliases, notes: color.notes, origin: color.origin } : { name: "", internalCode: "", pantone: "", hex: null, collection: "", aliases: [], notes: "", origin: "Definida pela PLN; amostra digital." }); }
  function confirmMerge(color: ColorRecord, duplicate: ColorRecord) {
    // Close the editor before opening another native modal, preserving scroll locks.
    setColorEditor(null);
    setConfirm({ title: "Consolidar a repetição?", message: `Esta ocorrência de ${color.name} será arquivada e seus vínculos serão transferidos para o registro equivalente. A origem e os documentos salvos serão preservados.`, label: "Consolidar repetição", apply: async () => { await mutate({ action: "merge-color", id: color.id, revision: color.revision, targetId: duplicate.id, targetRevision: duplicate.revision }, "Repetição consolidada com origem preservada."); } });
  }
  async function saveColor(event: FormEvent) { event.preventDefault(); if (!colorEditor) return; await mutate({ action: "save-color", color: colorEditor }, "Cor salva. As apresentações anteriores mantêm sua versão."); setColorEditor(null); }
  function chooseFabric(name: string) { const key=normalizeColorSearch(name); setFabricName(name); setFabricSelection(new Set(workspace.links.filter(link => normalizeColorSearch(link.fabric) === key).map(link => link.colorId))); setFabricRevision(workspace.linkRevisions?.[key] ?? 0); }
  function openFabric(name = "") { setFabricEditor(name); chooseFabric(name); setFabricQuery(""); }
  async function saveFabric() { if (!fabricName.trim()) { setError("Informe o nome do tecido."); return; } await mutate({ action: "save-links", fabric: fabricName.trim(), colorIds: [...fabricSelection], expectedRevision: fabricRevision }, "Associações do tecido salvas."); setFabricEditor(null); }
  async function readCsv(file: File) {
    setImportName(file.name); setImportReview(null); setImportParsed(null); setError(""); setImportLoading(true);
    try {
      if (file.size > 5_000_000) throw new Error("O arquivo de cores aceita até 5 MB.");
      const bytes = await file.arrayBuffer();
      let value: string; try { value = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { value = new TextDecoder("windows-1252").decode(bytes); }
      const parsed = parseColorCsv(value);
      setImportParsed(parsed);
      if (!parsed.errors.length && parsed.rows.length) {
        const response = await api<Reply>("/api/colors", { method: "POST", body: JSON.stringify({ action: "import", preview: true, rows: parsed.rows }) });
        setImportReview(response.preview || null);
      }
    } catch (cause) { setError(errorText(cause)); }
    finally { setImportLoading(false); }
  }
  async function importRows() {
    if (!importParsed?.rows.length || importParsed.errors.length || importReview?.errors.length) return;
    await mutate({ action: "import", preview: false, rows: importParsed.rows }, "Importação concluída. A biblioteca foi atualizada.");
    setImportOpen(false); setImportParsed(null); setImportReview(null); setTab("library"); resetFilters();
  }
  const changedSnapshots = draft?.items.filter(item => { const color = currentColorMap.get(item.colorId); return color && color.revision !== item.snapshot.revision; }) || [];
  const tableForPreview = (value: Draft): ColorTable => ({ id: value.id || "draft", name: value.name || "Nova tabela", client: value.client || "", notes: value.notes || "", items: value.items, archived: false, revision: value.revision || 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

  if (loading) return <section className="colors-workspace"><Loading label="Preparando suas tabelas de cores…"/></section>;
  return <section className="colors-workspace">
    <header className="colors-page-heading"><div><p className="eyebrow">BIBLIOTECA PLN</p><h1>{draft ? (draft.id ? "Editar tabela" : "Nova tabela de cores") : "Tabelas de cores"}</h1><p>{draft ? "Escolha o tecido, reúna as cores e organize sua apresentação." : "Suas cores, organizadas por tecido e coleção."}</p></div><div className="button-row">{draft ? <><button type="button" className="button secondary" onClick={closeDraft} disabled={busy}><ArrowLeft size={16}/>Minhas tabelas</button><button type="button" className="button primary" disabled={busy} onClick={() => safely(() => saveTable())}>{busy ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>}Salvar tabela</button></> : <><button type="button" className="button secondary" onClick={() => { setImportOpen(true); setError(""); }}><Upload size={16}/>Importar cores</button><button type="button" className="button primary" onClick={() => newTable()}><Plus size={17}/>Nova tabela</button></>}</div></header>
    {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    {notice ? <div className="color-notice" role="status"><CheckCheck size={17}/><span>{notice}</span><button type="button" className="icon-button" onClick={() => setNotice("")} aria-label="Fechar aviso"><X size={15}/></button></div> : null}
    {!draft ? <><nav className="colors-tabs" aria-label="Organização das cores">{([{ id: "tables", title: "Minhas tabelas", icon: Layers }, { id: "library", title: "Biblioteca de cores", icon: Palette }, { id: "fabrics", title: "Tecidos e cores", icon: Shirt }] as const).map(item => <button key={item.id} type="button" className={tab === item.id ? "active" : ""} aria-current={tab === item.id ? "page" : undefined} onClick={() => { setTab(item.id); resetFilters(); setArchived(false); }}><item.icon size={17}/>{item.title}</button>)}</nav>
      <div className={`colors-toolbar ${tab === "library" ? "is-library" : ""}`}>
        <label className="colors-search"><Search size={17}/><input value={query} onChange={event => { setQuery(event.target.value); setLimit(72); }} placeholder={tab === "tables" ? "Buscar tabela, cliente, tecido ou cor" : tab === "library" ? "Buscar nome, código, Pantone ou coleção" : "Buscar tecido"} aria-label="Buscar"/></label>
        {tab === "library" ? <><select aria-label="Filtrar tecido" value={libraryFabric} onChange={event => { setLibraryFabric(event.target.value); setLimit(72); }}><option value="">Todos os tecidos</option>{fabricList.map(value => <option key={value}>{value}</option>)}</select><select aria-label="Filtrar coleção" value={collection} onChange={event => { setCollection(event.target.value); setLimit(72); }}><option value="">Todas as coleções</option>{collectionOptions.map(value => <option key={value}>{value}</option>)}</select><select className="color-pantone-filter" aria-label="Filtrar presença de Pantone" value={pantoneFilter} onChange={event => { setPantoneFilter(event.target.value as "all" | "with" | "without"); setLimit(72); }}><option value="all">Pantone: todos</option><option value="with">Com Pantone</option><option value="without">Sem Pantone</option></select></> : null}
        <div className="colors-toolbar-actions">
          {tab !== "fabrics" ? <label className="color-switch"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)}/><Archive size={14}/>Arquivados</label> : null}
          {(query || collection || libraryFabric || archived || pantoneFilter !== "all") ? <button type="button" className="text-button color-clear-filters" onClick={() => { resetFilters(); setArchived(false); }}><X size={14}/>Limpar filtros</button> : null}
          {tab === "library" ? <div className="button-row"><button type="button" className="button secondary" onClick={openLibraryExport}><FileDown size={16}/>Baixar PDF</button><button type="button" className="button secondary" onClick={() => downloadText("biblioteca-cores-pln.csv", colorsToCsv(filteredColors))}><Download size={15}/>CSV</button><button type="button" className="button secondary" onClick={() => openColor()}><Plus size={16}/>Nova cor</button></div> : tab === "fabrics" ? <button type="button" className="button secondary" onClick={() => openFabric()}><Plus size={16}/>Associar tecido</button> : null}
        </div>
      </div></> : null}

    {!draft && tab === "tables" ? filteredTables.length ? <div className="color-tables-grid">{filteredTables.map(table => <article className="color-table-card" key={table.id}><button type="button" className="color-table-cover" onClick={() => setPreview(table)} aria-label={`Visualizar ${table.name}`}>{table.items.slice(0, 6).map((item, i) => <Swatch key={`${item.colorId}-${i}`} hex={item.snapshot.hex} name={item.snapshot.name}/>)}{!table.items.length ? <Palette size={30}/> : null}</button><div className="color-table-card-body"><span>{number(table.items.length)} cores · {[...new Set(table.items.map(item => item.fabric))].filter(Boolean).length} tecido(s)</span><h2>{table.name}</h2>{table.client ? <p>{table.client}</p> : null}<small>{date(table.updatedAt)} · revisão {table.revision}</small><div className="color-table-actions"><button type="button" className="text-button" onClick={() => editTable(table)}><Pencil size={14}/>Editar</button><button type="button" className="text-button" onClick={() => setExportTable(table)} disabled={!table.items.length}><Download size={14}/>Baixar</button><details><summary aria-label={`Mais ações de ${table.name}`}><ChevronDown size={17}/></summary><div><button type="button" onClick={() => newTable(table)}><Copy size={14}/>Duplicar</button><button type="button" disabled={busy} onClick={() => safely(() => mutate({ action: "archive-table", id: table.id, revision: table.revision, archived: !table.archived }, table.archived ? "Tabela restaurada." : "Tabela arquivada."))}><Archive size={14}/>{table.archived ? "Restaurar" : "Arquivar"}</button><button type="button" className="is-danger" onClick={() => setConfirm({ title: "Excluir tabela?", message: `A tabela “${table.name}” será excluída. As cores da biblioteca e os catálogos já salvos serão preservados.`, label: "Excluir tabela", danger: true, apply: async () => { await mutate({ action: "delete-table", id: table.id, revision: table.revision }, "Tabela excluída."); } })}><Trash2 size={14}/>Excluir</button></div></details></div></div></article>)}</div> : <div className="colors-empty"><Layers size={32} strokeWidth={1.3}/><h2>{query || archived ? "Nenhuma tabela encontrada" : "Uma seleção para cada apresentação"}</h2><p>{query || archived ? "Experimente outra busca ou altere o filtro." : "Escolha um tecido, reúna suas cores e prepare uma tabela com a identidade PLN."}</p>{!query && !archived ? <button type="button" className="button primary" onClick={() => newTable()}><Plus size={16}/>Montar primeira tabela</button> : null}</div> : null}

    {!draft && tab === "library" ? <><div className="color-source-strip">{workspace.sources.map(source => <button key={source.key} type="button" className={collection === source.collection ? "active" : ""} onClick={() => { setCollection(collection === source.collection ? "" : source.collection); setLimit(72); }}><span>{source.collection}</span><small>{source.count} amostras de origem</small></button>)}</div><div className="color-results-heading"><span>{number(filteredColors.length)} registro(s)</span><span>Amostras digitais · códigos preservados por coleção</span></div>{filteredColors.length ? <div className="color-library-grid">{filteredColors.slice(0, limit).map(color => <ColorCard key={color.id} color={color} onEdit={() => openColor(color)}/>)}</div> : <div className="colors-empty"><Palette size={30}/><h2>Nenhuma cor encontrada</h2>{libraryFabric ? <><p>O filtro considera somente os vínculos cadastrados para {libraryFabric}. Confira as associações ou altere a coleção.</p><button type="button" className="button secondary" onClick={() => openFabric(libraryFabric)}>Associar cores a este tecido</button></> : <p>Limpe os filtros ou cadastre uma nova cor.</p>}</div>}{filteredColors.length > limit ? <button type="button" className="button secondary color-load-more" onClick={() => setLimit(value => value + 72)}>Mostrar mais cores</button> : null}</> : null}

    {!draft && tab === "fabrics" ? <><div className="color-context-note"><Shirt size={18}/><p>Associe as cores trabalhadas em cada tecido. Essa combinação não representa estoque ou pronta entrega.</p></div><div className="color-fabric-list">{fabricList.filter(value => !search || normalizeColorSearch(value).includes(search)).map(name => { const ids = workspace.links.filter(link => link.fabric === name).map(link => link.colorId); const colors = ids.map(id => currentColorMap.get(id)).filter((item): item is ColorRecord => !!item); return <article key={name}><div><h2>{name}</h2><p>{colors.length ? `${number(colors.length)} cores associadas` : "Vínculo com cores não configurado"}</p></div><div className="color-fabric-swatches">{colors.slice(0, 8).map(color => <Swatch key={color.id} hex={color.hex} name={color.name} compact/>)}{colors.length > 8 ? <small>+{colors.length - 8}</small> : null}</div><button type="button" className="button secondary" onClick={() => openFabric(name)}><Pencil size={15}/>Associar cores</button></article>; })}{!fabricList.length ? <div className="colors-empty"><Shirt size={30}/><h2>Comece por um tecido</h2><p>As cartelas recebidas não informam tecidos. Você pode configurar as combinações aqui.</p><button type="button" className="button primary" onClick={() => openFabric()}>Associar tecido</button></div> : null}</div></> : null}

    {draft ? <><div className="color-table-identity"><label>Nome da tabela<input value={draft.name} maxLength={180} placeholder="Ex.: Seleção Alto Verão — Cliente" onChange={event => setDraft({ ...draft, name: event.target.value })}/></label><label>Cliente <span>opcional</span><input value={draft.client || ""} maxLength={180} placeholder="Digite o nome" onChange={event => setDraft({ ...draft, client: event.target.value })}/></label></div><div className="color-builder"><section className="color-builder-library"><header><h2>Escolha suas cores</h2><span>{number(filteredColors.length)} resultado(s)</span></header><div className="color-builder-filters"><label>Tecido<input list="pln-color-fabrics" value={fabric} onChange={event => setFabric(event.target.value)} placeholder="Selecione ou digite um tecido"/><datalist id="pln-color-fabrics">{fabricList.map(value => <option key={value} value={value}/>)}</datalist></label><label>Coleção<select value={collection} onChange={event => setCollection(event.target.value)}><option value="">Todas as coleções</option>{collectionOptions.map(value => <option key={value}>{value}</option>)}</select></label></div><label className="colors-search"><Search size={16}/><input value={query} onChange={event => { setQuery(event.target.value); setLimit(72); }} placeholder="Buscar nome ou Pantone" aria-label="Buscar cores para a tabela"/></label><div className="color-builder-tools"><label><input type="checkbox" checked={onlyLinked} onChange={event => setOnlyLinked(event.target.checked)}/>Somente cores deste tecido</label><button type="button" className="text-button" onClick={() => setSelected(previous => new Set([...previous, ...filteredColors.map(color => color.id)]))} disabled={!filteredColors.length}>Selecionar filtradas</button></div>{fabric.trim() && onlyLinked && !linkedIds.size ? <div className="color-context-note"><Filter size={16}/><p>Este tecido ainda não tem cores associadas. <button type="button" className="text-button" onClick={() => setOnlyLinked(false)}>Escolher na biblioteca</button></p></div> : null}{!fabric.trim() ? <p className="color-muted">Escolha o tecido antes de adicionar as cores.</p> : null}<div className="color-library-grid is-picker">{filteredColors.slice(0, limit).map(color => <ColorCard key={color.id} color={color} selected={selected.has(color.id)} onSelect={() => toggleSelected(color.id)} onEdit={() => openColor(color)}/>)}</div>{filteredColors.length > limit ? <button type="button" className="text-button color-load-more" onClick={() => setLimit(value => value + 72)}>Mostrar mais cores</button> : null}<footer className="color-builder-add"><span>{number(selected.size)} selecionada(s)</span><button type="button" className="button primary" disabled={!selected.size || busy} onClick={addSelection}>Adicionar à tabela<ArrowRight size={16}/></button></footer></section><aside className="color-selection"><header><div><h2>Sua tabela</h2><span>{number(draft.items.length)} cores · {dirty ? "rascunho" : "salva"}</span></div><button type="button" className="icon-button" aria-label="Limpar seleção da tabela" disabled={!draft.items.length} onClick={() => setConfirm({ title: "Limpar esta seleção?", message: "As cores serão retiradas deste rascunho. A biblioteca será preservada.", label: "Limpar seleção", apply: () => setDraft({ ...draft, items: [] }) })}><Trash2 size={17}/></button></header>{changedSnapshots.length ? <div className="color-update-note"><p>{number(changedSnapshots.length)} cor(es) possuem uma versão mais recente na biblioteca.</p><button type="button" className="text-button" onClick={() => setConfirm({ title: "Atualizar cores da tabela?", message: changedSnapshots.slice(0, 6).map(item => { const fresh = currentColorMap.get(item.colorId)!; return `${item.snapshot.name}: ${item.snapshot.pantone || "sem Pantone"} / ${item.snapshot.hex || "sem amostra"} → ${fresh.pantone || "sem Pantone"} / ${fresh.hex || "sem amostra"}`; }).join("; ") + (changedSnapshots.length > 6 ? ` e outras ${changedSnapshots.length - 6}.` : ".") + " A nova apresentação será aplicada ao salvar esta tabela.", label: "Atualizar no rascunho", apply: () => setDraft({ ...draft, refreshColors: false, items: draft.items.map(item => { const current = currentColorMap.get(item.colorId); return current ? { ...item, snapshot: snapshotColor(current) } : item; }) }) })}><RefreshCw size={14}/>Conferir atualizações</button></div> : null}<div className="color-selection-list">{draft.items.length ? draft.items.map((item, index) => <div className="color-selected-row" key={`${keyOf(item)}-${index}`}><Swatch hex={item.snapshot.hex} name={item.snapshot.name} compact/><div><strong>{item.snapshot.name}</strong><span>{item.fabric}</span><small>{[item.snapshot.pantone, item.snapshot.collection].filter(Boolean).join(" · ")}</small></div><div className="color-order-controls"><button type="button" aria-label={`Mover ${item.snapshot.name} para cima`} disabled={index === 0} onClick={() => setDraft(previous => { if (!previous || index === 0) return previous; const items = [...previous.items]; [items[index - 1], items[index]] = [items[index], items[index - 1]]; return { ...previous, items }; })}><ArrowUp size={13}/></button><button type="button" aria-label={`Mover ${item.snapshot.name} para baixo`} disabled={index === draft.items.length - 1} onClick={() => setDraft(previous => { if (!previous || index === previous.items.length - 1) return previous; const items = [...previous.items]; [items[index + 1], items[index]] = [items[index], items[index + 1]]; return { ...previous, items }; })}><ArrowDown size={13}/></button><button type="button" aria-label={`Retirar ${item.snapshot.name} de ${item.fabric}`} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })}><X size={14}/></button></div></div>) : <div className="color-selection-empty"><Palette size={28} strokeWidth={1.2}/><p>As cores que você adicionar aparecerão aqui.</p></div>}</div><details className="color-table-notes"><summary>Observação da tabela <span>opcional</span></summary><textarea value={draft.notes || ""} maxLength={2000} onChange={event => setDraft({ ...draft, notes: event.target.value })} placeholder="Uma orientação curta para esta apresentação"/></details><footer><button type="button" className="button secondary" disabled={!draft.items.length} onClick={() => setPreview(tableForPreview(draft))}>Ver prévia</button><button type="button" className="button secondary" disabled={!draft.id || dirty || !draft.items.length} onClick={() => setExportTable(tableForPreview(draft))}><Download size={16}/>Baixar</button>{dirty ? <small>Salve a tabela para baixar esta versão.</small> : null}</footer></aside></div></> : null}

    {colorEditor ? <Modal title={colorEditor.id ? "Editar cor" : "Nova cor"} eyebrow="Biblioteca de cores" onClose={() => setColorEditor(null)} closeDisabled={busy}><form className="color-editor" onSubmit={event => safely(() => saveColor(event))}><div className="color-editor-top"><Swatch hex={/^#[\da-f]{6}$/i.test(colorEditor.hex || "") ? colorEditor.hex || null : null} name={colorEditor.name || "nova cor"}/><div><label>Nome da cor<input required value={colorEditor.name} maxLength={180} onChange={event => setColorEditor({ ...colorEditor, name: event.target.value })}/></label><label>Código interno <span>opcional</span><input value={colorEditor.internalCode || ""} maxLength={80} onChange={event => setColorEditor({ ...colorEditor, internalCode: event.target.value })}/></label></div></div><div className="color-form-grid"><label>Pantone completo<input value={colorEditor.pantone || ""} placeholder="Ex.: 19-3927 TPG" maxLength={40} onChange={event => setColorEditor({ ...colorEditor, pantone: event.target.value })}/><small>Preserve o sufixo TPG, TCX ou TPX.</small></label><label>Coleção<input list="pln-color-collections" value={colorEditor.collection || ""} maxLength={160} onChange={event => setColorEditor({ ...colorEditor, collection: event.target.value })}/><datalist id="pln-color-collections">{collectionOptions.map(value => <option key={value} value={value}/>)}</datalist></label><label>Amostra digital HEX<div className="color-hex-input"><input value={colorEditor.hex || ""} maxLength={7} placeholder="#RRGGBB ou deixe vazio" onChange={event => setColorEditor({ ...colorEditor, hex: event.target.value || null, origin: "Definida pela PLN; amostra digital." })}/><input type="color" aria-label="Escolher amostra digital" value={/^#[\da-f]{6}$/i.test(colorEditor.hex || "") ? colorEditor.hex! : "#FFFFFF"} onChange={event => setColorEditor({ ...colorEditor, hex: event.target.value.toUpperCase(), origin: "Definida pela PLN; amostra digital." })}/></div><small>Amostra de tela; confirme no padrão físico.</small></label><label>Outros nomes <span>separados por vírgula</span><input value={(colorEditor.aliases || []).join(", ")} maxLength={600} onChange={event => setColorEditor({ ...colorEditor, aliases: event.target.value.split(",").map(value => value.trim()) })}/></label></div><label>Observações internas<textarea value={colorEditor.notes || ""} maxLength={2000} onChange={event => setColorEditor({ ...colorEditor, notes: event.target.value })}/></label>{editingColor?.source ? <div className="color-source-detail"><strong>Origem preservada</strong><p>{editingColor.source.file} · página {editingColor.source.page} · posição {editingColor.source.position}</p><p>{editingColor.source.originalName} · {editingColor.source.originalPantone || "Pantone não informado"}</p>{editingColor.issues.map(issue => <p className="color-issue" key={issue}>{issue}</p>)}</div> : null}{error ? <ErrorNotice>{error}</ErrorNotice> : null}<footer className="color-editor-footer"><div>{editingColor ? <button className="text-button" type="button" disabled={busy} onClick={() => safely(async () => { await mutate({ action: "archive-color", id: editingColor.id, revision: editingColor.revision, archived: !editingColor.archived }, editingColor.archived ? "Cor restaurada." : "Cor arquivada. Documentos salvos foram preservados."); setColorEditor(null); })}><Archive size={15}/>{editingColor.archived ? "Restaurar" : "Arquivar"}</button> : null}{editingColor && !editingColor.archived ? (() => { const duplicate = workspace.colors.find(color => color.id !== editingColor.id && !color.archived && color.name === editingColor.name && color.pantone === editingColor.pantone && color.hex === editingColor.hex && color.collection === editingColor.collection); return duplicate ? <button type="button" className="text-button" onClick={() => confirmMerge(editingColor, duplicate)}><Layers size={14}/>Consolidar repetição</button> : null; })() : null}</div><div className="button-row"><button type="button" className="button secondary" disabled={busy} onClick={() => setColorEditor(null)}>Cancelar</button><button type="submit" className="button primary" disabled={busy}>{busy ? "Salvando…" : "Salvar cor"}</button></div></footer></form></Modal> : null}

    {fabricEditor !== null ? <Modal title="Cores do tecido" eyebrow="Combinações PLN" onClose={() => setFabricEditor(null)} wide closeDisabled={busy}><div className="color-fabric-editor"><label>Tecido<input value={fabricName} list="color-fabric-options" maxLength={180} readOnly={!!fabricEditor} onChange={event => chooseFabric(event.target.value)} placeholder="Selecione ou digite o tecido"/><datalist id="color-fabric-options">{fabricList.map(name => <option key={name} value={name}/>)}</datalist></label><label className="colors-search"><Search size={16}/><input value={fabricQuery} onChange={event => setFabricQuery(event.target.value)} placeholder="Filtrar cor, Pantone ou coleção" aria-label="Buscar cores para o tecido"/></label><p className="color-muted">{fabricSelection.size} cor(es) associada(s). Marque as combinações que a PLN trabalha.</p><div className="color-library-grid is-fabric-picker">{workspace.colors.filter(color => !color.archived && (!fabricQuery || normalizeColorSearch([color.name, color.pantone, color.collection].join(" ")).includes(normalizeColorSearch(fabricQuery)))).map(color => <ColorCard key={color.id} color={color} selected={fabricSelection.has(color.id)} onSelect={() => setFabricSelection(previous => { const next = new Set(previous); if (next.has(color.id)) next.delete(color.id); else next.add(color.id); return next; })}/>)}</div>{error ? <ErrorNotice>{error}</ErrorNotice> : null}</div><div className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={() => setFabricEditor(null)}>Cancelar</button><button type="button" className="button primary" disabled={busy || !fabricName.trim()} onClick={() => safely(saveFabric)}>{busy ? "Salvando…" : "Salvar associações"}</button></div></Modal> : null}

    {importOpen ? <Modal title="Importar cores" eyebrow="Atualização da biblioteca" onClose={() => setImportOpen(false)} wide closeDisabled={busy || importLoading}><div className="color-import-panel"><div className="color-import-intro"><p>Use o modelo para incluir cores ou atualizar registros com seus IDs. Até 1.000 linhas por lote. Coleções e tecidos podem ser informados na planilha.</p><button type="button" className="button secondary" onClick={() => downloadText("modelo-cores-pln.csv", colorCsvTemplate())}><Download size={16}/>Baixar modelo CSV</button></div><input type="file" ref={fileInput} accept=".csv,text/csv" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void readCsv(file); event.target.value = ""; }}/><button type="button" className="color-file-select" disabled={importLoading || busy} onClick={() => fileInput.current?.click()}>{importLoading ? <LoaderCircle size={25} className="spin"/> : <Upload size={25}/>}<strong>{importLoading ? "Conferindo arquivo…" : importName || "Escolher arquivo CSV"}</strong><span>UTF-8 ou Windows-1252 · até 5 MB</span></button>{error ? <ErrorNotice>{error}</ErrorNotice> : null}{importParsed ? <><div className="color-import-summary"><span><strong>{importParsed.rows.length}</strong> linhas lidas</span><span><strong>{importReview?.createCount ?? "—"}</strong> novas cores</span><span><strong>{importReview?.updateCount ?? "—"}</strong> atualizações</span></div>{[...importParsed.errors, ...(importReview?.errors || [])].length ? <div className="color-import-errors" role="alert"><strong>Corrija as linhas indicadas antes de importar.</strong>{[...importParsed.errors, ...(importReview?.errors || [])].map((item, i) => <p key={`${item.row}-${i}`}>Linha {item.row}: {item.message}</p>)}</div> : null}{[...importParsed.warnings, ...(importReview?.warnings || [])].map((warning, index) => <p className="color-import-warning" key={`${index}-${warning}`}>{warning}</p>)}<div className="color-import-table"><table><thead><tr><th>Linha</th><th>Cor</th><th>Pantone</th><th>Coleção</th><th>Tecido</th></tr></thead><tbody>{importParsed.rows.slice(0, 12).map(row => <tr key={row.row}><td>{row.row}</td><td><Swatch hex={row.hex} name={row.name} compact/>{row.name}</td><td>{row.pantone || "Não informado"}</td><td>{row.collection || "—"}</td><td>{row.fabric || "Associar depois"}</td></tr>)}</tbody></table></div>{importParsed.rows.length > 12 ? <p className="color-muted">Prévia das primeiras 12 linhas. Todas as {importParsed.rows.length} serão consideradas.</p> : null}</> : null}</div><div className="modal-footer"><button type="button" className="button secondary" disabled={busy || importLoading} onClick={() => setImportOpen(false)}>Cancelar</button><button type="button" className="button primary" disabled={busy || importLoading || !importParsed?.rows.length || !!importParsed.errors.length || !importReview || !!importReview.errors.length} onClick={() => safely(importRows)}>{busy ? "Importando…" : "Confirmar importação"}</button></div></Modal> : null}
    {confirm ? <Modal title={confirm.title} eyebrow="Confirme sua escolha" role="alertdialog" onClose={() => setConfirm(null)} closeDisabled={busy}><div className="color-confirm-copy"><p>{confirm.message}</p>{error ? <ErrorNotice>{error}</ErrorNotice> : null}</div><div className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancelar</button><button type="button" className={`button ${confirm.danger ? "color-danger-button" : "primary"}`} disabled={busy} onClick={() => safely(async () => { await confirm.apply(); setConfirm(null); })}>{busy ? "Aguarde…" : confirm.label}</button></div></Modal> : null}
    {exitDraft ? <Modal title="Salvar alterações?" eyebrow="Rascunho da tabela" onClose={() => setExitDraft(false)} closeDisabled={busy}><div className="color-confirm-copy"><p>Há alterações nesta tabela. Você pode salvar, continuar editando ou descartar o rascunho.</p></div><div className="modal-footer"><button type="button" className="text-button" disabled={busy} onClick={() => { setExitDraft(false); setDraft(null); resetFilters(); }}>Descartar</button><button type="button" className="button secondary" disabled={busy} onClick={() => setExitDraft(false)}>Continuar editando</button><button type="button" className="button primary" disabled={busy} onClick={() => safely(() => saveTable(true))}>Salvar e sair</button></div></Modal> : null}
    {preview ? <TablePreview table={preview} onClose={() => setPreview(null)}/> : null}
    {exportTable ? <TableExport table={exportTable} onClose={() => setExportTable(null)} onBusyChange={setExportBusy}/> : null}
    {libraryExport ? <TableExport table={libraryExport.filtered.table} library={libraryExport} onClose={() => setLibraryExport(null)} onBusyChange={setExportBusy}/> : null}
  </section>;
}
