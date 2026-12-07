/** Local, non-fiscal simulation. No value here represents an authorized NF-e or tax assessment. */
export const FISCAL_SIMULATION_TAX_CODES = ["icms", "ipi", "pis", "cofins", "icms_st", "fcp", "fcp_st", "fcp_destination", "difal", "ibs_uf", "ibs_municipal", "cbs"] as const;
export type FiscalSimulationTaxCode = typeof FISCAL_SIMULATION_TAX_CODES[number];
export const FISCAL_SIMULATION_TAX_LABELS: Record<FiscalSimulationTaxCode, string> = {
  icms: "ICMS", ipi: "IPI", pis: "PIS", cofins: "COFINS", icms_st: "ICMS-ST", fcp: "FCP", fcp_st: "FCP-ST", fcp_destination: "FCP destino", difal: "DIFAL · diferença efetiva informada", ibs_uf: "IBS estadual", ibs_municipal: "IBS municipal", cbs: "CBS",
};
export const FISCAL_SIMULATION_LIMITS = { items: 200, quantityDecimalPlaces: 3, rateDecimalPlaces: 4 } as const;
export interface FiscalSimulationCompany {
  cnpj?: string; legalName: string; state?: string;
  /** Declared by the user. CRT 3 alone does not establish a Lucro Real tax regime. */
  crt: 3; taxRegime: "lucro_real";
}
export interface FiscalSimulationItem {
  id: string; name: string; reference?: string;
  /** Decimal text, with dot or comma, at most three decimal places; no thousands separator. */
  quantity: string; unitPriceCents: number; discountCents?: number;
  ncm?: string; cfop?: string; cest?: string; originCode?: string;
  icmsCst?: string; ipiCst?: string; ipiEnquadramento?: string; pisCst?: string; cofinsCst?: string; ibsCbsCst?: string; cClassTrib?: string;
}
export interface FiscalSimulationTaxInput {
  code: FiscalSimulationTaxCode;
  /** Omit both base and rate for an unconfigured tax. Zero is an explicit input, not a default. */
  baseCents?: number | null;
  ratePercent?: string | null;
}
export interface FiscalSimulationInput {
  direction: "incoming" | "outgoing";
  company: FiscalSimulationCompany;
  counterpartyName?: string; label?: string;
  context?: FiscalSimulationContext;
  items: FiscalSimulationItem[];
  /** Additional document discount, separate from each item's discount. */
  discountCents?: number; freightCents?: number; insuranceCents?: number; otherExpensesCents?: number;
  /** Manual independent bases/rates, never inferred from NCM, CFOP, CRT or document totals. */
  taxes: FiscalSimulationTaxInput[];
}
export interface FiscalSimulationContext {
  operationDate?: string; originState?: string; destinationState?: string;
  originMunicipalityCode?: string; destinationMunicipalityCode?: string;
  purpose?: string; natureOfOperation?: string; finalConsumer?: boolean | null;
  taxpayerStatus?: "taxpayer" | "exempt" | "non_taxpayer" | "unknown";
  commercialClassificationConfirmed?: boolean;
}
export interface FiscalSimulationItemResult extends FiscalSimulationItem { grossCents: number; netCents: number; discountCents: number }
export interface FiscalSimulationTaxResult {
  code: FiscalSimulationTaxCode; label: string; configured: boolean;
  baseCents: number | null; ratePercent: string | null; amountCents: number | null;
}
export interface FiscalSimulationResult {
  input: FiscalSimulationInput;
  items: FiscalSimulationItemResult[];
  taxes: FiscalSimulationTaxResult[];
  totals: {
    itemsGrossCents: number; itemDiscountCents: number; itemsNetCents: number;
    documentDiscountCents: number; freightCents: number; insuranceCents: number; otherExpensesCents: number;
    basicDocumentCents: number;
    /** Informational sum only; includes no credit/debit determination and is never added to the total. */
    informationalTaxCents: number; configuredTaxCount: number; unconfiguredTaxCount: number;
  };
  disclosures: string[];
  fiscalValidity: { isNfe: false; authorized: false; taxAssessment: false; officialVnfCertified: false; taxEntitlementValidated: false };
}
export interface FiscalSimulationIssue { path: string; message: string }
export interface FiscalSimulationExport {
  schema: "pln.fiscal-simulation.v1";
  documentType: "SIMULATION_NOT_NFE";
  simulation: FiscalSimulationResult;
}
