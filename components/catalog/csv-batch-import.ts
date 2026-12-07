import type { ProductInput } from "@/lib/catalog-types";
import { CSV_IMPORT_BATCH_ROWS, CSV_IMPORT_MAX_ROWS } from "@/lib/catalog-import-limits";

export type CsvImportCheckpoint = {
  done: number;
  created: number;
  updated: number;
  /** A failed request may have committed before its response was lost. */
  countsExact: boolean;
};

export type CsvBatchResult = { created: number; updated: number; total: number };
export type CsvImportOutcome = CsvImportCheckpoint & {
  status: "complete" | "stopped" | "failed";
  error?: unknown;
};

export function emptyCsvCheckpoint(): CsvImportCheckpoint {
  return { done: 0, created: 0, updated: 0, countsExact: true };
}

/**
 * Keep each request small and acknowledge it before sending the next one.
 * Resume at the first unconfirmed row; owner/reference upserts make a retry safe.
 */
export async function importCsvBatches(
  products: ProductInput[],
  options: {
    checkpoint?: CsvImportCheckpoint;
    sendBatch: (products: ProductInput[]) => Promise<CsvBatchResult>;
    onProgress?: (checkpoint: CsvImportCheckpoint) => void;
    shouldStop?: () => boolean;
  },
): Promise<CsvImportOutcome> {
  if (!Array.isArray(products) || !products.length || products.length > CSV_IMPORT_MAX_ROWS) {
    throw new RangeError(`Importe de 1 a ${CSV_IMPORT_MAX_ROWS.toLocaleString("pt-BR")} referências por vez.`);
  }

  let checkpoint = { ...(options.checkpoint ?? emptyCsvCheckpoint()) };
  if (
    !Number.isSafeInteger(checkpoint.done) || checkpoint.done < 0 || checkpoint.done > products.length ||
    !Number.isSafeInteger(checkpoint.created) || checkpoint.created < 0 ||
    !Number.isSafeInteger(checkpoint.updated) || checkpoint.updated < 0 ||
    checkpoint.created + checkpoint.updated !== checkpoint.done || typeof checkpoint.countsExact !== "boolean"
  ) {
    throw new RangeError("O progresso da importação é inválido. Selecione a planilha novamente.");
  }

  options.onProgress?.({ ...checkpoint });
  while (checkpoint.done < products.length) {
    if (options.shouldStop?.()) return { ...checkpoint, status: "stopped" };
    const part = products.slice(checkpoint.done, checkpoint.done + CSV_IMPORT_BATCH_ROWS);
    let result: CsvBatchResult;
    try {
      result = await options.sendBatch(part);
      if (
        !result || !Number.isSafeInteger(result.created) || result.created < 0 ||
        !Number.isSafeInteger(result.updated) || result.updated < 0 ||
        result.total !== part.length || result.created + result.updated !== result.total
      ) {
        throw new Error("O servidor não confirmou todas as referências desta etapa. Tente continuar a importação.");
      }
    } catch (error) {
      checkpoint = { ...checkpoint, countsExact: false };
      options.onProgress?.({ ...checkpoint });
      return { ...checkpoint, status: "failed", error };
    }

    checkpoint = {
      done: checkpoint.done + result.total,
      created: checkpoint.created + result.created,
      updated: checkpoint.updated + result.updated,
      countsExact: checkpoint.countsExact,
    };
    options.onProgress?.({ ...checkpoint });
  }
  return { ...checkpoint, status: "complete" };
}
