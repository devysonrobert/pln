/** Independent operational ledger. Values are integer BRL cents; dates are YYYY-MM-DD. */
export const FINANCE_LIMITS = { xmlBytes: 1_048_576, installments: 100, pageSize: 50, maximumPageSize: 100 } as const;
export type FinanceDirection = "payable" | "receivable";
export type FinanceTitleStatus = "open" | "partial" | "settled" | "canceled";
export type FinanceDocumentStatus = "draft" | "confirmed";
export interface FinanceInstallment { number: string; dueOn: string | null; amountCents: number }
export interface FinanceTitle {
  id: string; direction: FinanceDirection; counterpartyName: string; counterpartyCnpj: string; economicGroup: string;
  companyCnpj: string; dueOn: string; amountCents: number; settledCents: number; balanceCents: number;
  status: FinanceTitleStatus; source: "manual" | "imported_xml"; documentId: string | null; installmentNumber: string;
  notes: string; revision: number; createdAt: string; updatedAt: string;
}
export interface FinanceDocument {
  id: string; nfKey: string; number: string; series: string; companyCnpj: string; companyName: string;
  counterpartyName: string; counterpartyCnpj: string; economicGroup: string; direction: FinanceDirection;
  issuedOn: string; totalCents: number; status: FinanceDocumentStatus; source: "imported_xml";
  installments: FinanceInstallment[]; warnings: string[]; revision: number; createdAt: string; updatedAt: string;
  authorization: { protocol: string; authorizedAt: string; statusCode: string };
  verification: { signatureVerified: false; sefazConsulted: false; currentStatusVerified: false };
  autoCreatedTitles: boolean; titleCount: number; notes: string;
  /** Original amount scheduled in ledger titles; never implies payment. Drafts have zero. */
  scheduledCents: number; unscheduledCents: number;
}
export interface FinancePage<T> { items: T[]; total: number; page: number; pageSize: number }
export interface FinanceSummary {
  direction: FinanceDirection | "all"; month: string; asOfDate: string;
  titleCount: number; openCount: number; partialCount: number; settledCount: number; canceledCount: number;
  amountCents: number; openCents: number; overdueCents: number; settledCents: number; canceledCents: number;
}
export interface FinanceQuery {
  section?: "titles" | "documents" | "summary"; direction?: FinanceDirection; companyCnpj?: string; q?: string; month?: string;
  status?: FinanceTitleStatus | FinanceDocumentStatus | "all" | "outstanding";
  page?: number | string; pageSize?: number | string; id?: string; asOfDate?: string;
}
export type FinanceCommand =
  | { action: "create_title"; requestId: string; direction: FinanceDirection; counterpartyName: string; counterpartyCnpj?: string; companyCnpj?: string; economicGroup?: string; dueOn: string; amountCents: number; notes?: string }
  | { action: "settle_title"; requestId: string; id: string; expectedRevision: number; amountCents: number; settledOn: string; notes?: string }
  | { action: "cancel_title"; requestId: string; id: string; expectedRevision: number; reason: string }
  | { action: "import_xml"; requestId: string; xml: string; companyCnpj: string; direction: FinanceDirection }
  | { action: "confirm_document"; requestId: string; id: string; expectedRevision: number; installments: FinanceInstallment[]; economicGroup?: string; notes?: string; acknowledgeDifference?: boolean };
export type FinanceCommandResult = { title: FinanceTitle } | { document: FinanceDocument };
