import type { ProductInput } from "./catalog-types";

/** User-facing CSV capacity; transport requests stay small for progress and retries. */
export const CSV_IMPORT_MAX_ROWS = 10_000;
export const CSV_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CSV_IMPORT_BATCH_ROWS = 100;
export const PRODUCT_IMPORT_REQUEST_MAX_ROWS = 500;

/** A photo batch can cover 1,000 pieces, each with the existing four photo slots. */
export const PHOTO_IMPORT_MAX_REFERENCES = 1_000;
export const PHOTO_IMPORT_MAX_FILES = PHOTO_IMPORT_MAX_REFERENCES * 4;
export const PHOTO_IMPORT_MAX_FILE_BYTES = 15 * 1024 * 1024;
export const PHOTO_IMPORT_CONCURRENCY = 3;

/** Shared validation prevents a long import from discovering invalid fields midway. */
export const PRODUCT_IMPORT_FIELD_LIMITS: Record<keyof ProductInput, number> = {
  reference: 80,
  name: 240,
  category: 240,
  fabric: 240,
  colors: 500,
  sizes: 500,
  collection: 240,
  notes: 4000,
};

export const PRODUCT_IMPORT_FIELD_LABELS: Record<keyof ProductInput, string> = {
  reference: "referência",
  name: "nome",
  category: "categoria",
  fabric: "tecido",
  colors: "cores",
  sizes: "tamanhos",
  collection: "coleção",
  notes: "observações",
};
