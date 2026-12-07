import { PORTFOLIO_LIMITS } from "./portfolio-types";
import type { PortfolioFileReview, PortfolioWorkerReply, PortfolioWorkerRequest } from "./portfolio-worker-types";
import PortfolioParserWorker from "./portfolio-worker?worker";

export interface PortfolioFileReader {
  review: PortfolioFileReview;
  chunkBody: (index: number) => Promise<string>;
  dispose: () => void;
}

/** A worker owns parsing and prepared chunks for the lifetime of this review. */
export async function preparePortfolioFile(file: File, options: { signal?: AbortSignal } = {}): Promise<PortfolioFileReader> {
  options.signal?.throwIfAborted();
  if (!/\.csv$/i.test(file.name)) throw new Error("Selecione o relatório no formato CSV.");
  if (!file.size || file.size > PORTFOLIO_LIMITS.fileBytes) throw new Error("Selecione um CSV de até 50 MB.");
  if (typeof Worker === "undefined") throw new Error("Este navegador não oferece o processamento necessário para importar a carteira. Abra o sistema no Edge ou Chrome atualizado e tente novamente.");
  let worker: Worker;
  try { worker = new PortfolioParserWorker(); }
  catch { throw new Error("Não foi possível iniciar a leitura em segundo plano. Atualize a página e tente novamente."); }
  let sequence = 0, closed = false;
  const pending = new Map<number, { resolve: (value: PortfolioWorkerReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const cancel = () => dispose(options.signal?.reason instanceof Error ? options.signal.reason : new DOMException("Leitura cancelada.", "AbortError"));
  function dispose(reason: Error = new DOMException("Leitura cancelada.", "AbortError")) {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener("abort", cancel);
    worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate();
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(reason); }
    pending.clear();
  }
  worker.onmessage = (event: MessageEvent<PortfolioWorkerReply>) => {
    const reply = event.data, request = pending.get(reply?.id);
    if (!request) return;
    pending.delete(reply.id); clearTimeout(request.timer);
    if (reply.error) request.reject(new Error(reply.error)); else request.resolve(reply);
  };
  worker.onerror = () => dispose(new Error("A leitura em segundo plano foi interrompida. Selecione o CSV novamente para tentar de novo."));
  worker.onmessageerror = () => dispose(new Error("Não foi possível receber a revisão do CSV. Atualize a página e tente novamente."));
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();

  function request(payload: Omit<Extract<PortfolioWorkerRequest, { type: "read" }>, "id"> | Omit<Extract<PortfolioWorkerRequest, { type: "chunk" }>, "id">, timeout: number): Promise<PortfolioWorkerReply> {
    if (closed) return Promise.reject(new DOMException("Leitura cancelada.", "AbortError"));
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => dispose(new Error("A leitura demorou mais que o esperado. Selecione o arquivo novamente e tente de novo.")), timeout);
      pending.set(id, { resolve, reject, timer });
      try { worker.postMessage({ ...payload, id }); }
      catch { dispose(new Error("Não foi possível iniciar a conferência do arquivo. Atualize a página e tente novamente.")); }
    });
  }
  try {
    const result = await request({ type: "read", file }, 120_000);
    if (!result.review) throw new Error("A revisão do arquivo não foi concluída. Selecione o CSV novamente.");
    const review = result.review;
    return {
      review,
      chunkBody: async index => {
        if (!Number.isSafeInteger(index) || index < 0 || index >= review.chunkCount) throw new Error("A parte solicitada não está disponível.");
        const result = await request({ type: "chunk", index }, 30_000);
        if (typeof result.body !== "string") throw new Error("Não foi possível preparar esta parte do CSV. Selecione o arquivo novamente.");
        return result.body;
      },
      dispose,
    };
  } catch (cause) { dispose(); throw cause; }
}
