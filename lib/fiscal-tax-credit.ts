import type { TaxItem } from "./fiscal-tax-extract";

/**
 * Estimated PIS/COFINS non-cumulative credit on inputs bought in the month.
 *
 * Legal basis used (and nothing beyond it):
 * - Rates: 1,65% PIS (Lei 10.637/2002, art. 2º) and 7,6% COFINS (Lei 10.833/2003, art. 2º).
 * - Credit on goods used as inputs: art. 3º, II, of both laws, only on purchases from legal entities in Brazil (§ 3º).
 * - No credit on acquisitions not subject to the contributions (art. 3º, § 2º, II).
 * - ICMS on the acquisition is excluded from the credit base (art. 3º, § 2º, III, added by Lei 14.592/2023).
 * Which purchases are inputs is the company's own criterion (rules below). Anything ambiguous is excluded and reported.
 */
export const PIS_RATE_BASIS_POINTS = 165n; // 1,65% = 165 / 10 000
export const COFINS_RATE_BASIS_POINTS = 760n; // 7,6% = 760 / 10 000

export const CREDIT_CATEGORIES = ["tecido", "aviamento", "faccao", "nao_insumo"] as const;
export type CreditCategory = typeof CREDIT_CATEGORIES[number];
export type InputCategory = Exclude<CreditCategory, "nao_insumo">;
export const CREDIT_RULE_KINDS = ["supplier", "cfop", "ncm"] as const;
export type CreditRuleKind = typeof CREDIT_RULE_KINDS[number];
export type CreditRule = { kind: CreditRuleKind; value: string; category: CreditCategory };

export const EXCLUSION_REASONS = ["unclassified", "not_input", "conflict", "return_or_adjustment", "own_issued", "import", "shipment", "no_contribution", "cst_other", "invalid_base"] as const;
export type ExclusionReason = typeof EXCLUSION_REASONS[number];

export type CreditDocument = { documentId: string; purpose: string; issuedByCompany: boolean; supplierCnpj: string; supplierName: string; items: TaxItem[] };
export type CreditSupplier = { cnpj: string; name: string; documents: number; productsCents: number; category: CreditCategory | null };
export type CreditEstimate = {
  baseCents: number;
  pisCents: number;
  cofinsCents: number;
  byCategory: Record<InputCategory, number>;
  excluded: Record<ExclusionReason, { items: number; baseCents: number }>;
  suppliers: CreditSupplier[];
};

/** Supplier CST values (issuer's saída) for operations without the contributions due: 04 a 09. */
const NO_CONTRIBUTION_CST = new Set(["04", "05", "06", "07", "08", "09"]);
const TAXED_CST = new Set(["01", "02", "03"]);

export function normalizeRuleValue(kind: CreditRuleKind, raw: string): string | null {
  const value = raw.replace(/[.\-/\s]/g, "").toUpperCase();
  if (kind === "supplier") return /^[A-Z0-9]{12}[0-9]{2}$/.test(value) ? value : null;
  if (kind === "cfop") return /^[1235-7]\d{3}$/.test(value) ? value : null;
  return /^\d{2,8}$/.test(value) ? value : null;
}

/** Half-up rounding of base × rate / 10 000, in integer cents. */
export function applyRate(baseCents: number, basisPoints: bigint): number {
  return Number((BigInt(baseCents) * basisPoints + 5000n) / 10000n);
}

function categoryFor(item: TaxItem, supplierCnpj: string, rules: CreditRule[]): CreditCategory | "conflict" | null {
  const found = new Set<CreditCategory>();
  for (const rule of rules) {
    if ((rule.kind === "supplier" && rule.value === supplierCnpj) || (rule.kind === "cfop" && rule.value === item.cfop) || (rule.kind === "ncm" && item.ncm.startsWith(rule.value))) found.add(rule.category);
  }
  if (!found.size) return null;
  return found.size === 1 ? [...found][0] : "conflict";
}

export function estimateInputCredit(documents: CreditDocument[], rules: CreditRule[]): CreditEstimate {
  const excluded = Object.fromEntries(EXCLUSION_REASONS.map(reason => [reason, { items: 0, baseCents: 0 }])) as CreditEstimate["excluded"];
  const byCategory: Record<InputCategory, number> = { tecido: 0, aviamento: 0, faccao: 0 };
  const suppliers = new Map<string, CreditSupplier>();
  let base = 0n;
  const exclude = (reason: ExclusionReason, cents: number) => { excluded[reason].items += 1; excluded[reason].baseCents += Math.max(0, cents); };
  for (const document of documents) {
    if (!document.issuedByCompany) {
      const supplierRule = rules.find(rule => rule.kind === "supplier" && rule.value === document.supplierCnpj);
      const entry = suppliers.get(document.supplierCnpj) ?? { cnpj: document.supplierCnpj, name: document.supplierName, documents: 0, productsCents: 0, category: supplierRule?.category ?? null };
      entry.documents += 1; entry.productsCents += document.items.reduce((sum, item) => sum + item.productsCents, 0);
      suppliers.set(document.supplierCnpj, entry);
    }
    for (const item of document.items) {
      const itemBase = item.productsCents - item.discountCents - item.icmsCents;
      if (document.issuedByCompany) { exclude("own_issued", itemBase); continue; }
      if (document.purpose !== "1") { exclude("return_or_adjustment", itemBase); continue; }
      if (item.cfop.startsWith("3")) { exclude("import", itemBase); continue; }
      if (item.cfop[1] === "9") { exclude("shipment", itemBase); continue; }
      if (itemBase < 0) { exclude("invalid_base", 0); continue; }
      const category = categoryFor(item, document.supplierCnpj, rules);
      if (category === null) { exclude("unclassified", itemBase); continue; }
      if (category === "conflict") { exclude("conflict", itemBase); continue; }
      if (category === "nao_insumo") { exclude("not_input", itemBase); continue; }
      if (NO_CONTRIBUTION_CST.has(item.pisCst) || NO_CONTRIBUTION_CST.has(item.cofinsCst)) { exclude("no_contribution", itemBase); continue; }
      if (!TAXED_CST.has(item.pisCst) || !TAXED_CST.has(item.cofinsCst)) { exclude("cst_other", itemBase); continue; }
      byCategory[category] += itemBase;
      base += BigInt(itemBase);
    }
  }
  if (base > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("Base de crédito excede a precisão permitida.");
  const baseCents = Number(base);
  return {
    baseCents, pisCents: applyRate(baseCents, PIS_RATE_BASIS_POINTS), cofinsCents: applyRate(baseCents, COFINS_RATE_BASIS_POINTS),
    byCategory, excluded,
    suppliers: [...suppliers.values()].sort((a, b) => b.productsCents - a.productsCents || a.name.localeCompare(b.name, "pt-BR")),
  };
}
