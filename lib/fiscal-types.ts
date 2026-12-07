export const FISCAL_STATES = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"] as const;
export type FiscalState = typeof FISCAL_STATES[number];
export interface FiscalCompany {
  id: string; cnpj: string; legalName: string; tradeName: string; state: FiscalState;
  active: boolean; revision: number; createdAt: string; updatedAt: string;
  readiness: "not_configured" | "certificate_stored";
  connection: { status: "not_configured"; provider: null; certificateConfigured: boolean; lastSyncAt: null };
}
export interface FiscalCompaniesResult { items: FiscalCompany[]; total: number }
export interface FiscalCompanyQuery { includeArchived?: boolean | string; q?: string; id?: string }
export type FiscalCompanyCommand =
  | { action: "create_company"; requestId: string; cnpj: string; legalName: string; tradeName?: string; state: FiscalState }
  | { action: "update_company"; requestId: string; id: string; expectedRevision: number; legalName?: string; tradeName?: string; state?: FiscalState; active?: boolean }
  | { action: "archive_company"; requestId: string; id: string; expectedRevision: number };
export interface FiscalCompanyCommandResult { company: FiscalCompany }
