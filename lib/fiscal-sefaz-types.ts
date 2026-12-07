import type { FiscalCompany } from "./fiscal-types";
import type { FiscalCertificateMetadata } from "./fiscal-certificate-types";

export const SEFAZ_SITE_ID = "appgprj_6af209a2f3d48191b9c98a6be196e4ae";
export const SEFAZ_CONNECTION_VERSION = "sp-status-homologation-v1";
export const SEFAZ_CONSENT_VERSION = "sefaz-status-v1";
export const SEFAZ_CONSENT_TEXT = "Autorizo o uso do certificado desta empresa pelo serviço fiscal da PLN no Firebase para consultar a disponibilidade da SEFAZ-SP em homologação. Esta consulta não emite notas nem registra eventos fiscais.";
export const SEFAZ_STATUS_ENDPOINT = "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx";
export const SEFAZ_STATUS_ACTION = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF";
export const SEFAZ_COOLDOWN_MS = 180_000;
export const SEFAZ_BRIDGE_REQUEST_TTL_MS = 90_000;

export type SefazOutcome = "available" | "unavailable" | "rejected" | "transport_error" | "protocol_error" | "certificate_error" | "indeterminate";
export interface SefazStatusResult {
  outcome: SefazOutcome;
  code: string;
  message: string;
  cStat: string | null;
  xMotivo: string | null;
  tpAmb: "2" | null;
  cUF: "35" | null;
  verAplic: string | null;
  receivedAt: string;
  sefazTimestamp: string | null;
  durationMs: number;
}
export interface SefazBridgeContext {
  siteId: typeof SEFAZ_SITE_ID;
  ownerScope: string;
  companyId: string;
  companyCnpj: string;
  companyRevision: number;
  certificateId: string;
  certificateFingerprint: string;
  environment: "homologation";
  authorizer: "SP";
  model: "55";
  operation: "status_service";
  configurationVersion: typeof SEFAZ_CONNECTION_VERSION;
}
export interface SefazBridgeEnvelope {
  version: 1;
  keyId: "v1";
  direction: "request" | "response";
  requestId: string;
  issuedAt: number;
  expiresAt: number;
  context: SefazBridgeContext;
  iv: string;
  ciphertext: string;
}
export interface SefazBridgeSecret { pfxBase64: string; password: string }
export interface FiscalSefazCheck {
  id: string;
  requestId: string;
  companyId: string;
  companyRevision: number;
  certificateId: string;
  certificateFingerprint: string;
  state: "processing" | "completed" | "indeterminate";
  isCurrent: boolean;
  createdAt: string;
  completedAt: string | null;
  nextCheckAt: string;
  result: SefazStatusResult | null;
}
export interface FiscalSefazWorkspace {
  company: FiscalCompany;
  certificate: FiscalCertificateMetadata | null;
  connector: {
    provider: "firebase";
    configured: boolean;
    reason: "ready" | "service_not_activated" | "invalid_configuration";
  };
  configuration: { environment: "homologation"; authorizer: "SP"; model: "55"; operation: "status_service"; endpoint: typeof SEFAZ_STATUS_ENDPOINT; version: typeof SEFAZ_CONNECTION_VERSION };
  status: "company_archived" | "unsupported_state" | "certificate_missing" | "certificate_invalid" | "awaiting_connector" | "ready_to_test" | "processing" | "verified" | "unavailable" | "failed" | "stale";
  authorizationEnabled: false;
  registrationStatus: "not_checked";
  lastCheck: FiscalSefazCheck | null;
  history: FiscalSefazCheck[];
  nextCheckAt: string | null;
  consentVersion: typeof SEFAZ_CONSENT_VERSION;
  consentText: typeof SEFAZ_CONSENT_TEXT;
  attempt?: FiscalSefazCheck | null;
}
export interface FiscalSefazTestCommand {
  action: "test_status";
  companyId: string;
  expectedRevision: number;
  expectedCertificateId: string;
  requestId: string;
  consentVersion: typeof SEFAZ_CONSENT_VERSION;
  consentAcknowledged: true;
}
