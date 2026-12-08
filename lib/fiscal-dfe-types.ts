import type { DfeNoteSummary } from "./fiscal-dfe-protocol";

export type DfeEnvironment = "homologation" | "production";
export const DFE_ENVIRONMENTS: readonly DfeEnvironment[] = ["homologation", "production"];
/** Consent text version shown next to the checkbox, one per environment; a request without the matching one is refused. */
export const DFE_CONSENTS: Record<DfeEnvironment, string> = { homologation: "cofre-dfe-homologacao-v1", production: "cofre-dfe-producao-v1" };
/** Kept for the homologation panel and older callers. */
export const DFE_CONSENT = DFE_CONSENTS.homologation;
export const isDfeEnvironment = (value: unknown): value is DfeEnvironment => value === "homologation" || value === "production";

export type DfeBlock = "COMPANY_INACTIVE" | "CERTIFICATE_UNAVAILABLE" | "BRIDGE_UNAVAILABLE" | "WAIT";
export type DfeStatus = {
  environment: DfeEnvironment;
  ready: boolean;
  block: DfeBlock | null;
  lastNsu: string;
  maxNsu: string;
  nextAllowedAt: number;
  /** True while the NT 1-hour wait for this CNPJ is still running (computed on the server). */
  waiting: boolean;
  lastStatus: string;
  lastMessage: string;
  documents: number;
  complete: number;
};
export type DfeListItem = Omit<DfeNoteSummary, "complete"> & { nsu: string; schema: string; complete: boolean; createdAt: string };
export type DfeRunResult = {
  requestId: string; state: "completed" | "unconfirmed" | "not_sent"; outcome: string; message: string; status: string | null; stored: number; nextAllowedAt: number;
  /** NSU position after this batch and the highest NSU SEFAZ reported; equal means nothing left to read now. */
  lastNsu: string; maxNsu: string;
  /** Production only: complete XMLs (procNFe and events) copied into the Cofre de Notas, which feeds the monthly taxes. */
  vaultStored: number;
};
