import type { ColorRecord, ColorTable, ColorTableItem, ColorWorkspace } from "./color-types";
import { normalizeColorSearch, snapshotColor } from "./color-model";

export interface ColorLibraryFilters {
  query: string;
  collection: string;
  fabric: string;
  pantone: "all" | "with" | "without";
  archived: boolean;
}

export interface ColorLibraryExport {
  table: ColorTable;
  colorCount: number;
  sampleCount: number;
  fabricCount: number;
  unlinkedColorCount: number;
  summary: string;
  description: string;
}

export interface ColorLibraryExportChoice {
  filtered: ColorLibraryExport;
  all: ColorLibraryExport;
  initialScope: "filtered" | "all";
}

type Library = Pick<ColorWorkspace, "colors" | "links">;

function fabricsByColor(workspace: Library) {
  const result = new Map<string, Map<string, string>>();
  for (const link of workspace.links) {
    const fabric = link.fabric.trim();
    if (!fabric) continue;
    const values = result.get(link.colorId) || new Map<string, string>();
    const key = normalizeColorSearch(fabric);
    if (!values.has(key)) values.set(key, fabric);
    result.set(link.colorId, values);
  }
  return result;
}

/** The screen and filtered download use exactly the same subset of records. */
export function filterColorLibrary(workspace: Library, filters: Partial<ColorLibraryFilters> = {}): ColorRecord[] {
  const query = normalizeColorSearch(filters.query || "");
  const collection = normalizeColorSearch(filters.collection || "");
  const fabric = normalizeColorSearch(filters.fabric || "");
  const links = fabricsByColor(workspace);
  const result = workspace.colors.filter(color => {
    if (color.archived !== !!filters.archived) return false;
    if (collection && normalizeColorSearch(color.collection) !== collection) return false;
    if (fabric && !links.get(color.id)?.has(fabric)) return false;
    if (filters.pantone === "with" && !color.pantone.trim()) return false;
    if (filters.pantone === "without" && color.pantone.trim()) return false;
    return !query || normalizeColorSearch([color.name, color.internalCode, color.pantone, color.collection, ...color.aliases, ...(links.get(color.id)?.values() || [])].join(" ")).includes(query);
  });
  if (!query) return result;
  const rank = (color: ColorRecord) => [color.name, color.internalCode, color.pantone].some(value => normalizeColorSearch(value) === query) ? 0 : 1;
  return result.sort((left, right) => rank(left) - rank(right));
}

export function describeColorLibraryFilters(filters: Partial<ColorLibraryFilters>): string {
  return [
    filters.fabric ? `Tecido: ${filters.fabric}` : "Todos os tecidos",
    filters.collection ? `Coleção: ${filters.collection}` : "Todas as coleções",
    filters.query?.trim() ? `Busca: ${filters.query.trim()}` : "",
    filters.pantone === "with" ? "Com Pantone" : filters.pantone === "without" ? "Sem Pantone" : "",
    filters.archived ? "Cores arquivadas" : "Cores ativas",
  ].filter(Boolean).join(" · ");
}

/** Builds a transient export snapshot; it never creates a saved color table. */
export function buildColorLibraryExport(workspace: Library, scope: "filtered" | "all", filters: Partial<ColorLibraryFilters> = {}, generatedAt = new Date().toISOString()): ColorLibraryExport {
  const colors = filterColorLibrary(workspace, scope === "all" ? {} : filters);
  const links = fabricsByColor(workspace);
  const fabricKey = scope === "filtered" ? normalizeColorSearch(filters.fabric || "") : "";
  const groups = new Map<string, { collection: string; fabric: string; items: ColorTableItem[] }>();
  const fabrics = new Set<string>();
  const unlinked = new Set<string>();
  for (const color of colors) {
    const associations = [...(links.get(color.id)?.entries() || [])].filter(([key]) => !fabricKey || key === fabricKey);
    const actualFabrics = associations.length ? associations.map(([, name]) => name) : [""];
    if (!associations.length) unlinked.add(color.id);
    for (const fabric of actualFabrics) {
      const key = JSON.stringify([normalizeColorSearch(color.collection), normalizeColorSearch(fabric)]);
      const group = groups.get(key) || { collection: color.collection, fabric, items: [] };
      group.items.push({ colorId: color.id, fabric, snapshot: snapshotColor(color) });
      groups.set(key, group);
      if (fabric) fabrics.add(normalizeColorSearch(fabric));
    }
  }
  const items = [...groups.values()].sort((left, right) => left.collection.localeCompare(right.collection, "pt-BR") || Number(!left.fabric) - Number(!right.fabric) || left.fabric.localeCompare(right.fabric, "pt-BR")).flatMap(group => group.items);
  const count = new Set(colors.map(color => color.id)).size;
  const colorTotal = `${count.toLocaleString("pt-BR")} ${count === 1 ? "cor" : "cores"}`;
  const summary = count === items.length ? colorTotal : `${colorTotal} · ${items.length.toLocaleString("pt-BR")} amostras por tecido`;
  const description = scope === "all" ? "Todas as cores ativas, de todas as coleções e tecidos." : describeColorLibraryFilters(filters);
  const name = scope === "all" ? "Biblioteca completa de cores" : ["Cores", filters.fabric?.trim(), filters.collection?.trim()].filter(Boolean).join(" · ");
  const notes = [description, unlinked.size ? "Cores sem vínculo de tecido aparecem em uma seção própria." : "", items.length > count ? "Cores trabalhadas em mais de um tecido aparecem nas respectivas seções." : ""].filter(Boolean).join(" ");
  return {
    colorCount: count, sampleCount: items.length, fabricCount: fabrics.size, unlinkedColorCount: unlinked.size, summary, description,
    table: { id: "library-export", name, client: "", notes, items, archived: false, revision: 1, createdAt: generatedAt, updatedAt: generatedAt },
  };
}
