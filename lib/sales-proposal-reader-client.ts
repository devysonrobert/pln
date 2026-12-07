import type { ParsedProposalImport } from "./sales-proposal-import";
import ProposalParserWorker from "../worker/sales-proposal-reader.worker?worker";

function aborted(): Error {
  const error = new Error("A leitura da proposta foi cancelada.");
  error.name = "AbortError";
  return error;
}

/** File reading and worker parsing share one settlement/cleanup path, including abort races. */
export function readProposalFile(file: File, options: { signal?: AbortSignal; onProgress?: (label: string) => void } = {}): Promise<ParsedProposalImport> {
  return new Promise((resolve, reject) => {
    let settled = false, worker: Worker | undefined;
    const finish = (result?: ParsedProposalImport, error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onAbort);
      worker?.terminate();
      if (error) reject(error); else resolve(result!);
    };
    const onAbort = () => finish(undefined, aborted());
    const timeout = setTimeout(() => finish(undefined, new Error("A leitura demorou mais que o esperado. Salve o arquivo novamente e tente de novo.")), 120_000);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) { onAbort(); return; }
    if (!file.size || file.size > 5 * 1024 * 1024) { finish(undefined, new Error("Selecione um arquivo CSV ou XLSX de até 5 MiB, com os itens da proposta.")); return; }
    if (!/\.(?:csv|xlsx)$/i.test(file.name)) { finish(undefined, new Error("Selecione um arquivo CSV ou XLSX para importar a proposta.")); return; }
    void (async () => {
      try {
        options.onProgress?.("Lendo o arquivo da proposta…");
        if (settled) return;
        const buffer = await file.arrayBuffer();
        if (settled) return;
        options.onProgress?.("Conferindo colunas e valores…");
        if (settled) return;
        if (typeof Worker === "undefined") {
          const { parseProposalBuffer } = await import("./sales-proposal-import");
          if (settled) return;
          const result = await parseProposalBuffer(buffer, file.name);
          if (settled) return;
          options.onProgress?.("Prévia pronta para revisão.");
          finish(result);
          return;
        }
        worker = new ProposalParserWorker();
        worker.onmessage = (event: MessageEvent<{ result?: ParsedProposalImport; error?: string; progress?: string }>) => {
          if (settled) return;
          try {
            if (event.data.error) finish(undefined, new Error(event.data.error));
            else if (event.data.result) { options.onProgress?.("Prévia pronta para revisão."); finish(event.data.result); }
            else if (event.data.progress) options.onProgress?.(event.data.progress);
          } catch (cause) { finish(undefined, cause instanceof Error ? cause : new Error("Não foi possível preparar a prévia.")); }
        };
        worker.onerror = () => finish(undefined, new Error("Não foi possível ler a proposta. Salve o arquivo novamente e tente de novo."));
        worker.onmessageerror = () => finish(undefined, new Error("Não foi possível receber a leitura da proposta. Tente novamente."));
        worker.postMessage({ buffer, fileName: file.name }, [buffer]);
      } catch (cause) { finish(undefined, cause instanceof Error ? cause : new Error("Não foi possível ler o arquivo.")); }
    })();
  });
}
