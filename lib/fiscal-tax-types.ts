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
  };
  days: TaxDay[];
  issues: TaxDocumentIssue[];
};

export const TAX_MONTH_BATCH = 20;
