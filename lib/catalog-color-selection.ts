import type { CatalogProduct, CatalogVariation } from "./catalog-types";
import type { ColorRecord, ColorSnapshot, ColorWorkspace } from "./color-types";
import { equivalentColorMatch, normalizeColorSearch, scopedColorCandidates, snapshotColor } from "./color-model";
import { normalizeColorKey } from "./catalog-commercial";

export type CatalogColorOverrides = Record<string, ColorSnapshot | null>;
export function catalogColorKey(productId: string, color: string): string {
  return JSON.stringify([productId, normalizeColorKey(color)]);
}

/** Index once per library revision, not once per imported commercial line. */
export function buildCatalogColorIndex(workspace: ColorWorkspace | null) {
  const byName = new Map<string, ColorRecord[]>();
  const links = new Map<string, Set<string>>();
  for (const color of workspace?.colors || []) {
    if (color.archived) continue;
    for (const key of new Set([color.name, color.internalCode, color.pantone, ...color.aliases].map(normalizeColorSearch).filter(Boolean))) {
      const current = byName.get(key);
      if (current) current.push(color); else byName.set(key, [color]);
    }
  }
  for (const link of workspace?.links || []) {
    const key = normalizeColorSearch(link.fabric);
    const values = links.get(key);
    if (values) values.add(link.colorId); else links.set(key, new Set([link.colorId]));
  }
  return { byName, links };
}

export function catalogColorCandidates(index: ReturnType<typeof buildCatalogColorIndex>, product: Pick<CatalogProduct, "fabric" | "collection">, color: string): ColorRecord[] {
  const allowed = index.links.get(normalizeColorSearch(product.fabric));
  return scopedColorCandidates(index.byName.get(normalizeColorSearch(color)) || [], product.collection, allowed);
}

/** Real saved snapshots are frozen. Only unresolved legacy bindings can be completed automatically. */
export function resolveCatalogColor(index: ReturnType<typeof buildCatalogColorIndex>, product: CatalogProduct, variation: CatalogVariation, overrides: CatalogColorOverrides): ColorSnapshot | null | undefined {
  const key = catalogColorKey(product.id, variation.color);
  if (Object.hasOwn(overrides, key)) return overrides[key];
  if (variation.colorSnapshotDisabled) return null;
  if (variation.colorSnapshot) return variation.colorSnapshot;
  const matched = equivalentColorMatch(catalogColorCandidates(index, product, variation.color));
  return matched ? snapshotColor(matched) : variation.colorSnapshot;
}

export function applyCatalogColors(items: CatalogProduct[], index: ReturnType<typeof buildCatalogColorIndex>, overrides: CatalogColorOverrides): CatalogProduct[] {
  return items.map(product => ({ ...product, variations: product.variations?.map(variation => {
    const snapshot = resolveCatalogColor(index, product, variation, overrides);
    const key = catalogColorKey(product.id, variation.color);
    const explicit = Object.hasOwn(overrides, key);
    return snapshot === undefined ? variation : { ...variation, colorSnapshot: snapshot, ...(explicit ? { colorSnapshotDisabled: snapshot === null } : {}) };
  }) }));
}
