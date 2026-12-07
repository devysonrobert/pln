import { createPortfolioChunks, readPortfolioFile } from "./portfolio-csv";
import type { PortfolioSourceRecord } from "./portfolio-types";
import type { PortfolioWorkerReply, PortfolioWorkerRequest } from "./portfolio-worker-types";

let chunks: PortfolioSourceRecord[][] | null = null;

self.onmessage = async (event: MessageEvent<PortfolioWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === "read") {
      chunks = null;
      const result = await readPortfolioFile(request.file);
      // Validation and payload sizing use the same functions as the API/tests.
      chunks = result.errorCount ? [] : createPortfolioChunks(result.records);
      const { records, ...review } = result;
      self.postMessage({ id: request.id, review: { ...review, validRows: records.length, chunkCount: chunks.length, chunkRowCounts: chunks.map(chunk => chunk.length) } } satisfies PortfolioWorkerReply);
    } else {
      if (!chunks || !Number.isSafeInteger(request.index) || request.index < 0 || request.index >= chunks.length) throw new Error("A parte solicitada não está disponível. Selecione o CSV novamente.");
      // Serialize only the next bounded part, without blocking the browser UI.
      self.postMessage({ id: request.id, body: JSON.stringify({ records: chunks[request.index] }) } satisfies PortfolioWorkerReply);
    }
  } catch (cause) {
    self.postMessage({ id: request.id, error: cause instanceof Error ? cause.message : "Não foi possível conferir o CSV da carteira." } satisfies PortfolioWorkerReply);
  }
};
