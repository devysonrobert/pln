import { PHOTO_IMPORT_CONCURRENCY, PHOTO_IMPORT_MAX_FILES, PHOTO_IMPORT_MAX_REFERENCES, PHOTO_IMPORT_MAX_FILE_BYTES } from "@/lib/catalog-import-limits";

export function photoReferenceCount(rows: readonly { reference: string }[]): number {
  return new Set(rows.map(row => row.reference.trim().toUpperCase()).filter(Boolean)).size;
}
export function validatePhotoBatch(rows: readonly { reference: string }[]): void {
  if (rows.length > PHOTO_IMPORT_MAX_FILES) throw new Error(`Selecione até ${PHOTO_IMPORT_MAX_FILES.toLocaleString("pt-BR")} fotos por lote, para até ${PHOTO_IMPORT_MAX_REFERENCES.toLocaleString("pt-BR")} peças.`);
  if (rows.some(row => !row.reference.trim())) throw new Error("Preencha a referência de todas as fotos selecionadas ou desmarque as imagens sem código.");
  if (photoReferenceCount(rows) > PHOTO_IMPORT_MAX_REFERENCES) throw new Error(`Este lote aceita até ${PHOTO_IMPORT_MAX_REFERENCES.toLocaleString("pt-BR")} peças diferentes. Desmarque as peças excedentes e importe-as no próximo lote.`);
}

type PhotoBatchResult = { added: number; duplicates: number; failed: number; processed: number; total: number; stopped: boolean };
export async function importPhotoBatch<T extends { reference: string; file?: { size: number } }>(rows: readonly T[], options: {
  ensureProduct: (reference: string) => Promise<string>;
  upload: (row: T, productId: string) => Promise<{ duplicate?: boolean }>;
  onResult: (row: T, result: { status: "done" | "duplicate" | "error"; error?: string }) => void;
  onProgress: (progress: { done: number; total: number }) => void;
  shouldStop: () => boolean;
}): Promise<PhotoBatchResult> {
  validatePhotoBatch(rows);
  const known = new Map<string, Promise<string>>();
  const result: PhotoBatchResult = { added: 0, duplicates: 0, failed: 0, processed: 0, total: rows.length, stopped: false };
  let cursor = 0;
  async function worker() {
    while (!options.shouldStop() && cursor < rows.length) {
      const row = rows[cursor++];
      const reference = row.reference.trim().toUpperCase();
      try {
        let product = known.get(reference);
        if (!product) {
          product = options.ensureProduct(reference);
          known.set(reference, product);
          // A failed lookup may be retried by a later file; successful lookups are shared.
          void product.catch(() => { if (known.get(reference) === product) known.delete(reference); });
        }
        const productId = await product;
        // A pause stops claiming new files. Already claimed files finish and retain their result.
        const photo = await options.upload(row, productId);
        if (photo.duplicate) result.duplicates++; else result.added++;
        options.onResult(row, { status: photo.duplicate ? "duplicate" : "done", error: undefined });
      } catch (error) {
        result.failed++;
        options.onResult(row, { status: "error", error: error instanceof Error ? error.message : "Não foi possível enviar esta foto. Tente novamente." });
      }
      result.processed++;
      options.onProgress({ done: result.processed, total: rows.length });
    }
  }
  // Keep at most one full-size file's bytes in flight. Large photos use fewer parallel slots.
  const largestFile = rows.reduce((largest, row) => Math.max(largest, row.file?.size || 1), 1);
  const concurrency = Math.max(1, Math.min(PHOTO_IMPORT_CONCURRENCY, Math.floor(PHOTO_IMPORT_MAX_FILE_BYTES / largestFile)));
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
  result.stopped = result.processed < rows.length;
  return result;
}
