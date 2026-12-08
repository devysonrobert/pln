import type { DfeNoteSummary } from "./fiscal-dfe-protocol";

/** Consent text version shown next to the checkbox; a request without it is refused. */
export const DFE_CONSENT = "cofre-dfe-homologacao-v1";

export type DfeBlock = "COMPANY_INACTIVE" | "CERTIFICATE_UNAVAILABLE" | "BRIDGE_UNAVAILABLE" | "WAIT";
export type DfeStatus = {
  environment: "homologation";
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
export type DfeRunResult = { requestId: string; state: "completed" | "unconfirmed" | "not_sent"; outcome: string; message: string; status: string | null; stored: number; nextAllowedAt: number };
