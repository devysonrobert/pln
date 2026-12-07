import type { SalesLine, SalesTotals } from "./sales-types";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const integerFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
export class SalesMoneyError extends Error {
  constructor(message: string) { super(message); this.name = "SalesMoneyError"; }
}
function checkedInteger(value: number, label: string, minimum = 0): bigint {
  if (!Number.isSafeInteger(value) || value < minimum) throw new SalesMoneyError(`${label} deve ser um número inteiro válido${minimum === 1 ? " maior que zero" : " e não negativo"}.`);
  return BigInt(value);
}
function safeNumber(value: bigint, label: string): number {
  if (value < 0n || value > MAX_SAFE) throw new SalesMoneyError(`${label} ultrapassa o limite de precisão. Reduza os valores ou divida a negociação.`);
  return Number(value);
}
export function calculateLineTotal(quantity: number | null, unitPriceCents: number | null): number | null {
  const qty = quantity === null ? null : checkedInteger(quantity, "Quantidade", 1);
  const price = unitPriceCents === null ? null : checkedInteger(unitPriceCents, "Preço unitário");
  return qty === null || price === null ? null : safeNumber(qty * price, "O valor do item");
}
/** Exact integer arithmetic. Discount is rounded half up once on the complete subtotal, then freight is added. */
export function calculateSalesTotals(
  lines: readonly Pick<SalesLine, "reference" | "color" | "quantity" | "unitPriceCents">[],
  discountBps = 0,
  shippingCents = 0,
): SalesTotals {
  const discount = checkedInteger(discountBps, "Desconto");
  if (discount > 10_000n) throw new SalesMoneyError("O desconto deve estar entre 0% e 100%.");
  const freight = checkedInteger(shippingCents, "Frete");
  let knownQuantity = 0n, knownSubtotal = 0n, missingQuantityCount = 0, missingPriceCount = 0, missingColorCount = 0;
  const references = new Set<string>();
  for (const line of lines) {
    references.add(line.reference);
    if (!line.color.trim()) missingColorCount++;
    if (line.quantity === null) missingQuantityCount++;
    else knownQuantity += checkedInteger(line.quantity, "Quantidade", 1);
    if (line.unitPriceCents === null) missingPriceCount++;
    else checkedInteger(line.unitPriceCents, "Preço unitário");
    const amount = calculateLineTotal(line.quantity, line.unitPriceCents);
    if (amount !== null) knownSubtotal += BigInt(amount);
  }
  const knownQuantityNumber = safeNumber(knownQuantity, "A quantidade total");
  const knownSubtotalCents = safeNumber(knownSubtotal, "O subtotal");
  // A missing color is an operational pendency, but it doesn't make arithmetic unknown.
  const complete = lines.length > 0 && missingQuantityCount === 0 && missingPriceCount === 0;
  const discountAmount = complete ? (knownSubtotal * discount + 5_000n) / 10_000n : null;
  return {
    lineCount: lines.length, referenceCount: references.size, knownQuantity: knownQuantityNumber,
    missingQuantityCount, missingPriceCount, missingColorCount, knownSubtotalCents,
    subtotalCents: complete ? knownSubtotalCents : null,
    discountCents: discountAmount === null ? null : safeNumber(discountAmount, "O desconto"),
    totalCents: discountAmount === null ? null : safeNumber(knownSubtotal - discountAmount + freight, "O total"),
  };
}
export function assertSalesReady(totals: SalesTotals): void {
  if (!totals.lineCount) throw new SalesMoneyError("Adicione pelo menos uma referência à proposta antes de avançar a negociação.");
  if (totals.missingQuantityCount || totals.missingPriceCount || totals.missingColorCount || totals.totalCents === null) {
    throw new SalesMoneyError("Informe a cor, a quantidade e o preço de todos os itens antes de avançar a negociação.");
  }
}
/** Calendar dates are business dates, independent of the browser's time zone. */
export function salesToday(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function formatBRL(cents: number | null): string {
  if (cents === null) return "A definir";
  const value = checkedInteger(cents, "Valor");
  return `R$ ${integerFormatter.format(value / 100n)},${String(value % 100n).padStart(2, "0")}`;
}
export function formatMoneyInput(cents: number | null): string {
  if (cents === null) return "";
  const value = checkedInteger(cents, "Valor");
  return `${value / 100n},${String(value % 100n).padStart(2, "0")}`;
}
/** Accepts Brazilian decimal comma/grouped thousands, and an ungrouped decimal point. Blank stays unknown. */
export function parseBRLInput(input: string, label = "Valor"): number | null {
  let value = input.trim().replace(/^R\$\s*/, "").replace(/\u00a0/g, " ");
  if (!value) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(value)) value = value.replace(/\./g, "");
  if (!/^\d+([,.]\d{1,2})?$/.test(value)) throw new SalesMoneyError(`${label}: use um valor como 35,90, com até duas casas decimais.`);
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return safeNumber(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")), label);
}
export function parsePercentInput(input: string): number {
  const value = input.trim().replace(/%$/, "").trim();
  if (!value) return 0;
  if (!/^\d+([,.]\d{1,2})?$/.test(value)) throw new SalesMoneyError("Informe o desconto com até duas casas decimais, por exemplo 5,50%.");
  const bps = parseBRLInput(value, "Desconto")!;
  if (bps > 10_000) throw new SalesMoneyError("O desconto deve estar entre 0% e 100%.");
  return bps;
}
export function parseQuantityInput(input: string): number | null {
  let value = input.trim();
  if (!value) return null;
  if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, "");
  if (!/^\d+$/.test(value) || BigInt(value) < 1n) throw new SalesMoneyError("A quantidade deve ser um número inteiro maior que zero.");
  return safeNumber(BigInt(value), "Quantidade");
}
