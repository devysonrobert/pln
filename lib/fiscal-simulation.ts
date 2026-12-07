import {
  FISCAL_SIMULATION_LIMITS, FISCAL_SIMULATION_TAX_CODES, FISCAL_SIMULATION_TAX_LABELS,
  type FiscalSimulationCompany, type FiscalSimulationContext, type FiscalSimulationExport,
  type FiscalSimulationInput, type FiscalSimulationIssue, type FiscalSimulationItem,
  type FiscalSimulationItemResult, type FiscalSimulationResult, type FiscalSimulationTaxCode,
  type FiscalSimulationTaxResult,
} from "./fiscal-simulation-types";

const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const STATES = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));
export class FiscalSimulationError extends Error {
  readonly issues: FiscalSimulationIssue[];
  constructor(issues: FiscalSimulationIssue[]) { super(issues[0]?.message || "Revise os dados da simulação."); this.name = "FiscalSimulationError"; this.issues = issues; }
}
function fieldLabel(path: string): string {
  const item = /^items\[(\d+)\]\.(.+)$/.exec(path);
  const itemLabels: Record<string, string> = { quantity: "quantidade", unitPriceCents: "preço unitário", discountCents: "desconto", grossCents: "valor bruto", name: "descrição", reference: "referência", id: "identificador", ncm: "NCM", cfop: "CFOP", cest: "CEST", originCode: "origem da mercadoria", icmsCst: "CST do ICMS", ipiCst: "CST do IPI", ipiEnquadramento: "enquadramento do IPI", pisCst: "CST do PIS", cofinsCst: "CST da COFINS", ibsCbsCst: "CST do IBS/CBS", cClassTrib: "cClassTrib" };
  if (item) return `${itemLabels[item[2]] || "campo"} do item ${Number(item[1]) + 1}`;
  const tax = /^taxes\.([a-z_]+)\.(baseCents|ratePercent|amountCents)$/.exec(path);
  if (tax) return `${tax[2] === "baseCents" ? "base" : tax[2] === "ratePercent" ? "alíquota" : "valor"} de ${FISCAL_SIMULATION_TAX_LABELS[tax[1] as FiscalSimulationTaxCode] || "tributo"}`;
  return ({ discountCents: "desconto adicional", freightCents: "frete", insuranceCents: "seguro", otherExpensesCents: "outras despesas", "company.cnpj": "CNPJ", "company.legalName": "razão social", "company.state": "UF da empresa", "context.originState": "UF de origem", "context.destinationState": "UF de destino", "context.originMunicipalityCode": "código do município de origem", "context.destinationMunicipalityCode": "código do município de destino", "context.natureOfOperation": "natureza da operação", "context.purpose": "finalidade", counterpartyName: "cliente ou fornecedor", label: "identificação do teste" } as Record<string, string>)[path] || path;
}
function fail(path: string, message: string): never { throw new FiscalSimulationError([{ path, message: message.split(path).join(fieldLabel(path)) }]); }
function object(value: unknown, path: string): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) return fail(path, "Informe os dados da simulação em um objeto."); return value as Record<string, unknown>; }
function text(value: unknown, path: string, max = 200, required = false): string {
  if (value === undefined || value === null) { if (required) return fail(path, `Preencha ${path}.`); return ""; }
  if (typeof value !== "string") return fail(path, `O campo ${path} deve ser texto.`);
  const s = value.trim(); if ((required && !s) || s.length > max || /[\u0000-\u001f\u007f]/.test(s)) return fail(path, `O campo ${path} é inválido.`); return s;
}
function money(value: unknown, path: string, optional = false): number {
  if (optional && (value === undefined || value === null)) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return fail(path, `Informe ${path} em centavos inteiros, sem valor negativo ou perda de precisão.`); return value;
}
function safe(value: bigint, path: string): number { if (value < 0n || value > MAX) return fail(path, `O resultado de ${path} excede o limite monetário seguro.`); return Number(value); }
function sum(values: number[], path: string): number { return safe(values.reduce((acc, value) => acc + BigInt(value), 0n), path); }
function round(n: bigint, denominator: bigint, path: string): number { return safe((n + denominator / 2n) / denominator, path); }
function decimal(value: unknown, path: string, places: number, positive: boolean, max?: bigint): { scaled: bigint; canonical: string } {
  const s = text(value, path, 24, true), expression = new RegExp(`^\\d{1,16}(?:[.,]\\d{1,${places}})?$`);
  if (!expression.test(s)) return fail(path, `Informe ${path} sem separador de milhar ou notação científica, com até ${places} casas decimais.`);
  const [whole, fraction = ""] = s.replace(",", ".").split("."), scale = 10n ** BigInt(places);
  const scaled = BigInt(whole) * scale + BigInt(fraction.padEnd(places, "0"));
  if ((positive && scaled <= 0n) || scaled > (max ?? MAX)) return fail(path, `O valor de ${path} está fora do intervalo permitido.`);
  const canonicalFraction = fraction.replace(/0+$/, ""), canonical = BigInt(whole).toString() + (canonicalFraction ? "." + canonicalFraction : "");
  return { scaled, canonical };
}
function code(value: unknown, path: string, digits: number): string { const s = text(value, path, digits); if (s && !new RegExp(`^\\d{${digits}}$`).test(s)) return fail(path, `O campo ${path} deve ter ${digits} dígitos, sem pontuação.`); return s; }
function state(value: unknown, path: string): string { const s = text(value, path, 2).toUpperCase(); if (s && !STATES.has(s)) return fail(path, `Selecione uma UF válida em ${path}.`); return s; }
function civilDate(value: unknown, path: string): string { const s = text(value, path, 10); if (!s) return ""; const d = new Date(`${s}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s || s < "2000-01-01" || s > "2100-12-31") return fail(path, "Informe uma data de operação válida."); return s; }
function normalizeCompany(value: unknown): FiscalSimulationCompany {
  const company = object(value, "company");
  if (company.crt !== 3 || company.taxRegime !== "lucro_real") return fail("company", "Esta simulação usa CRT 3 (Regime Normal) e perfil Lucro Real declarado pelo usuário; um não comprova o outro.");
  const cnpj = text(company.cnpj, "company.cnpj", 30).replace(/[.\-/\s]/g, "").toUpperCase();
  if (cnpj && !/^[A-Z0-9]{12}\d{2}$/.test(cnpj)) return fail("company.cnpj", "Informe o CNPJ com 14 caracteres ou deixe o campo vazio neste teste.");
  return { cnpj, legalName: text(company.legalName, "company.legalName"), state: state(company.state, "company.state"), crt: 3, taxRegime: "lucro_real" };
}
function normalizeContext(value: unknown): FiscalSimulationContext | undefined {
  if (value === undefined || value === null) return undefined;
  const c = object(value, "context"), result: FiscalSimulationContext = {
    operationDate: civilDate(c.operationDate, "context.operationDate"), originState: state(c.originState, "context.originState"), destinationState: state(c.destinationState, "context.destinationState"),
    originMunicipalityCode: code(c.originMunicipalityCode, "context.originMunicipalityCode", 7), destinationMunicipalityCode: code(c.destinationMunicipalityCode, "context.destinationMunicipalityCode", 7),
    purpose: text(c.purpose, "context.purpose", 1), natureOfOperation: text(c.natureOfOperation, "context.natureOfOperation", 300),
  };
  if (result.purpose && !/^[1-6]$/.test(result.purpose)) return fail("context.purpose", "Informe finalidade de 1 a 6; este teste não valida sua adequação fiscal.");
  if (c.finalConsumer !== undefined && c.finalConsumer !== null && typeof c.finalConsumer !== "boolean") return fail("context.finalConsumer", "Informe consumidor final como sim, não ou não informado.");
  result.finalConsumer = c.finalConsumer === undefined ? null : c.finalConsumer as boolean | null;
  if (c.taxpayerStatus !== undefined) { if (!["taxpayer", "exempt", "non_taxpayer", "unknown"].includes(String(c.taxpayerStatus))) return fail("context.taxpayerStatus", "Situação do contribuinte inválida."); result.taxpayerStatus = c.taxpayerStatus as FiscalSimulationContext["taxpayerStatus"]; }
  if (c.commercialClassificationConfirmed !== undefined) { if (typeof c.commercialClassificationConfirmed !== "boolean") return fail("context.commercialClassificationConfirmed", "Confirmação da classificação deve ser sim ou não."); result.commercialClassificationConfirmed = c.commercialClassificationConfirmed; }
  return result;
}
function normalizeItem(value: unknown, index: number): FiscalSimulationItemResult {
  const raw = object(value, `items[${index}]`), path = `items[${index}]`, quantity = decimal(raw.quantity, `${path}.quantity`, 3, true);
  const unitPriceCents = money(raw.unitPriceCents, `${path}.unitPriceCents`), discountCents = money(raw.discountCents, `${path}.discountCents`, true);
  const grossCents = round(quantity.scaled * BigInt(unitPriceCents), 1000n, `${path}.grossCents`);
  if (discountCents > grossCents) return fail(`${path}.discountCents`, "O desconto do item não pode superar seu valor bruto.");
  return {
    id: text(raw.id, `${path}.id`, 100, true), name: text(raw.name, `${path}.name`, 200, true), reference: text(raw.reference, `${path}.reference`, 100), quantity: quantity.canonical, unitPriceCents, discountCents,
    ncm: code(raw.ncm, `${path}.ncm`, 8), cfop: code(raw.cfop, `${path}.cfop`, 4), cest: code(raw.cest, `${path}.cest`, 7), originCode: code(raw.originCode, `${path}.originCode`, 1),
    icmsCst: code(raw.icmsCst, `${path}.icmsCst`, 2), ipiCst: code(raw.ipiCst, `${path}.ipiCst`, 2), ipiEnquadramento: code(raw.ipiEnquadramento, `${path}.ipiEnquadramento`, 3), pisCst: code(raw.pisCst, `${path}.pisCst`, 2), cofinsCst: code(raw.cofinsCst, `${path}.cofinsCst`, 2), ibsCbsCst: code(raw.ibsCbsCst, `${path}.ibsCbsCst`, 3), cClassTrib: code(raw.cClassTrib, `${path}.cClassTrib`, 6),
    grossCents, netCents: grossCents - discountCents,
  };
}
function normalizeTaxes(value: unknown): FiscalSimulationTaxResult[] {
  if (!Array.isArray(value) || value.length > FISCAL_SIMULATION_TAX_CODES.length) return fail("taxes", "Informe uma lista de tributos sem repetições.");
  const provided = new Map<FiscalSimulationTaxCode, Record<string, unknown>>();
  value.forEach((item, index) => { const row = object(item, `taxes[${index}]`), key = row.code as FiscalSimulationTaxCode; if (!(FISCAL_SIMULATION_TAX_CODES as readonly unknown[]).includes(key) || provided.has(key)) return fail(`taxes[${index}].code`, "Tributo desconhecido ou repetido."); provided.set(key, row); });
  return FISCAL_SIMULATION_TAX_CODES.map(key => {
    const row = provided.get(key), path = `taxes.${key}`;
    const hasBase = row?.baseCents !== undefined && row?.baseCents !== null, hasRate = row?.ratePercent !== undefined && row?.ratePercent !== null && row?.ratePercent !== "";
    if (!hasBase && !hasRate) return { code: key, label: FISCAL_SIMULATION_TAX_LABELS[key], configured: false, baseCents: null, ratePercent: null, amountCents: null };
    if (!hasBase || !hasRate) return fail(path, `Preencha a base e a alíquota de ${FISCAL_SIMULATION_TAX_LABELS[key]}, ou deixe ambas vazias.`);
    const baseCents = money(row!.baseCents, `${path}.baseCents`), rate = decimal(row!.ratePercent, `${path}.ratePercent`, 4, false, 1_000_000n);
    return { code: key, label: FISCAL_SIMULATION_TAX_LABELS[key], configured: true, baseCents, ratePercent: rate.canonical, amountCents: round(BigInt(baseCents) * rate.scaled, 1_000_000n, `${path}.amountCents`) };
  });
}

/** Pure arithmetic only: no network, database, current-date dependency or financial posting. */
export function simulateFiscalDocument(input: FiscalSimulationInput): FiscalSimulationResult {
  const raw = object(input, "input");
  if (raw.direction !== "incoming" && raw.direction !== "outgoing") return fail("direction", "Selecione entrada ou saída na perspectiva da empresa.");
  if (!Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > FISCAL_SIMULATION_LIMITS.items) return fail("items", "Informe de 1 a 200 itens para simular.");
  const company = normalizeCompany(raw.company), context = normalizeContext(raw.context), items = raw.items.map(normalizeItem), ids = new Set(items.map(item => item.id));
  if (ids.size !== items.length) return fail("items", "Os itens precisam ter identificadores diferentes.");
  const itemsGrossCents = sum(items.map(item => item.grossCents), "total bruto"), itemDiscountCents = sum(items.map(item => item.discountCents), "descontos dos itens"), itemsNetCents = sum(items.map(item => item.netCents), "total líquido dos itens");
  const documentDiscountCents = money(raw.discountCents, "discountCents", true), freightCents = money(raw.freightCents, "freightCents", true), insuranceCents = money(raw.insuranceCents, "insuranceCents", true), otherExpensesCents = money(raw.otherExpensesCents, "otherExpensesCents", true);
  if (documentDiscountCents > itemsNetCents) return fail("discountCents", "O desconto adicional do documento não pode superar o líquido dos itens.");
  const basicDocumentCents = safe(BigInt(itemsNetCents) - BigInt(documentDiscountCents) + BigInt(freightCents) + BigInt(insuranceCents) + BigInt(otherExpensesCents), "total básico do documento");
  const taxes = normalizeTaxes(raw.taxes ?? []), informationalTaxCents = sum(taxes.map(tax => tax.amountCents ?? 0), "soma informativa de tributos"), configuredTaxCount = taxes.filter(tax => tax.configured).length;
  const normalizedInput: FiscalSimulationInput = {
    direction: raw.direction, company, ...(context ? { context } : {}), counterpartyName: text(raw.counterpartyName, "counterpartyName"), label: text(raw.label, "label"),
    items: items.map(({ grossCents: _gross, netCents: _net, ...item }): FiscalSimulationItem => item), discountCents: documentDiscountCents, freightCents, insuranceCents, otherExpensesCents,
    taxes: taxes.map(({ code, baseCents, ratePercent }) => ({ code, baseCents, ratePercent })),
  };
  return {
    input: normalizedInput, items, taxes,
    totals: { itemsGrossCents, itemDiscountCents, itemsNetCents, documentDiscountCents, freightCents, insuranceCents, otherExpensesCents, basicDocumentCents, informationalTaxCents, configuredTaxCount, unconfiguredTaxCount: taxes.length - configuredTaxCount },
    disclosures: [
      "SIMULAÇÃO LOCAL: não é NF-e, não é autorização da SEFAZ e não representa emissão em homologação ou produção.",
      "O total básico é itens menos descontos mais frete, seguro e outras despesas. Não certifica a composição oficial do vNF.",
      "As bases e alíquotas foram digitadas pelo usuário. Nenhuma base, alíquota, incidência, crédito ou débito legítimo foi inferido.",
      "A soma dos tributos é somente informativa e pode reunir grupos sobrepostos ou de contextos distintos. Não é apuração, tributo a recolher, custo adicional automático nem total do documento.",
      "DIFAL corresponde apenas à base multiplicada pela diferença efetiva de alíquota informada; não apura o DIFAL oficial, partilha, cálculos por dentro ou créditos.",
      "CRT 3 identifica Regime Normal; Lucro Real é um perfil de teste declarado separadamente pelo usuário, não uma conclusão derivada do CRT.",
      "NCM, CFOP, CST, CEST, cEnq, cClassTrib e demais códigos são conferidos apenas quanto ao formato, sem certificar existência, vigência, classificação ou compatibilidade fiscal.",
      "Preços zero e alíquotas zero são entradas explícitas deste teste e não comprovam gratuidade, isenção ou enquadramento fiscal. Tributos em branco permanecem não informados.",
      "Cada item e tributo é arredondado para centavos por regra decimal de metade para cima; isso não valida regras específicas de arredondamento de um documento fiscal oficial.",
    ],
    fiscalValidity: { isNfe: false, authorized: false, taxAssessment: false, officialVnfCertified: false, taxEntitlementValidated: false },
  };
}
export function createFiscalSimulationExport(input: FiscalSimulationInput): FiscalSimulationExport { return { schema: "pln.fiscal-simulation.v1", documentType: "SIMULATION_NOT_NFE", simulation: simulateFiscalDocument(input) }; }
export function serializeFiscalSimulation(input: FiscalSimulationInput): string { return JSON.stringify(createFiscalSimulationExport(input), null, 2); }
