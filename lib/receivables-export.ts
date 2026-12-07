import type { ReceivablesContext, ReceivablesFilters, ReceivablesMatrix, ReceivablesSummary, ReceivablesTitlePage } from "./receivables-types";
import type { ReceivablesReport } from "./receivables-export-document";

export interface ReceivablesExportOptions {
  format: "pdf" | "xlsx"; view: "matrix" | "titles";
  filters: ReceivablesFilters; context: ReceivablesContext; monthLabel: string;
  filterLabels?: string[]; onProgress?: (message: string) => void; signal?: AbortSignal;
}
const MAX_ROWS = 100_000;

async function section<T>(name: string, filters: ReceivablesFilters, signal: AbortSignal): Promise<T> {
  const params = new URLSearchParams({ section: name });
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== "") params.set(key, String(value));
  const response = await fetch(`/api/receivables?${params}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  if (response.status === 401 || response.status === 403 || /text\/html/i.test(response.headers.get("content-type") || "")) throw new Error("Entre novamente para exportar os dados financeiros.");
  const data = await response.json();
  const detail = (data as { error?: unknown } | null)?.error;
  if (!response.ok) throw new Error(typeof detail === "string" ? detail : "Não foi possível carregar o relatório. Tente novamente.");
  return data as T;
}

/** Fetch every page of one pinned pair. A refresh cannot mix versions inside a report. */
export async function collectReceivablesReport(options: ReceivablesExportOptions, signal: AbortSignal): Promise<ReceivablesReport> {
  const context = structuredClone(options.context);
  if (!context.baseId || !context.base) throw new Error("Importe a base de recebíveis antes de exportar.");
  const filters = { ...options.filters, baseId: context.baseId, selectionId: context.selectionId || "none", asOfDate: options.filters.asOfDate || context.today };
  const report: ReceivablesReport = { view: options.view, context, filters, monthLabel: options.monthLabel, filterLabels: [...options.filterLabels || []], totalCents: 0, titleCount: 0 };
  options.onProgress?.("Carregando os dados do relatório…");
  if (options.view === "matrix") {
    const first = await section<ReceivablesMatrix>("matrix", { ...filters, page: 1, pageSize: 500 }, signal);
    if (first.groupCount > MAX_ROWS) throw new Error("Refine os filtros para exportar até 100.000 grupos por relatório.");
    report.matrix = { ...first, rows: [...first.rows] }; report.totalCents = first.totalCents; report.titleCount = first.titleCount;
    const pages = Math.ceil(first.groupCount / first.pageSize);
    for (let page = 2; page <= pages; page++) {
      signal.throwIfAborted();
      const next = await section<ReceivablesMatrix>("matrix", { ...filters, page, pageSize: first.pageSize }, signal);
      if (next.totalCents !== first.totalCents || next.groupCount !== first.groupCount) throw new Error("A consulta mudou durante a exportação. Atualize o painel.");
      report.matrix.rows.push(...next.rows); options.onProgress?.(`Carregando grupos: ${report.matrix.rows.length} de ${first.groupCount}…`);
    }
    report.summary = await section<ReceivablesSummary>("summary", filters, signal);
  } else {
    const first = await section<ReceivablesTitlePage>("titles", { ...filters, page: 1, pageSize: 500 }, signal);
    if (first.total > MAX_ROWS) throw new Error("Refine os filtros para exportar até 100.000 títulos por relatório.");
    report.titles = [...first.rows]; report.totalCents = first.balanceCents; report.titleCount = first.total;
    const pages = Math.ceil(first.total / first.pageSize);
    for (let page = 2; page <= pages; page++) {
      signal.throwIfAborted();
      const next = await section<ReceivablesTitlePage>("titles", { ...filters, page, pageSize: first.pageSize }, signal);
      if (next.total !== first.total || next.balanceCents !== first.balanceCents) throw new Error("A consulta mudou durante a exportação. Atualize a lista.");
      report.titles.push(...next.rows); options.onProgress?.(`Carregando títulos: ${report.titles.length} de ${first.total}…`);
    }
  }
  return report;
}

async function pdfAssets(signal: AbortSignal) {
  const asset = async (path: string) => {
    const response = await fetch(path, { credentials: "same-origin", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    if (!response.ok || /text\/html/.test(response.headers.get("content-type") || "")) throw new Error("Não foi possível carregar os recursos do PDF. Atualize a página e tente novamente.");
    return response.blob();
  };
  const [regular, bold, source] = await Promise.all([asset("/fonts/Inter-Regular.ttf"), asset("/fonts/Inter-SemiBold.ttf"), asset("/pln-logo.svg")]);
  signal.throwIfAborted();
  const url = URL.createObjectURL(source), image = new Image(), canvas = document.createElement("canvas");
  try {
    await new Promise<void>((resolve, reject) => {
      const clean = () => { clearTimeout(timer); signal.removeEventListener("abort", cancel); image.onload = null; image.onerror = null; };
      const cancel = () => { clean(); reject(signal.reason); };
      const timer = setTimeout(() => { clean(); reject(new Error("O logotipo demorou demais para carregar.")); }, 15_000);
      image.onload = () => { clean(); resolve(); }; image.onerror = () => { clean(); reject(new Error("Não foi possível preparar o logotipo.")); };
      signal.addEventListener("abort", cancel, { once: true }); image.src = url;
      if (signal.aborted) cancel();
    });
    canvas.width = 600; canvas.height = Math.round(600 * image.naturalHeight / image.naturalWidth);
    const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Não foi possível preparar o PDF neste navegador.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Não foi possível preparar o logotipo a tempo.")), 15_000);
      canvas.toBlob(value => { clearTimeout(timer); if (value) resolve(value); else reject(new Error("Não foi possível preparar o logotipo.")); }, "image/png");
    });
    signal.throwIfAborted();
    return { regular: new Uint8Array(await regular.arrayBuffer()), bold: new Uint8Array(await bold.arrayBuffer()), logo: new Uint8Array(await blob.arrayBuffer()) };
  } finally { URL.revokeObjectURL(url); image.src = ""; canvas.width = canvas.height = 0; }
}

export async function exportReceivables(options: ReceivablesExportOptions): Promise<void> {
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(600_000)]) : AbortSignal.timeout(600_000);
  const report = await collectReceivablesReport(options, signal);
  const renderer = await import("./receivables-export-document");
  signal.throwIfAborted();
  const bytes = options.format === "xlsx" ? await renderer.createReceivablesWorkbook(report, { signal, onProgress: options.onProgress }) : await renderer.createReceivablesPdf(report, { ...await pdfAssets(signal), signal, onProgress: options.onProgress });
  signal.throwIfAborted();
  const mime = options.format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const blob = new Blob([new Uint8Array(bytes)], { type: mime }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = `PLN-contas-a-receber-${options.view === "matrix" ? options.filters.month || options.context.today : "titulos"}.${options.format}`;
  document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
