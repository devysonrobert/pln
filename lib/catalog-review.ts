import type { Product } from "./catalog-types";
import type { CatalogCsvRow } from "./catalog-csv";
import { validateCatalogCsvRow } from "./catalog-csv";
import { CATALOG_LIMITS, normalizeCatalogReference, normalizeColorKey } from "./catalog-commercial";

export interface CatalogCsvContinuationGroup {
  key: string;
  reference: string;
  color: string;
  rowCount: number;
  sourceLines: number[];
  quantities: number[];
  /** null means the sum cannot be represented safely and the plan is blocked. */
  total: number | null;
  notesCombined: boolean;
}

export interface CatalogCsvContinuationInvalidRow {
  row: CatalogCsvRow;
  errors: string[];
}

export interface CatalogCsvContinuationPlan {
  /** Candidate rows only; apply after showing the complete impact and receiving confirmation. */
  rows: CatalogCsvRow[];
  duplicateGroups: CatalogCsvContinuationGroup[];
  /** These rows are not in the candidate and must be disclosed before applying it. */
  invalidRows: CatalogCsvContinuationInvalidRow[];
  /** Aggregate errors cannot be overridden; the original rows remain unchanged. */
  errors: string[];
  sourceRowCount: number;
  referenceCount: number;
  /** null when the aggregate is outside the safe integer range. */
  totalPieces: number | null;
}

const cloneRow = (row: CatalogCsvRow): CatalogCsvRow => ({
  ...row,
  sourceLines: [...row.sourceLines],
  structuralErrors: [...row.structuralErrors],
});

/**
 * Prepares a reviewable continuation without weakening catalog persistence rules.
 * Color warnings are accepted by the caller's confirmation; invalid rows are
 * explicitly reported, and valid repeated reference/color pairs are consolidated.
 */
export function prepareCatalogCsvContinuation(
  source: readonly CatalogCsvRow[], products: ReadonlyMap<string, Product>,
): CatalogCsvContinuationPlan {
  const groups = new Map<string, { row: CatalogCsvRow; quantity: number }[]>();
  const invalidRows: CatalogCsvContinuationInvalidRow[] = [];
  const errors: string[] = [];
  if (source.length > CATALOG_LIMITS.rows) {
    errors.push(`A planilha possui ${source.length.toLocaleString("pt-BR")} linhas; o limite é ${CATALOG_LIMITS.rows.toLocaleString("pt-BR")}.`);
  }
  for (const row of source) {
    const reference = normalizeCatalogReference(row.reference);
    const validation = validateCatalogCsvRow(row, products.get(reference));
    if (validation.errors.length || validation.quantity === null) {
      invalidRows.push({ row: cloneRow(row), errors: validation.errors.length ? [...validation.errors] : ["Informe a quantidade de peças."] });
      continue;
    }
    const key = JSON.stringify([reference, normalizeColorKey(row.color)]);
    const group = groups.get(key);
    const value = { row, quantity: validation.quantity };
    if (group) group.push(value); else groups.set(key, [value]);
  }

  const rows: CatalogCsvRow[] = [];
  const duplicateGroups: CatalogCsvContinuationGroup[] = [];
  const references = new Set<string>();
  let total = 0n;
  for (const [key, group] of groups) {
    const first = group[0].row;
    const groupTotal = group.reduce((sum, value) => sum + BigInt(value.quantity), 0n);
    total += groupTotal;
    references.add(normalizeCatalogReference(first.reference));
    if (group.length === 1) { rows.push(cloneRow(first)); continue; }

    const distinctNotes = [...new Set(group.map(value => value.row.notes).filter(note => note.trim().length > 0))];
    const notes = distinctNotes.join("\n");
    const sourceLines = group.flatMap(value => value.row.sourceLines);
    const sourceLineEnd = Math.max(0, ...group.map(value => value.row.sourceLineEnd ?? 0), ...sourceLines);
    const safeTotal = groupTotal <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(groupTotal) : null;
    duplicateGroups.push({
      key, reference: first.reference, color: first.color,
      rowCount: group.length, sourceLines: [...sourceLines],
      quantities: group.map(value => value.quantity), total: safeTotal,
      notesCombined: distinctNotes.length > 1,
    });
    const groupErrors: string[] = [];
    if (safeTotal === null) groupErrors.push(`A soma de ${first.reference} / ${first.color} excede o limite numérico seguro. Revise as quantidades.`);
    if (notes.length > CATALOG_LIMITS.variationNotes) groupErrors.push(`As observações combinadas de ${first.reference} / ${first.color} excedem ${CATALOG_LIMITS.variationNotes} caracteres. Revise as observações antes de continuar.`);
    if (groupErrors.length) {
      errors.push(...groupErrors);
      // Preserve every valid original in a blocked plan instead of truncating it.
      rows.push(...group.map(value => cloneRow(value.row)));
      continue;
    }
    rows.push({
      ...cloneRow(first), quantityText: String(safeTotal), notes, sourceLines,
      ...(sourceLineEnd ? { sourceLineEnd } : {}),
    });
  }
  if (references.size > CATALOG_LIMITS.references) errors.push(`A seleção possui ${references.size} referências; cada catálogo aceita até ${CATALOG_LIMITS.references}.`);
  if (rows.length > CATALOG_LIMITS.variations) errors.push(`A seleção possui ${rows.length.toLocaleString("pt-BR")} variações; o limite é ${CATALOG_LIMITS.variations.toLocaleString("pt-BR")}.`);
  const totalPieces = total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
  if (totalPieces === null && !errors.some(error => error.includes("limite numérico seguro"))) {
    errors.push("A soma de todas as quantidades excede o limite numérico seguro. Revise os valores.");
  }
  return { rows, duplicateGroups, invalidRows, errors, sourceRowCount: source.length, referenceCount: references.size, totalPieces };
}
