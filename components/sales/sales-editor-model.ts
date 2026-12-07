import type { CatalogProduct, Product } from "@/lib/catalog-types";
import type { DirectSalesLineInput, SalesLine, SalesTotals } from "@/lib/sales-types";
import { calculateLineTotal, calculateSalesTotals, formatMoneyInput, parseBRLInput, parseQuantityInput } from "@/lib/sales-money";
import { normalizeColorKey } from "@/lib/catalog-commercial";

export type LineForm = { color: string; quantity: string; price: string; notes: string };
export type DraftVariation = LineForm & { key: string };
export type DraftProduct = {
  productId: string; reference: string; name: string; fabric: string; sizes: string;
  coverUrl: string | null; availableColors: string; expectedProductUpdatedAt?: string;
  variations: DraftVariation[];
};
export function availableColorNames(value: string): string[] {
  const seen = new Set<string>();
  return value.split(/[,;\n|]+/).map(color => color.trim()).filter(color => {
    const key = normalizeColorKey(color);
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
export function blankVariation(color = ""): DraftVariation { return { key: crypto.randomUUID(), color, quantity: "", price: "", notes: "" }; }
export function draftProduct(product: Product | CatalogProduct): DraftProduct {
  const colors = availableColorNames(product.colors);
  const variations = "variations" in product ? product.variations : undefined;
  return { productId: product.id, reference: product.reference, name: product.name, fabric: product.fabric, sizes: product.sizes,
    coverUrl: product.coverUrl, availableColors: product.colors, expectedProductUpdatedAt: product.updatedAt,
    variations: variations?.length ? variations.map(item => ({ key: crypto.randomUUID(), color: item.color, quantity: item.quantity === null ? "" : String(item.quantity), price: "", notes: item.notes || "" })) : [blankVariation(colors.length === 1 ? colors[0] : "")] };
}
export function lineForm(line: SalesLine): LineForm { return { color: line.color, quantity: line.quantity === null ? "" : String(line.quantity), price: formatMoneyInput(line.unitPriceCents), notes: line.notes }; }
export function parseLineForm(form: LineForm, reference: string) {
  return { color: form.color.trim(), quantity: parseQuantityInput(form.quantity), unitPriceCents: parseBRLInput(form.price, `Preço de ${reference}`), notes: form.notes.trim() };
}
export function directLines(products: readonly DraftProduct[]): DirectSalesLineInput[] {
  const lines: DirectSalesLineInput[] = [];
  for (const product of products) {
    const colors = new Set<string>();
    for (const form of product.variations) {
      const key = normalizeColorKey(form.color);
      if (colors.has(key)) throw new Error(`${product.reference}: há uma cor repetida. Reúna as quantidades na mesma variação.`);
      colors.add(key);
      lines.push({ productId: product.productId, expectedReference: product.reference, ...(product.expectedProductUpdatedAt ? { expectedProductUpdatedAt: product.expectedProductUpdatedAt } : {}), ...parseLineForm(form, product.reference) });
    }
  }
  return lines;
}
export function draftTotals(products: readonly DraftProduct[], discount: number, shipping: number): SalesTotals {
  return calculateSalesTotals(products.flatMap(product => product.variations.map(form => ({ reference: product.reference, ...parseLineForm(form, product.reference) }))), discount, shipping);
}
/** Apply financial deltas to a complete saved aggregate, even when only one item page is loaded. */
export function liveDocumentTotals(saved: SalesTotals, originals: readonly SalesLine[], edits: Record<string, LineForm>, removed: ReadonlySet<string>, additions: readonly DraftProduct[], discountBps: number, shippingCents: number): SalesTotals {
  calculateSalesTotals([], discountBps, shippingCents);
  let quantity = BigInt(saved.knownQuantity), subtotal = BigInt(saved.knownSubtotalCents);
  let missingQuantity = saved.missingQuantityCount, missingPrice = saved.missingPriceCount, missingColor = saved.missingColorCount, lineCount = saved.lineCount;
  const apply = (line: Pick<SalesLine, "color" | "quantity" | "unitPriceCents">, sign: 1 | -1) => {
    if (!line.color.trim()) missingColor += sign;
    if (line.quantity === null) missingQuantity += sign; else quantity += BigInt(line.quantity) * BigInt(sign);
    if (line.unitPriceCents === null) missingPrice += sign;
    const total = calculateLineTotal(line.quantity, line.unitPriceCents);
    if (total !== null) subtotal += BigInt(total) * BigInt(sign);
  };
  for (const line of originals) {
    if (removed.has(line.id)) { apply(line, -1); lineCount--; }
    else if (edits[line.id]) { apply(line, -1); apply(parseLineForm(edits[line.id], line.reference), 1); }
  }
  for (const product of additions) for (const form of product.variations) { apply(parseLineForm(form, product.reference), 1); lineCount++; }
  const safe = (value: bigint) => { if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Os valores ultrapassam o limite de precisão. Revise a proposta."); return Number(value); };
  const complete = lineCount > 0 && !missingQuantity && !missingPrice;
  const discount = complete ? (subtotal * BigInt(discountBps) + 5000n) / 10000n : null;
  return { ...saved, lineCount, knownQuantity: safe(quantity), knownSubtotalCents: safe(subtotal), missingQuantityCount: missingQuantity, missingPriceCount: missingPrice, missingColorCount: missingColor,
    subtotalCents: complete ? safe(subtotal) : null, discountCents: discount === null ? null : safe(discount), totalCents: discount === null ? null : safe(subtotal - discount + BigInt(shippingCents)) };
}
