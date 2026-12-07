import type { CatalogDetail } from "./catalog-types";
import type { CatalogSavePayload } from "./catalog-commercial";

export class CatalogSaveError extends Error {
  constructor(message: string, public status?: number) { super(message); this.name = "CatalogSaveError"; }
}
export interface CatalogSaveProgress { done: number; total: number; label: string }
export interface CatalogSaveOptions {
  idempotencyKey: string;
  signal?: AbortSignal;
  onProgress?: (value: CatalogSaveProgress) => void;
}

function sleep(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const finish = () => { signal?.removeEventListener("abort", cancel); resolve(); };
    const timer = setTimeout(finish, milliseconds);
    const cancel = () => { clearTimeout(timer); signal?.removeEventListener("abort", cancel); reject(signal?.reason ?? new DOMException("Envio cancelado.", "AbortError")); };
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

async function request<T>(path: string, method: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted();
    try {
      const deadline = AbortSignal.timeout(90_000);
      const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const response = await fetch(path, { method, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: requestSignal });
      const isJson = /application\/json/i.test(response.headers.get("content-type") || "");
      const data: unknown = isJson ? await response.json() : null;
      if (response.status === 401 || response.status === 403 || (!isJson && response.ok)) throw new CatalogSaveError("Sua sessão expirou. Entre novamente para salvar o catálogo. Seu rascunho foi preservado.", response.status === 403 ? 403 : 401);
      if (!response.ok) {
        const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : "Não foi possível salvar o catálogo. Seu rascunho foi preservado.";
        throw new CatalogSaveError(message, response.status);
      }
      return data as T;
    } catch (error) {
      signal?.throwIfAborted();
      last = error;
      if (error instanceof CatalogSaveError && error.status && error.status < 500 && error.status !== 429) throw error;
      if (attempt < 2) await sleep(400 * (attempt + 1), signal);
    }
  }
  if (last instanceof CatalogSaveError) throw last;
  throw new CatalogSaveError("A conexão não confirmou a gravação. Seu rascunho e a chave de envio foram preservados; tente novamente para recuperar o resultado sem duplicar o catálogo.");
}

/** Stable chunks never cut a UTF-16 surrogate pair; their UTF-8 size stays under 256 KiB. */
export function splitCatalogSavePayload(text: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 65_536);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xD800 && last <= 0xDBFF) end--;
    chunks.push(text.slice(start, end)); start = end;
  }
  return chunks;
}

export async function saveCatalogSelection(payload: CatalogSavePayload, options: CatalogSaveOptions): Promise<CatalogDetail> {
  if (!options.idempotencyKey) throw new CatalogSaveError("A chave de gravação não está disponível. Reabra o rascunho e tente novamente.");
  for (const item of payload.items) for (const variation of item.variations) {
    if (variation.quantity !== null && (!Number.isSafeInteger(variation.quantity) || variation.quantity < 1)) throw new CatalogSaveError("Corrija as quantidades inválidas antes de salvar.");
  }
  const content = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength > 16 * 1024 * 1024) throw new CatalogSaveError("A seleção excede o tamanho de gravação permitido. Reduza os textos ou divida a seleção.");
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), value => value.toString(16).padStart(2, "0")).join("");
  options.signal?.throwIfAborted();
  const chunks = splitCatalogSavePayload(content), total = chunks.length + 2;
  options.onProgress?.({ done: 0, total, label: "Preparando uma gravação segura…" });
  const operation = await request<{ key: string; status: "staging" | "complete"; receivedChunks: number[] }>("/api/catalogs/save-operations", "POST", { key: options.idempotencyKey, sha256, totalChunks: chunks.length, totalBytes: bytes.byteLength }, options.signal);
  const received = new Set(operation.receivedChunks ?? []);
  const base = `/api/catalogs/save-operations/${encodeURIComponent(options.idempotencyKey)}`;
  if (operation.status !== "complete") {
    for (let index = 0; index < chunks.length; index++) {
      if (!received.has(index)) await request(`${base}/chunks/${index}`, "PUT", { content: chunks[index] }, options.signal);
      received.add(index);
      options.onProgress?.({ done: received.size + 1, total, label: `Preparando seleção: ${received.size} de ${chunks.length} partes recebidas.` });
    }
  }
  options.onProgress?.({ done: total - 1, total, label: "Validando os dados e confirmando o catálogo…" });
  const result = await request<CatalogDetail>(`${base}/commit`, "POST", {}, options.signal);
  options.onProgress?.({ done: total, total, label: "Catálogo salvo." });
  return result;
}
