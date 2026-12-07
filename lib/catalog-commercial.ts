import type { CatalogPresentation, CatalogProduct, CatalogVariation, ProductPhoto } from "./catalog-types";

export const CATALOG_LIMITS = {
  name: 200, client: 200, notes: 4000, color: 200, variationNotes: 4000,
  references: 200, variations: 10_000, rows: 10_000, bytes: 5 * 1024 * 1024, photos: 4,
} as const;

export type CatalogImportMode = "merge" | "sum" | "replace";
export interface CatalogSelectionItem {
  productId: string;
  expectedReference?: string;
  expectedProductUpdatedAt?: string;
  variations: CatalogVariation[];
  selectedPhotoIds?: string[] | null;
}
export interface CatalogSavePayload {
  catalogId?: string;
  baseRevision?: number;
  name: string;
  client: string;
  notes: string;
  presentation?: CatalogPresentation;
  items: CatalogSelectionItem[];
}
export interface CatalogTotals {
  references: number;
  variations: number;
  pieces: number;
  incompleteReferences: number;
  complete: boolean;
}

export function normalizeCatalogReference(value: string): string {
  return String(value ?? "").trim().toUpperCase();
}
export function normalizeColorKey(value: string): string {
  return String(value ?? "").normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pt-BR");
}

export function parseCatalogQuantity(raw: string | number | null | undefined): { value: number | null; error?: string } {
  const text = typeof raw === "number" ? String(raw) : String(raw ?? "").trim();
  if (!text) return { value: null, error: "Informe a quantidade de peças." };
  if (!/^\d+$/.test(text)) return { value: null, error: "Use um inteiro positivo, sem pontos, vírgulas ou unidade. Ex.: 1200." };
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) return { value: null, error: "A quantidade deve ser um inteiro positivo dentro do limite numérico seguro." };
  return { value };
}

export function addCatalogQuantities(left: number, right: number): number {
  const total = left + right;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("A soma das quantidades excede o limite numérico seguro. Revise os valores.");
  return total;
}

export function catalogItemTotals(item: Pick<CatalogProduct, "variations">): { variations: number; pieces: number; complete: boolean } {
  const variations = item.variations ?? [];
  let pieces = 0;
  let complete = variations.length > 0;
  for (const variation of variations) {
    if (variation.quantity == null) { complete = false; continue; }
    if (!Number.isSafeInteger(variation.quantity) || variation.quantity < 1) throw new Error("Existe uma quantidade inválida na seleção comercial.");
    pieces = addCatalogQuantities(pieces, variation.quantity);
  }
  return { variations: variations.length, pieces, complete };
}

export function catalogTotals(items: readonly CatalogProduct[]): CatalogTotals {
  let variations = 0, pieces = 0, incompleteReferences = 0;
  for (const item of items) {
    const total = catalogItemTotals(item);
    variations += total.variations;
    pieces = addCatalogQuantities(pieces, total.pieces);
    if (!total.complete) incompleteReferences++;
  }
  return { references: items.length, variations, pieces, incompleteReferences, complete: items.length > 0 && incompleteReferences === 0 };
}

const PHOTO_PRIORITY: Record<string, number> = { frente: 0, costas: 1, lateral: 2, detalhe: 3, outro: 4 };
export function catalogSelectedPhotos(product: CatalogProduct): ProductPhoto[] {
  const available = product.photos ?? [];
  if (Array.isArray(product.selectedPhotoIds)) {
    const byId = new Map(available.map(photo => [photo.id, photo]));
    return product.selectedPhotoIds.map(id => byId.get(id)).filter((photo): photo is ProductPhoto => !!photo).slice(0, CATALOG_LIMITS.photos);
  }
  if (available.length) return [...available].sort((a, b) => (PHOTO_PRIORITY[a.view] ?? 4) - (PHOTO_PRIORITY[b.view] ?? 4)).slice(0, CATALOG_LIMITS.photos);
  if (!product.coverUrl) return [];
  return [{ id: product.coverUrl.split("/").pop() || product.id, productId: product.id, filename: "", view: "outro", url: product.coverUrl, size: 0 }];
}

