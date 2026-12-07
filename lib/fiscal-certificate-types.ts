export const FISCAL_CERTIFICATE_LIMITS = { fileBytes: 128 * 1024, multipartBytes: 196 * 1024, passwordCharacters: 256, validationsPerMinute: 5 } as const;
export const FISCAL_CERTIFICATE_CONSENT_VERSION = "a1-vault-v1";
export const FISCAL_CERTIFICATE_CONSENT_TEXT = "Confirmo autorização para armazenar este certificado e utilizá-lo nas operações fiscais que eu confirmar neste sistema.";
export interface FiscalCertificateValidation {
  certificateCnpj: string; subject: string; issuer: string; serialNumber: string; fingerprintSha256: string;
  validFrom: string; validTo: string; keyAlgorithm: "RSA"; keyBits: number; keyPairVerified: true;
  chainTrust: "not_checked"; revocationStatus: "not_checked"; sefazConnected: false;
}
export type FiscalCertificateStatus = "active" | "replaced" | "unlinked";
export interface FiscalCertificateMetadata extends FiscalCertificateValidation {
  id: string; companyId: string; companyCnpj: string; status: FiscalCertificateStatus;
  createdAt: string; updatedAt: string; unlinkedAt: string | null;
  validityStatus: "within_dates" | "expired" | "not_yet_valid";
  storage: "encrypted"; validationScope: "local_checks_only";
}
export interface FiscalCertificateWorkspace {
  companyId: string; companyRevision: number; vaultAvailable: boolean;
  certificate: FiscalCertificateMetadata | null; history: FiscalCertificateMetadata[];
  consentVersion: string; consentText: string;
  attempt?: { requestId: string; action: "upload" | "unlink"; status: "processing" | "completed" | "failed"; certificateId: string; isCurrent: boolean } | null;
}
export interface FiscalCertificateUpload {
  companyId: string; expectedRevision: number; requestId: string; file: File; password: string;
  consentVersion: string; consentAcknowledged: boolean;
}
export interface FiscalCertificateUnlink {
  action: "unlink_certificate"; companyId: string; certificateId: string; expectedRevision: number; requestId: string;
}
export interface FiscalCertificateMutationResult {
  company: import("./fiscal-types").FiscalCompany;
  certificate: FiscalCertificateMetadata | null;
  vaultAvailable: boolean;
}
