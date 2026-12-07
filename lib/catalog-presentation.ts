import type { CatalogPresentation, CatalogProduct } from "./catalog-types";
import type { ColorSnapshot } from "./color-types";

/** Existing documents retain their content switches until explicitly edited. */
export const LEGACY_CATALOG_PRESENTATION: CatalogPresentation = {
  showTechnicalNotes: true,
  showCommercialNotes: true,
  showGeneralNotes: true,
  showColorSwatches: true,
  showPantone: true,
  showCategory: true,
  showCollection: true,
  showSizes: true,
  showSummary: true,
  showColorPalette: false,
};

export const NEW_CATALOG_PRESENTATION: CatalogPresentation = {
  ...LEGACY_CATALOG_PRESENTATION,
  showTechnicalNotes: false,
  showCategory: false,
  showSummary: false,
};

export function resolveCatalogPresentation(input?: Partial<CatalogPresentation> | null): CatalogPresentation {
  const resolved = { ...LEGACY_CATALOG_PRESENTATION };
  if (!input || typeof input !== "object") return resolved;
  for (const key of Object.keys(resolved) as (keyof CatalogPresentation)[]) {
    if (typeof input[key] === "boolean") resolved[key] = input[key]!;
  }
  return resolved;
}

/** One field policy is shared by the customer preview and the exported PDF. */
export function catalogTechnicalFields(product: CatalogProduct, settings: CatalogPresentation): [string, string][] {
  const category = product.category?.trim() || "";
  const collection = product.collection?.trim() || "";
  const same = category.toLocaleLowerCase("pt-BR") === collection.toLocaleLowerCase("pt-BR");
  const fields: [string, string][] = [["Tecido", product.fabric || ""]];
  if (settings.showSizes) fields.push(["Tamanhos", product.sizes || ""]);
  if (settings.showCollection) fields.push(["Coleção", collection]);
  if (settings.showCategory && (!same || !settings.showCollection)) fields.push(["Categoria", category]);
  // A legacy selection may only have the acervo's textual list of colors.
  if (!product.variations?.length && product.colors?.trim()) fields.push(["Cores", product.colors.trim()]);
  return fields.filter(([, value]) => value.trim());
}

export function validSwatchHex(value: unknown): string | null {
  return typeof value === "string" && /^#[a-f\d]{6}$/i.test(value) ? value : null;
}

export type CatalogPaletteColor = { key: string; name: string; snapshot: ColorSnapshot | null };
export type CatalogPaletteGroup = { fabric: string; colors: CatalogPaletteColor[] };

/** Only selected variations contribute; this page never creates or sums quantities. */
export function catalogColorPalette(items: readonly CatalogProduct[]): CatalogPaletteGroup[] {
  const normalize = (value: string) => value.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pt-BR");
  const groups = new Map<string, { fabric: string; colors: Map<string, CatalogPaletteColor> }>();
  for (const product of items) {
    if (!product.variations?.length) continue;
    const fabric = product.fabric?.trim() || "Tecido não informado";
    const fabricKey = normalize(fabric);
    let group = groups.get(fabricKey);
    if (!group) { group = { fabric, colors: new Map() }; groups.set(fabricKey, group); }
    for (const variation of product.variations) {
      if (variation.colorSnapshotDisabled) continue;
      const snapshot = variation.colorSnapshot || null;
      const key = snapshot ? JSON.stringify([snapshot.colorId, snapshot.revision]) : `text:${normalize(variation.color)}`;
      if (!group.colors.has(key)) group.colors.set(key, { key, name: snapshot?.name || variation.color, snapshot });
    }
  }
  return [...groups.values()].filter(group => group.colors.size > 0).map(group => ({ fabric: group.fabric, colors: [...group.colors.values()] }));
}
