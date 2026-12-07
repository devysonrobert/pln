import type { ColorRecord, ColorSnapshot } from "./color-types";

export function normalizeColorSearch(value: string): string {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pt-BR");
}
export function normalizePantone(value: string): string {
  const clean = String(value ?? "").trim().toUpperCase().replace(/^PANTONE\s*/u, "").replace(/\s+/gu, " ").replace(/(\d)([A-Z])/gu, "$1 $2");
  if (clean && !/^(?:\d{2}-\d{4} [A-Z]{2,5}|\d{3,4} [CU])$/u.test(clean)) throw new Error("Informe o Pantone completo com sufixo, por exemplo 19-3927 TPG.");
  return clean;
}
export function normalizeColorHex(value: string | null | undefined): string | null {
  if (value == null || !String(value).trim()) return null;
  const clean = String(value).trim().toUpperCase();
  if (!/^#[\dA-F]{6}$/u.test(clean)) throw new Error("Informe uma amostra digital no formato #RRGGBB ou deixe sem amostra.");
  return clean;
}
export function snapshotColor(color: ColorRecord): ColorSnapshot {
  return { colorId: color.id, revision: color.revision, name: color.name, internalCode: color.internalCode, pantone: color.pantone, hex: color.hex, collection: color.collection, origin: color.origin };
}

/** Only a complete season/year label is normalized; ranges and free-form labels stay distinct. */
export function normalizeColorCollection(value: string): string {
  const clean = normalizeColorSearch(value).replace(/^colecao\s+/u, "");
  const season = clean.match(/^(alto verao|inverno|verao|outono|primavera)\s*(?:[-–—]\s*)?(\d{2}|20\d{2})$/u);
  return season ? `${season[1]} ${season[2].length === 2 ? "20" : ""}${season[2]}` : clean;
}

/** A configured fabric is authoritative. An exact collection wins before a safe global fallback. */
export function scopedColorCandidates(candidates: ColorRecord[], collection = "", allowedIds?: Set<string>): ColorRecord[] {
  const active = candidates.filter(color => !color.archived);
  const permitted = (color: ColorRecord) => !allowedIds || allowedIds.has(color.id);
  const context = normalizeColorCollection(collection);
  if (context) {
    const exact = active.filter(color => normalizeColorCollection(color.collection) === context);
    if (exact.length) return exact.filter(permitted);
  }
  return active.filter(permitted);
}

/** Repeated source occurrences may share a sample; differing Pantone OR HEX stays ambiguous. */
export function equivalentColorMatch(candidates: ColorRecord[]): ColorRecord | undefined {
  if (!candidates.length) return undefined;
  const signature = (color: ColorRecord) => JSON.stringify([color.pantone.trim().toUpperCase().replace(/\s+/gu, " "), color.hex?.toUpperCase() ?? null]);
  const expected = signature(candidates[0]);
  if (candidates.some(color => signature(color) !== expected)) return undefined;
  return [...candidates].sort((a, b) => {
    const sourceA = a.source?.key || normalizeColorCollection(a.collection);
    const sourceB = b.source?.key || normalizeColorCollection(b.collection);
    return sourceA.localeCompare(sourceB, "pt-BR") || (a.source?.position ?? 0) - (b.source?.position ?? 0) || a.id.localeCompare(b.id);
  })[0];
}

/** Exact matching only; source duplicates are equivalent only when both Pantone and HEX agree. */
export function findColorMatch(colors: ColorRecord[], name: string, collection = "", allowedIds?: Set<string>): ColorRecord | undefined {
  const needle = normalizeColorSearch(name);
  if (!needle) return undefined;
  const candidates = colors.filter(color => [color.name, color.internalCode, color.pantone, ...color.aliases].some(value => normalizeColorSearch(value) === needle));
  return equivalentColorMatch(scopedColorCandidates(candidates, collection, allowedIds));
}
