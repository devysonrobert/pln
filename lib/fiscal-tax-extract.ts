import { XMLParser } from "fast-xml-parser";

/**
 * Reads the tax amounts an NF-e 4.00 (modelo 55) XML already states in its own fields.
 * It never computes a tax, applies a rate or decides whether a credit is allowed:
 * every number returned is copied from the XML (ICMSTot and det/prod) and converted to integer cents.
 */
export const TAX_EXTRACTOR_VERSION = 2;

export type TaxFlow = "saida" | "entrada";
export type TaxTotals = {
  productsCents: number;
  discountCents: number;
  freightCents: number;
  insuranceCents: number;
  otherCents: number;
  invoiceCents: number;
  icmsBaseCents: number;
  icmsCents: number;
  icmsDesonCents: number;
  fcpCents: number;
  icmsStBaseCents: number;
  icmsStCents: number;
  fcpStCents: number;
  ipiCents: number;
  ipiDevolCents: number;
  pisCents: number;
  cofinsCents: number;
};
export type TaxCfopLine = { cfop: string; productsCents: number; items: number };
/** One det item as stated by the issuer. pisCst/cofinsCst are the issuer's own CST (its saída), "" when absent. */
export type TaxItem = { cfop: string; ncm: string; productsCents: number; discountCents: number; icmsCents: number; pisCst: string; cofinsCst: string };
export type TaxExtraction = {
  operationType: "0" | "1";
  purpose: "1" | "2" | "3" | "4";
  issuerCnpj: string;
  recipientDocument: string;
  totals: TaxTotals;
  cfops: TaxCfopLine[];
  items: TaxItem[];
};

export class TaxExtractError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = "TaxExtractError"; this.code = code; }
}

type Node = Record<string, unknown>;
const localName = (name: string) => name.split(":").at(-1)!;
const fail = (code: string, message: string): never => { throw new TaxExtractError(code, message); };

function find(parent: Node, name: string): unknown[] {
  const result: unknown[] = [];
  for (const [key, value] of Object.entries(parent)) {
    if (key.startsWith("@_") || key.startsWith("#") || key.startsWith("?") || localName(key) !== name) continue;
    if (Array.isArray(value)) result.push(...value); else result.push(value);
  }
  return result;
}
function group(parent: Node, name: string): Node {
  const values = find(parent, name);
  if (values.length !== 1 || !values[0] || typeof values[0] !== "object") return fail("INVALID_STRUCTURE", `Grupo ${name} ausente ou repetido no XML.`);
  return values[0] as Node;
}
function optionalText(parent: Node, name: string): string | null {
  const values = find(parent, name);
  if (!values.length) return null;
  if (values.length > 1 || typeof values[0] !== "string") return fail("INVALID_FIELD", `Campo ${name} repetido ou inválido.`);
  return values[0].trim();
}
function requiredText(parent: Node, name: string): string {
  const value = optionalText(parent, name);
  if (value === null || value === "") return fail("MISSING_FIELD", `Campo ${name} ausente no XML.`);
  return value;
}
/** NF-e money fields (TDec_1302): up to 13 integer digits and exactly 2 decimals. */
export function moneyToCents(value: string, field: string): number {
  if (!/^\d{1,13}\.\d{2}$/.test(value)) return fail("INVALID_MONEY", `Valor ${field} fora do formato da NF-e.`);
  const cents = BigInt(value.replace(".", ""));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return fail("INVALID_MONEY", `Valor ${field} excede o limite.`);
  return Number(cents);
}
const required = (parent: Node, name: string) => moneyToCents(requiredText(parent, name), name);
const optionalMoney = (parent: Node, name: string) => { const value = optionalText(parent, name); return value === null ? 0 : moneyToCents(value, name); };

/** Reads the single tax subgroup (e.g. ICMS00, PISAliq) of an imposto group. Returns null when the group is absent. */
function subgroup(parent: Node, name: string): Node | null {
  const values = find(parent, name);
  if (!values.length) return null;
  if (values.length > 1 || !values[0] || typeof values[0] !== "object") return fail("INVALID_STRUCTURE", `Grupo ${name} repetido no item.`);
  const inner = Object.entries(values[0] as Node).filter(([key]) => !key.startsWith("@_") && !key.startsWith("#"));
  if (inner.length !== 1 || !inner[0][1] || typeof inner[0][1] !== "object") return fail("INVALID_STRUCTURE", `Grupo ${name} do item sem tributação única.`);
  return inner[0][1] as Node;
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: false, ignoreDeclaration: true, ignorePiTags: true, htmlEntities: false });