export function catalogSelectionFromProducts(items: readonly CatalogProduct[]): CatalogSelectionItem[] {
  return items.map(item => ({
    productId: item.id,
    expectedReference: item.reference,
    expectedProductUpdatedAt: item.updatedAt,
    variations: (item.variations ?? []).map(variation => ({ color: variation.color, quantity: variation.quantity, notes: variation.notes ?? "", ...(variation.colorSnapshot !== undefined ? { colorSnapshot: variation.colorSnapshot } : {}), ...(variation.colorSnapshotDisabled !== undefined ? { colorSnapshotDisabled: variation.colorSnapshotDisabled } : {}) })),
    selectedPhotoIds: item.selectedPhotoIds == null ? null : [...item.selectedPhotoIds],
  }));
}

const INVALID_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
export function validateCatalogSelection(items: readonly CatalogProduct[], options: { allowEmpty?: boolean } = {}): void {
  if (!Array.isArray(items) || (!options.allowEmpty && !items.length)) throw new Error("Adicione pelo menos uma referência à seleção.");
  if (items.length > CATALOG_LIMITS.references) throw new Error(`A seleção contém ${items.length} referências; cada catálogo aceita até ${CATALOG_LIMITS.references}. Remova o excedente antes de salvar.`);
  const productIds = new Set<string>();
  let variationCount = 0;
  for (const item of items) {
    if (!item.id || productIds.has(item.id)) throw new Error("Há referências duplicadas ou sem vínculo com o acervo.");
    productIds.add(item.id);
    if (Array.isArray(item.selectedPhotoIds) && (item.selectedPhotoIds.length > CATALOG_LIMITS.photos || new Set(item.selectedPhotoIds).size !== item.selectedPhotoIds.length)) throw new Error(`Revise as fotografias de ${item.reference}. Selecione até quatro fotos distintas.`);
    const colors = new Set<string>();
    for (const variation of item.variations ?? []) {
      const key = normalizeColorKey(variation.color);
      if (!key || variation.color.length > CATALOG_LIMITS.color || INVALID_CONTROL.test(variation.color) || /[\r\n\t]/.test(variation.color)) throw new Error(`Revise a cor de ${item.reference}: informe um nome com até ${CATALOG_LIMITS.color} caracteres.`);
      if (colors.has(key)) throw new Error(`A variação ${item.reference} / ${variation.color} está repetida. Consolide ou corrija antes de avançar.`);
      colors.add(key);
      if ((variation.notes ?? "").length > CATALOG_LIMITS.variationNotes || INVALID_CONTROL.test(variation.notes ?? "")) throw new Error(`A observação de ${item.reference} / ${variation.color} deve ter até ${CATALOG_LIMITS.variationNotes} caracteres válidos.`);
      if (variation.quantity != null && (!Number.isSafeInteger(variation.quantity) || variation.quantity < 1)) throw new Error(`Revise a quantidade de ${item.reference} / ${variation.color}.`);
      variationCount++;
    }
  }
  if (variationCount > CATALOG_LIMITS.variations) throw new Error(`A seleção contém ${variationCount.toLocaleString("pt-BR")} variações; o limite é ${CATALOG_LIMITS.variations.toLocaleString("pt-BR")}.`);
  catalogTotals(items);
}

export interface CatalogSelectionChanges {
  addedReferences: number;
  removedReferences: number;
  addedVariations: number;
  changedVariations: number;
  removedVariations: number;
}

