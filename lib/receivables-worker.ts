import { parseReceivablesBuffer } from "./receivables-files";
import type { ReceivablesImportKind } from "./receivables-types";

self.onmessage = async (event: MessageEvent<{ buffer: ArrayBuffer; fileName: string; kind: ReceivablesImportKind }>) => {
  try {
    const { buffer, fileName, kind } = event.data;
    const result = await parseReceivablesBuffer(buffer, fileName, kind);
    self.postMessage({ result });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : "Não foi possível ler o arquivo." });
  }
};
