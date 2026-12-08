/** Shared (client-safe) types of the Cofre de Notas. */
export type VaultSource = "sieg" | "upload" | "dfe";
export type VaultType = "nfe" | "nfce" | "cte" | "nfse";
export type VaultFilters = { from: string; to: string; type?: VaultType; flow?: "entrada" | "saida"; status?: "authorized" | "cancelled"; q: string; page: number };
export type VaultCompanyRef = { id: string; cnpj: string; name: string };
export type VaultItem = {
  id: string; type: VaultType; key: string; number: string; series: string; issuedAt: string; issuedOn: string;
  environment: "production" | "homologation"; flow: "entrada" | "saida"; issuerDoc: string; issuerName: string;
  recipientDoc: string; recipientName: string; takerDoc: string; takerName: string; totalCents: number | null;
  status: "authorized" | "cancelled"; cancelledAt: string | null; source: VaultSource; createdAt: string;
};
export type VaultListResult = { company: VaultCompanyRef; items: VaultItem[]; total: number; page: number; pageSize: number };
export type VaultBucket = { documents: number; totalCents: number; withoutValue: number };
export type VaultRun = { id: string; source: VaultSource; startedAt: string; finishedAt: string | null; state: "running" | "ok" | "partial" | "error"; received: number; stored: number; duplicates: number; rejected: number; message: string };
export type VaultOverview = {
  company: VaultCompanyRef; from: string; to: string;
  byType: Record<VaultType, { authorized: VaultBucket; cancelled: VaultBucket; entrada: VaultBucket; saida: VaultBucket }>;
  runs: VaultRun[]; lastStoredAt: string | null; storedDocuments: number;
};
export type VaultIngestSummary = { runId: string; received: number; stored: number; duplicates: number; events: number; rejected: { name: string; reason: string }[] };
export const VAULT_TYPE_LABEL: Record<VaultType, string> = { nfe: "NF-e", nfce: "NFC-e", cte: "CT-e", nfse: "NFS-e" };