/** Expects an XML that already passed parseFiscalXml at import time. */
export function extractNfeTaxes(xml: string): TaxExtraction {
  let parsed: Node;
  try { parsed = parser.parse(xml) as Node; } catch { return fail("MALFORMED_XML", "Não foi possível ler o XML armazenado."); }
  const rootKey = Object.keys(parsed).find(key => ["nfeProc", "procNFe"].includes(localName(key)));
  if (!rootKey) return fail("COMPLETE_INVOICE_REQUIRED", "XML armazenado não é um nfeProc.");
  const info = group(group(parsed[rootKey] as Node, "NFe"), "infNFe");
  const ide = group(info, "ide");
  const operationType = requiredText(ide, "tpNF");
  const purpose = requiredText(ide, "finNFe");
  if (operationType !== "0" && operationType !== "1") return fail("INVALID_FIELD", "tpNF inválido.");
  if (!["1", "2", "3", "4"].includes(purpose)) return fail("INVALID_FIELD", "finNFe inválido.");
  const issuerCnpj = requiredText(group(info, "emit"), "CNPJ");
  const dest = group(info, "dest");
  const recipientDocument = optionalText(dest, "CNPJ") ?? optionalText(dest, "CPF") ?? "";
  const t = group(group(info, "total"), "ICMSTot");
  const totals: TaxTotals = {
    productsCents: required(t, "vProd"), discountCents: required(t, "vDesc"), freightCents: required(t, "vFrete"),
    insuranceCents: required(t, "vSeg"), otherCents: required(t, "vOutro"), invoiceCents: required(t, "vNF"),
    icmsBaseCents: required(t, "vBC"), icmsCents: required(t, "vICMS"), icmsDesonCents: required(t, "vICMSDeson"),
    fcpCents: required(t, "vFCP"), icmsStBaseCents: required(t, "vBCST"), icmsStCents: required(t, "vST"),
    fcpStCents: required(t, "vFCPST"), ipiCents: required(t, "vIPI"), ipiDevolCents: required(t, "vIPIDevol"),
    pisCents: required(t, "vPIS"), cofinsCents: required(t, "vCOFINS"),
  };
  const byCfop = new Map<string, TaxCfopLine>();
  const items: TaxItem[] = [];
  for (const value of find(info, "det")) {
    if (!value || typeof value !== "object") return fail("INVALID_STRUCTURE", "Item da NF-e inválido.");
    const prod = group(value as Node, "prod");
    const cfop = requiredText(prod, "CFOP");
    if (!/^[1235-7]\d{3}$/.test(cfop)) return fail("INVALID_FIELD", "CFOP do item fora do formato.");
    const productsCents = required(prod, "vProd");
    const line = byCfop.get(cfop) ?? { cfop, productsCents: 0, items: 0 };
    line.productsCents += productsCents; line.items += 1;
    byCfop.set(cfop, line);
    const taxes = find(value as Node, "imposto");
    const imposto = taxes.length === 1 && taxes[0] && typeof taxes[0] === "object" ? taxes[0] as Node : null;
    const icms = imposto ? subgroup(imposto, "ICMS") : null;
    const pis = imposto ? subgroup(imposto, "PIS") : null;
    const cofins = imposto ? subgroup(imposto, "COFINS") : null;
    items.push({ cfop, ncm: optionalText(prod, "NCM") ?? "", productsCents, discountCents: optionalMoney(prod, "vDesc"), icmsCents: icms ? optionalMoney(icms, "vICMS") : 0, pisCst: pis ? optionalText(pis, "CST") ?? "" : "", cofinsCst: cofins ? optionalText(cofins, "CST") ?? "" : "" });
  }
  if (!byCfop.size) return fail("INVALID_STRUCTURE", "NF-e sem itens.");
  return { operationType, purpose: purpose as TaxExtraction["purpose"], issuerCnpj, recipientDocument, totals, cfops: [...byCfop.values()].sort((a, b) => a.cfop.localeCompare(b.cfop)), items };
}

/**
 * Flow from the company's own point of view:
 * the company issued it with tpNF=1 → saída; any other case (issued by a supplier/customer to the company, or own tpNF=0) → entrada.
 */
export function taxFlow(companyCnpj: string, extraction: Pick<TaxExtraction, "issuerCnpj" | "operationType">): TaxFlow {
  return extraction.issuerCnpj === companyCnpj && extraction.operationType === "1" ? "saida" : "entrada";
}
