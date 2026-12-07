import { calculateLineTotal, calculateSalesTotals, formatMoneyInput } from "./sales-money";
import { salesStatusLabel, type SalesDocument, type SalesLine, type SalesLinesPage } from "./sales-types";

export type SalesExportProgress = { done: number; total: number; label: string };
export type SalesExportFormat = "pdf" | "csv";
export type SalesExportOptions = {
  signal?: AbortSignal;
  onProgress?: (value: SalesExportProgress) => void;
};
type FetchOptions = SalesExportOptions & { fetcher?: typeof fetch; requestTimeoutMs?: number };
const MAX_LINES = 10_200;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Exportação cancelada.", "AbortError");
}
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const cancel = () => reject(abortReason(signal));
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}
async function request<T>(path: string, options: FetchOptions, binary = false): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal ? abortReason(options.signal) : undefined);
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException("O carregamento demorou demais. Tente novamente.", "TimeoutError")), options.requestTimeoutMs || 20_000);
  try {
    let response: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      controller.signal.throwIfAborted();
      try {
        response = await abortable((options.fetcher || fetch)(path, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal }), controller.signal);
      } catch (error) {
        if (controller.signal.aborted) throw abortReason(controller.signal);
        if (attempt === 1) throw new Error("Não foi possível conectar ao documento. Confira sua conexão e tente novamente.");
        await abortable(new Promise(resolve => setTimeout(resolve, 250)), controller.signal);
        continue;
      }
      if (![408, 429, 500, 502, 503, 504].includes(response.status) || attempt === 1) break;
      await response.body?.cancel();
      await abortable(new Promise(resolve => setTimeout(resolve, 250)), controller.signal);
    }
    if (!response) throw new Error("Não foi possível carregar o documento.");
    if (response.status === 401 || response.status === 403 || /text\/html/i.test(response.headers.get("content-type") || "")) throw new Error("Sua sessão expirou. Entre novamente para exportar o documento.");
    if (Number(response.headers.get("content-length") || 0) > MAX_RESPONSE_BYTES) throw new Error("O arquivo recebido excede o limite de exportação.");
    if (binary && response.ok) {
      const bytes = new Uint8Array(await abortable(response.arrayBuffer(), controller.signal));
      if (!bytes.length || bytes.length > MAX_RESPONSE_BYTES) throw new Error("O arquivo recebido está vazio ou excede o limite de exportação.");
      return bytes as T;
    }
    const body = await abortable(response.text(), controller.signal);
    if (body.length > MAX_RESPONSE_BYTES) throw new Error("O documento recebido excede o limite de exportação.");
    let payload: unknown;
    try { payload = JSON.parse(body); } catch { throw new Error("Não foi possível interpretar a resposta. Atualize sua sessão e tente novamente."); }
    if (!response.ok) {
      const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : "Não foi possível carregar o documento. Tente novamente.";
      throw new Error(message);
    }
    return payload as T;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

async function assertRevision(document: SalesDocument, options: FetchOptions) {
  const current = await request<SalesDocument>(`/api/sales/documents/${encodeURIComponent(document.id)}`, options);
  if (current.id !== document.id || current.revision !== document.revision) throw new Error("O documento foi atualizado durante a exportação. Reabra a proposta ou o pedido e tente novamente.");
}

/** Reads every page at one revision; partial or mixed snapshots are never exported. */
export async function loadSalesExportSnapshot(document: SalesDocument, options: FetchOptions = {}): Promise<SalesLine[]> {
  const lines: SalesLine[] = [];
  const ids = new Set<string>();
  const expected = document.totals.lineCount;
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > MAX_LINES) throw new Error("O documento precisa conter entre 1 e 10.200 linhas comerciais.");
  let page = 1;
  while (lines.length < expected) {
    options.signal?.throwIfAborted();
    const result = await request<SalesLinesPage>(`/api/sales/documents/${encodeURIComponent(document.id)}/lines?page=${page}&pageSize=100&revision=${document.revision}`, options);
    if (result.revision !== document.revision || result.total !== expected) throw new Error("A revisão do documento mudou. Reabra a proposta ou o pedido e exporte novamente.");
    if (!Array.isArray(result.items) || !result.items.length || result.items.length > 100 || result.page !== page) throw new Error("O carregamento retornou uma página incompleta. Tente exportar novamente.");
    for (const line of result.items) {
      if (!line.id || ids.has(line.id) || (lines.length && line.position < lines[lines.length - 1].position)) throw new Error("A sequência de itens mudou. Atualize o documento e exporte novamente.");
      ids.add(line.id);
      lines.push(line);
    }
    if (lines.length > expected) throw new Error("A quantidade de itens mudou. Atualize o documento e exporte novamente.");
    options.onProgress?.({ done: lines.length, total: expected, label: "Carregando os itens salvos…" });
    page++;
  }
  const totals = calculateSalesTotals(lines, document.discountBps, document.shippingCents);
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) if (totals[key] !== document.totals[key]) throw new Error("Os valores salvos mudaram. Reabra o documento antes de exportar.");
  await assertRevision(document, options);
  return lines;
}

