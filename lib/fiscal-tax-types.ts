import type { CreditEstimate, CreditRule } from "./fiscal-tax-credit";

export type TaxFlowTotals = {
  documents: number;
  productsCents: number;
  invoiceCents: number;
  icmsBaseCents: number;
  icmsCents: number;
  icmsStCents: number;
  fcpCents: number;
  fcpStCents: number;
  ipiCents: number;
  ipiDevolCents: number;
  pisCents: number;
  cofinsCents: number;
};
export type TaxDay = { date: string; saida: TaxFlowTotals; entrada: TaxFlowTotals };
export type TaxDocumentIssue = { documentId: string; number: string; series: string; issuedOn: string; counterpartyName: string; errorCode: string };

/** Values read from XMLs (`fromXml`) and arithmetic over them (`estimate`) are kept apart on purpose. */
export type TaxMonthResult = {
  companyCnpj: string;
  month: string;
  generatedAt: string;
  lastImportAt: string | null;
  coverage: {
    documents: number;
    extracted: number;
    failed: number;
    pending: number;
    returns: { saida: number; entrada: number };
    adjustments: { saida: number; entrada: number };
  };
  fromXml: { saida: TaxFlowTotals; entrada: TaxFlowTotals };
  estimate: {
    icmsBalanceCents: number;
    ipiBalanceCents: number;
    /** Destacado nas saídas − crédito estimado sobre insumos. */
    pisBalanceCents: number;
    cofinsBalanceCents: number;
  };
  days: TaxDay[];
  issues: TaxDocumentIssue[];
  /** Estimate built from the company's own input criterion; never read from the XML. */
  inputCredit: CreditEstimate & { rules: CreditRule[] };
};
export type TaxCreditRuleCommand = { action: "set_credit_rule"; companyCnpj: string; kind: string; value: string; category: string | null };

export const TAX_MONTH_BATCH = 20;
