import { RECEIVABLES_LIMITS, type ReceivablesImportKind } from "./receivables-types";
import type { ReceivablesReadFile } from "./receivables-files";
import ReceivablesParserWorker from "./receivables-worker?worker";

/** Parsing runs off the UI thread. The transferable buffer prevents a second input-file copy. */
export async function readReceivablesFile(file: File, kind: ReceivablesImportKind): Promise<ReceivablesReadFile> {
  if (!file.size || file.size > RECEIVABLES_LIMITS.fileBytes) throw new Error("Selecione um arquivo de até 50 MB.");
  if (kind === "base" && !/\.csv$/i.test(file.name)) throw new Error("A base de recebíveis deve ser um CSV exportado do ERP.");
  if (kind === "selection" && !/\.(?:csv|xlsx)$/i.test(file.name)) throw new Error("Selecione a lista de notas em CSV ou XLSX.");
  const buffer = await file.arrayBuffer();
  if (typeof Worker === "undefined") {
    const { parseReceivablesBuffer } = await import("./receivables-files");
    return parseReceivablesBuffer(buffer, file.name, kind);
  }
  const worker = new ReceivablesParserWorker();
  try {
    return await new Promise<ReceivablesReadFile>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("A leitura demorou mais que o esperado. Exporte o arquivo novamente e tente de novo.")), 120_000);
      worker.onmessage = event => {
        clearTimeout(timeout);
        if (event.data?.error) reject(new Error(String(event.data.error)));
        else resolve(event.data.result as ReceivablesReadFile);
      };
      worker.onerror = () => { clearTimeout(timeout); reject(new Error("Não foi possível conferir o arquivo. Feche e abra a importação para tentar novamente.")); };
      worker.postMessage({ buffer, fileName: file.name, kind }, [buffer]);
    });
  } finally { worker.terminate(); }
}
