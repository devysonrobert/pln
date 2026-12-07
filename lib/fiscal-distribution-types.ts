export const DISTRIBUTION_OPERATION = "cofre_distribution_v1";
export const DISTRIBUTION_CONSENT = "cofre-distribuicao-hml-v1";
export const PREFLIGHT_OPERATION = "cofre_distribution_preflight_v1";

export const readinessMessages = {
  READY: "Consulta disponível.",
  COMPANY_INACTIVE: "A consulta exige uma empresa ativa de São Paulo.",
  CERTIFICATE_UNAVAILABLE: "Confira o A1 vigente no cadastro desta empresa.",
  RELAY_UNAVAILABLE: "A ponte fiscal de homologação não confirmou que atende à distribuição.",
  DISTRIBUTION_DISABLED: "A distribuição de documentos está desativada na ponte de homologação.",
  CURSOR_NOT_INITIALIZED: "A posição inicial da distribuição deste CNPJ ainda precisa ser confirmada.",
  CURSOR_SCOPE_MISMATCH: "A posição de distribuição pertence a outro titular.",
  CURSOR_INVALID: "A posição registrada para este CNPJ precisa de conferência.",
  PENDING_RECONCILIATION: "O resultado da tentativa anterior precisa ser reconciliado.",
  CURSOR_BUSY: "Há uma consulta em andamento para este CNPJ.",
  COOLDOWN: "Aguarde o horário liberado para este CNPJ.",
} as const;
export type Readiness = { ready: boolean; code: keyof typeof readinessMessages; notBefore: number | null };
export type DistributedRecord = { nsu: string; kind: "invoice"|"summary"|"event"|"event_summary"; key: string;
  number: string; issuerCnpj: string; role: "issuer"|"recipient"|"interested"; issuedOn: string|null; issuerName:string|null; eventType:string|null; eventOn:string|null };
export type DistributionResult = { state: "stored"|"empty"|"rate_limited"|"rejected"; status:string; cursor:string; notBefore:number; documents:DistributedRecord[]; documentCount:number };
export type Receipt = { requestId:string; at:string; state:"processing"|"concluded"|"unconfirmed"|"not_sent"; result?:DistributionResult; reason?:string };
