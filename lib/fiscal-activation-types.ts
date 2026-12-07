export const FISCAL_ACTIVATION_PROJECT_ID = "pln-erp---sp";
export const FISCAL_ACTIVATION_REGION = "southamerica-east1";
export const FISCAL_ACTIVATION_FUNCTION_NAME = "sefazHomologationStatus";
export const FISCAL_ACTIVATION_SECRET_NAME = "PLN_FISCAL_BRIDGE_KEY_V1";
export const FISCAL_ACTIVATION_EXPECTED_URL = `https://${FISCAL_ACTIVATION_REGION}-${FISCAL_ACTIVATION_PROJECT_ID}.cloudfunctions.net/${FISCAL_ACTIVATION_FUNCTION_NAME}`;
export const FISCAL_ACTIVATION_SCHEMA = "pln-fiscal-bootstrap-v2";
export const FISCAL_ACTIVATION_LIMITS = { envelopeBytes: 8192, requestBytes: 12288, plaintextBytes: 2048, publicPemBytes: 4096, privatePemBytes: 8192 } as const;

export type FiscalActivationHeader = {
  schema: typeof FISCAL_ACTIVATION_SCHEMA;
  siteId: typeof FISCAL_ACTIVATION_SITE_ID;
  ownerScope: string;
  projectId: typeof FISCAL_ACTIVATION_PROJECT_ID;
  region: typeof FISCAL_ACTIVATION_REGION;
  functionName: typeof FISCAL_ACTIVATION_FUNCTION_NAME;
  expectedUrl: typeof FISCAL_ACTIVATION_EXPECTED_URL;
  secretName: typeof FISCAL_ACTIVATION_SECRET_NAME;
  secretVersion: string;
  publicKeyFingerprintSha256: string;
  createdAt: string;
};
export type FiscalActivationEnvelope = FiscalActivationHeader & {
  encryption: { algorithm: "AES-256-GCM"; keyWrapping: "RSA-OAEP-SHA256"; iv: string; tag: string; wrappedKey: string; ciphertext: string };
};
export type FiscalActivationSource = "environment" | "encrypted_file" | "none";
export type FiscalActivationWorkspace = {
  projectId: typeof FISCAL_ACTIVATION_PROJECT_ID;
  region: typeof FISCAL_ACTIVATION_REGION;
  available: boolean;
  configured: boolean;
  source: FiscalActivationSource;
  revision: number;
  publicKeyFingerprintSha256: string | null;
  updatedAt: string | null;
  warning: string;
};
export type FiscalActivationCommand = {
  action: "activate";
  companyId: string;
  expectedCompanyRevision: number;
  expectedActivationRevision: number;
  activation: FiscalActivationEnvelope;
};
import { SEFAZ_SITE_ID } from "./fiscal-sefaz-types";

export const FISCAL_ACTIVATION_SITE_ID = SEFAZ_SITE_ID;