function csvCell(value: string | number | null, protect = true): string {
  let text = value === null ? "" : String(value);
  if (protect && /^[\s\u0000-\u001f\u007f]*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Excel-friendly UTF-8 / semicolon CSV. Blank quantities/prices retain their meaning. */
export function buildSalesCsv(document: SalesDocument, lines: readonly SalesLine[]): string {
  const totals = calculateSalesTotals(lines, document.discountBps, document.shippingCents);
  const headers = ["Tipo", "Documento", "Revisão", "Status", "Título", "Cliente", "CPF/CNPJ", "Contato", "Email", "Telefone", "Referência", "Descrição", "Tecido", "Tamanhos", "Cor", "Quantidade", "Preço unitário", "Total da linha", "Moeda", "Observações do item", "Subtotal parcial informado", "Subtotal dos itens", "Desconto (%)", "Desconto (R$)", "Frete (R$)", "Total do documento (não somar)", "Linhas sem quantidade", "Linhas sem preço", "Linhas sem cor", "Validade", "Entrega prevista", "Condições de pagamento", "Observações comerciais", "Endereço do cliente", "Catálogo de origem", "Revisão do catálogo"];
  const rows = [headers.map(value => csvCell(value)).join(";")];
  for (const line of lines) {
    const values: (string | number | null)[] = [
      document.kind === "proposal" ? "Proposta" : "Pedido", document.code, document.revision, salesStatusLabel(document.kind, document.status), document.title,
      document.customerSnapshot.name, document.customerSnapshot.document, document.customerSnapshot.contactName, document.customerSnapshot.email, document.customerSnapshot.phone,
      line.reference, line.name, line.fabric, line.sizes, line.color, line.quantity,
      formatMoneyInput(line.unitPriceCents), formatMoneyInput(calculateLineTotal(line.quantity, line.unitPriceCents)), "BRL", line.notes,
      formatMoneyInput(totals.knownSubtotalCents), formatMoneyInput(totals.subtotalCents), formatMoneyInput(document.discountBps), formatMoneyInput(totals.discountCents), formatMoneyInput(document.shippingCents), formatMoneyInput(totals.totalCents),
      totals.missingQuantityCount, totals.missingPriceCount, totals.missingColorCount, document.validUntil, document.deliveryOn, document.paymentTerms, document.notes,
      document.customerSnapshot.address, document.sourceCatalogName, document.sourceCatalogRevision,
    ];
    rows.push(values.map(value => csvCell(value)).join(";"));
  }
  return `\ufeff${rows.join("\r\n")}\r\n`;
}

async function logoPng(options: FetchOptions, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = await request<Uint8Array>("/pln-logo.svg", options, true);
  const source = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/svg+xml" }));
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    await abortable(new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Não foi possível preparar o logotipo PLN.")); image.src = source; }), signal);
    canvas.width = 1104; canvas.height = 296;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Este navegador não permitiu preparar o logotipo.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await abortable(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Não foi possível preparar o logotipo.")), "image/png")), signal);
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    image.onload = null; image.onerror = null; image.src = "";
    URL.revokeObjectURL(source); canvas.width = 0; canvas.height = 0;
  }
}

export async function generateSalesExport(document: SalesDocument, format: SalesExportFormat, options: SalesExportOptions = {}): Promise<{ bytes: Uint8Array; mime: string; extension: SalesExportFormat }> {
  const snapshot = structuredClone(document);
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal ? abortReason(options.signal) : undefined);
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timeout = setTimeout(() => controller.abort(new DOMException("A exportação demorou mais que o esperado. Tente novamente.", "TimeoutError")), 300_000);
  const requestOptions = { ...options, signal: controller.signal };
  try {
    const lines = await loadSalesExportSnapshot(snapshot, requestOptions);
    let bytes: Uint8Array;
    if (format === "csv") {
      options.onProgress?.({ done: lines.length, total: lines.length, label: "Preparando a planilha…" });
      bytes = new TextEncoder().encode(buildSalesCsv(snapshot, lines));
    } else {
      options.onProgress?.({ done: 0, total: lines.length, label: "Preparando o documento PDF…" });
      const [renderer, regularFont, boldFont, logo] = await abortable(Promise.all([
        import("./sales-pdf-document"),
        request<Uint8Array>("/fonts/Inter-Regular.ttf", requestOptions, true),
        request<Uint8Array>("/fonts/Inter-SemiBold.ttf", requestOptions, true),
        logoPng(requestOptions, controller.signal),
      ]), controller.signal);
      bytes = await abortable(renderer.buildSalesPdf(snapshot, lines, {
        regularFont, boldFont, logo, signal: controller.signal,
        onProgress: (done, total) => options.onProgress?.({ done, total, label: "Diagramando os itens do PDF…" }),
        yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
      }), controller.signal);
    }
    options.onProgress?.({ done: lines.length, total: lines.length, label: "Conferindo a revisão do documento…" });
    await assertRevision(snapshot, requestOptions);
    controller.signal.throwIfAborted();
    return { bytes, mime: format === "pdf" ? "application/pdf" : "text/csv;charset=utf-8", extension: format };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", cancel);
  }
}
