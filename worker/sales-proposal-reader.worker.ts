import { parseProposalBuffer } from "../lib/sales-proposal-import";

self.onmessage = async (event: MessageEvent<{ buffer: ArrayBuffer; fileName: string }>) => {
  try {
    self.postMessage({ progress: "Conferindo as linhas da proposta…" });
    const result = await parseProposalBuffer(event.data.buffer, event.data.fileName);
    self.postMessage({ result });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : "Não foi possível ler a proposta." });
  }
};