export function mergeCatalogSelection(
  current: readonly CatalogProduct[], incoming: readonly CatalogProduct[], mode: CatalogImportMode,
  options: { clearEmptyNotes?: boolean; notesColumnPresent?: boolean } = {},
): { items: CatalogProduct[]; before: CatalogTotals; after: CatalogTotals; changes: CatalogSelectionChanges } {
  if (!["merge", "sum", "replace"].includes(mode)) throw new Error("Escolha como aplicar a importação.");
  if (!incoming.length) throw new Error("O arquivo não contém uma seleção válida. A seleção atual foi preservada.");
  validateCatalogSelection(current, { allowEmpty: true });
  validateCatalogSelection(incoming);
  const before = catalogTotals(current);
  const original = new Map(current.map(item => [item.id, item]));
  const incomingIds = new Set(incoming.map(item => item.id));
  const byId = new Map<string, CatalogProduct>();
  for (const item of current) {
    if (mode !== "replace" || incomingIds.has(item.id)) byId.set(item.id, { ...item, variations: (item.variations ?? []).map(v => ({ ...v })) });
  }
  for (const item of incoming) {
    const existing = original.get(item.id);
    const oldColors = new Map((existing?.variations ?? []).map(v => [normalizeColorKey(v.color), v]));
    const merged = mode === "replace" ? new Map<string, CatalogVariation>() : new Map([...oldColors].map(([key, value]) => [key, { ...value }]));
    for (const variation of item.variations ?? []) {
      const key = normalizeColorKey(variation.color);
      const old = oldColors.get(key);
      let quantity = variation.quantity;
      if (mode === "sum" && old) {
        if (old.quantity == null || quantity == null) throw new Error(`Não é possível somar ${item.reference} / ${variation.color}: há quantidade não informada. Defina o valor ou use Atualizar / mesclar.`);
        quantity = addCatalogQuantities(old.quantity, quantity);
      }
      const incomingNotes = variation.notes ?? "";
      const clear = !!options.clearEmptyNotes && options.notesColumnPresent !== false;
      const notes = incomingNotes.trim() || clear ? incomingNotes : old?.notes ?? "";
      const bindingProvided = variation.colorSnapshot !== undefined || variation.colorSnapshotDisabled !== undefined;
      const colorSnapshotDisabled = bindingProvided ? variation.colorSnapshotDisabled : old?.colorSnapshotDisabled;
      const colorSnapshot = colorSnapshotDisabled ? null :
        variation.colorSnapshot !== undefined || variation.colorSnapshotDisabled === false ? variation.colorSnapshot : old?.colorSnapshot;
      merged.set(key, { color: variation.color, quantity, notes, ...(colorSnapshot !== undefined ? { colorSnapshot } : {}), ...(colorSnapshotDisabled !== undefined ? { colorSnapshotDisabled } : {}) });
    }
    byId.set(item.id, {
      ...item,
      variations: [...merged.values()],
      selectedPhotoIds: existing ? existing.selectedPhotoIds : item.selectedPhotoIds,
    });
  }
  const items = [...byId.values()];
  validateCatalogSelection(items);
  const after = catalogTotals(items);
  const finalMap = new Map(items.map(item => [item.id, item]));
  const variationMap = (list: readonly CatalogProduct[]) => new Map(list.flatMap(item => (item.variations ?? []).map(v => [JSON.stringify([item.id, normalizeColorKey(v.color)]), v] as const)));
  const oldVariations = variationMap(current), newVariations = variationMap(items);
  const changes: CatalogSelectionChanges = {
    addedReferences: items.filter(item => !original.has(item.id)).length,
    removedReferences: current.filter(item => !finalMap.has(item.id)).length,
    addedVariations: [...newVariations.keys()].filter(key => !oldVariations.has(key)).length,
    removedVariations: [...oldVariations.keys()].filter(key => !newVariations.has(key)).length,
    changedVariations: [...newVariations].filter(([key, value]) => { const old = oldVariations.get(key); return old && (old.quantity !== value.quantity || old.notes !== value.notes || old.color !== value.color); }).length,
  };
  return { items, before, after, changes };
}
