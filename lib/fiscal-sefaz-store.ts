import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { getFiscalCompany } from "./fiscal-store";
import { getFiscalCertificateWorkspace } from "./fiscal-certificate-store";
import { resolveFiscalActivationConnector } from "./fiscal-activation-store";
import { decryptFiscalCertificate, FISCAL_PKCS12_CRYPTO_LIMITS } from "./fiscal-certificate-crypto";
import { openSefazResponse, sealSefazRequest, validateSefazStatusResult } from "./fiscal-sefaz-protocol";
import {
  SEFAZ_CONNECTION_VERSION, SEFAZ_CONSENT_TEXT, SEFAZ_CONSENT_VERSION, SEFAZ_COOLDOWN_MS,
  SEFAZ_SITE_ID, SEFAZ_STATUS_ENDPOINT,
  type FiscalSefazCheck, type FiscalSefazTestCommand, type FiscalSefazWorkspace,
  type SefazBridgeContext, type SefazStatusResult,
} from "./fiscal-sefaz-types";

const encoder = new TextEncoder();
const uuid = () => crypto.randomUUID();
const iso = (time = Date.now()) => new Date(time).toISOString();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHECK_DEADLINE_MS = 75_000;
const BRIDGE_TIMEOUT_MS = 50_000;
const RESPONSE_LIMIT = 32 * 1024;
function db(): D1Database { if (!env.DB) throw new CatalogError("A conexão fiscal está temporariamente indisponível.", 503); return env.DB; }
async function hash(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), n => n.toString(16).padStart(2, "0")).join("");
}
function text(value: unknown, label: string, max = 128): string {
  if (typeof value !== "string" || !value.length || value !== value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new CatalogError(`Informe ${label} válido.`);
  return value;
}
function keyValid(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
  try { const raw = atob(value); return raw.length === 32 && btoa(raw) === value; } catch { return false; }
}
type Connector = { ready: boolean; reason: FiscalSefazWorkspace["connector"]["reason"]; url: string; key: string; fingerprint: string };
async function connector(owner: string): Promise<Connector> {
  const resolved = await resolveFiscalActivationConnector(owner);
  const unavailable = (reason: Connector["reason"]): Connector => ({ ready: false, reason, url: "", key: "", fingerprint: "unconfigured" });
  if (!resolved.ready) return unavailable(resolved.reason);
  const fingerprint = await hash(JSON.stringify(["PLN-SEFAZ-CONNECTOR", SEFAZ_CONNECTION_VERSION, resolved.url, await hash(resolved.key)]));
  return { ready: true, reason: "ready", url: resolved.url, key: resolved.key, fingerprint };
}
type CheckRow = {
  id: string; ownerId: string; requestId: string; companyId: string; companyRevision: number;
  certificateId: string; certificateFingerprint: string; connectorFingerprint: string; configurationVersion: string;
  payloadHash: string; writeToken: string; state: "processing" | "completed"; resultJson: string | null;
  consentVersion: string; createdAt: string; deadlineAt: string; nextCheckAt: string; completedAt: string | null;
};
const columns = "id,owner_id AS ownerId,request_id AS requestId,company_id AS companyId,company_revision AS companyRevision,certificate_id AS certificateId,certificate_fingerprint AS certificateFingerprint,connector_fingerprint AS connectorFingerprint,configuration_version AS configurationVersion,payload_hash AS payloadHash,write_token AS writeToken,state,result_json AS resultJson,consent_version AS consentVersion,created_at AS createdAt,deadline_at AS deadlineAt,next_check_at AS nextCheckAt,completed_at AS completedAt";
async function requestRecord(owner: string, requestId: string): Promise<CheckRow | null> {
  return db().prepare(`SELECT ${columns} FROM fiscal_sefaz_checks WHERE owner_id=? AND request_id=?`).bind(owner, requestId).first<CheckRow>();
}
function localFailure(code: string, message: string, outcome: SefazStatusResult["outcome"] = "transport_error", durationMs = 0): SefazStatusResult {
  return { outcome, code, message, cStat: null, xMotivo: null, tpAmb: null, cUF: null, verAplic: null, receivedAt: iso(), sefazTimestamp: null, durationMs: Math.min(120_000, Math.max(0, Math.round(durationMs))) };
}
function currentCertificate(workspace: FiscalSefazWorkspace): boolean {
  return !!workspace.certificate && workspace.certificate.status === "active" && workspace.certificate.validityStatus === "within_dates";
}
function publicCheck(row: CheckRow, workspace: FiscalSefazWorkspace, connection: Connector): FiscalSefazCheck {
  let result: SefazStatusResult | null = null;
  if (row.resultJson) {
    try { result = validateSefazStatusResult(JSON.parse(row.resultJson)); }
    catch { result = localFailure("RESULT_INVALID", "O resultado desta consulta não pôde ser conferido.", "indeterminate"); }
  }
  const expired = row.state === "processing" && Date.parse(row.deadlineAt) <= Date.now();
  if (expired) result = localFailure("RESULT_NOT_RECORDED", "O retorno desta tentativa não foi confirmado. Aguarde o intervalo indicado antes de realizar uma nova consulta.", "indeterminate");
  return {
    id: row.id, requestId: row.requestId, companyId: row.companyId, companyRevision: row.companyRevision,
    certificateId: row.certificateId, certificateFingerprint: row.certificateFingerprint,
    state: expired ? "indeterminate" : row.state,
    isCurrent: workspace.company.active && workspace.company.state === "SP" && currentCertificate(workspace) &&
      row.companyRevision === workspace.company.revision && row.certificateId === workspace.certificate?.id &&
      row.certificateFingerprint === workspace.certificate?.fingerprintSha256 &&
      row.connectorFingerprint === connection.fingerprint && row.configurationVersion === SEFAZ_CONNECTION_VERSION,
    createdAt: row.createdAt, completedAt: row.completedAt, nextCheckAt: row.nextCheckAt, result,
  };
}

export async function getFiscalSefazWorkspace(owner: string, companyIdRaw: unknown, requestIdRaw?: unknown): Promise<FiscalSefazWorkspace> {
  const companyId = text(companyIdRaw, "empresa");
  // Authorize the company before reading any connection history or certificate metadata.
  const company = await getFiscalCompany(owner, companyId);
  const [certificates, connection, rows] = await Promise.all([
    getFiscalCertificateWorkspace(owner, companyId), connector(owner),
    db().prepare(`SELECT ${columns} FROM fiscal_sefaz_checks WHERE owner_id=? AND company_id=? ORDER BY created_at DESC,id DESC LIMIT 20`).bind(owner, companyId).all<CheckRow>(),
  ]);
  const workspace: FiscalSefazWorkspace = {
    company, certificate: certificates.certificate,
    connector: { provider: "firebase", configured: connection.ready, reason: connection.reason },
    configuration: { environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", endpoint: SEFAZ_STATUS_ENDPOINT, version: SEFAZ_CONNECTION_VERSION },
    status: "ready_to_test", authorizationEnabled: false, registrationStatus: "not_checked",
    lastCheck: null, history: [], nextCheckAt: null, consentVersion: SEFAZ_CONSENT_VERSION, consentText: SEFAZ_CONSENT_TEXT,
  };
  workspace.history = rows.results.map(row => publicCheck(row, workspace, connection));
  workspace.lastCheck = workspace.history[0] ?? null;
  workspace.nextCheckAt = workspace.lastCheck && Date.parse(workspace.lastCheck.nextCheckAt) > Date.now() ? workspace.lastCheck.nextCheckAt : null;
  if (requestIdRaw !== undefined) {
    const requestId = text(requestIdRaw, "tentativa");
    if (!UUID.test(requestId)) throw new CatalogError("Identificador da tentativa inválido.");
    const record = await requestRecord(owner, requestId);
    workspace.attempt = record?.companyId === companyId ? publicCheck(record, workspace, connection) : null;
  }
  if (!company.active) workspace.status = "company_archived";
  else if (company.state !== "SP") workspace.status = "unsupported_state";
  else if (!workspace.certificate) workspace.status = "certificate_missing";
  else if (!currentCertificate(workspace) || !certificates.vaultAvailable) workspace.status = "certificate_invalid";
  else if (!connection.ready) workspace.status = "awaiting_connector";
  else if (workspace.lastCheck) {
    const last = workspace.lastCheck;
    if (!last.isCurrent) workspace.status = "stale";
    else if (last.state === "processing") workspace.status = "processing";
    else if (last.result?.outcome === "available") workspace.status = "verified";
    else if (last.result?.outcome === "unavailable") workspace.status = "unavailable";
    else workspace.status = "failed";
  }
  return workspace;
}

function command(raw: unknown): FiscalSefazTestCommand {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CatalogError("Informe a empresa para consultar a SEFAZ.");
  const input = raw as Record<string, unknown>;
  const allowed = ["action", "companyId", "expectedRevision", "expectedCertificateId", "requestId", "consentVersion", "consentAcknowledged"];
  if (Object.keys(input).length !== allowed.length || Object.keys(input).some(key => !allowed.includes(key))) throw new CatalogError("A consulta recebe somente a identificação da empresa e a autorização de uso. Não envie certificado, senha, endereço ou XML.");
  if (input.action !== "test_status") throw new CatalogError("Esta conexão permite apenas consultar o status em homologação.");
  if (input.consentVersion !== SEFAZ_CONSENT_VERSION || input.consentAcknowledged !== true) throw new CatalogError("Confirme a autorização de uso do certificado para esta consulta.");
  const companyId = text(input.companyId, "empresa"), expectedCertificateId = text(input.expectedCertificateId, "certificado"), requestId = text(input.requestId, "tentativa");
  if (!UUID.test(requestId)) throw new CatalogError("Identificador da tentativa inválido.");
  if (typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw new CatalogError("Atualize os dados da empresa antes de continuar.");
  return { action: "test_status", companyId, expectedCertificateId, requestId, expectedRevision: input.expectedRevision, consentVersion: SEFAZ_CONSENT_VERSION, consentAcknowledged: true };
}
function assertSameRequest(row: CheckRow, input: FiscalSefazTestCommand, payloadHash: string): void {
  if (row.companyId !== input.companyId || row.payloadHash !== payloadHash) throw new CatalogError("Esta tentativa pertence a outros dados. Atualize o painel antes de iniciar uma nova consulta.", 409);
}
export async function readBounded(stream: ReadableStream<Uint8Array> | null, maximum: number): Promise<Uint8Array> {
  if (!stream) throw new Error("Missing bounded response");
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      total += part.value.byteLength;
      if (total > maximum) { await reader.cancel().catch(() => {}); throw new Error("Response exceeds limit"); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}
type ActiveSecretRow = { id: string; objectKey: string; cipherSha256: string; metadataJson: string };
export async function exactActiveCertificate(owner: string, input: Pick<FiscalSefazTestCommand,"companyId"|"expectedCertificateId"|"expectedRevision">): Promise<ActiveSecretRow | null> {
  return db().prepare("SELECT fc.id,fc.object_key AS objectKey,fc.cipher_sha256 AS cipherSha256,fc.metadata_json AS metadataJson FROM fiscal_certificates fc JOIN fiscal_companies c ON c.owner_id=fc.owner_id AND c.id=fc.company_id WHERE fc.owner_id=? AND fc.company_id=? AND fc.id=? AND fc.status='active' AND fc.storage_status='stored' AND c.active=1 AND c.state='SP' AND c.revision=? AND c.cnpj=fc.company_cnpj")
    .bind(owner, input.companyId, input.expectedCertificateId, input.expectedRevision).first<ActiveSecretRow>();
}

/** Status only. Secrets are released to the fixed server adapter after the durable claim. */
export async function testFiscalSefazStatus(owner: string, raw: unknown): Promise<FiscalSefazWorkspace> {
  const input = command(raw), workspace = await getFiscalSefazWorkspace(owner, input.companyId);
  const payloadHash = await hash(JSON.stringify(input));
  const previous = await requestRecord(owner, input.requestId);
  if (previous) { assertSameRequest(previous, input, payloadHash); return getFiscalSefazWorkspace(owner, input.companyId, input.requestId); }
  if (!workspace.company.active) throw new CatalogError("Reative a empresa antes de consultar a SEFAZ.", 409);
  if (workspace.company.state !== "SP") throw new CatalogError("Esta etapa de homologação está disponível para empresas de São Paulo.", 409);
  if (workspace.company.revision !== input.expectedRevision || workspace.certificate?.id !== input.expectedCertificateId) throw new CatalogError("A empresa ou o certificado mudou. Atualize o painel antes de continuar.", 409);
  if (!currentCertificate(workspace)) throw new CatalogError("Vincule um certificado vigente desta empresa para consultar a SEFAZ.", 409);
  const connection = await connector(owner);
  if (!connection.ready) throw new CatalogError("O serviço fiscal no Firebase ainda precisa ser ativado. Seu certificado permanece vinculado ao cofre.", 503);
  if (!env.BUCKET || !keyValid(env.PLN_FISCAL_VAULT_KEY_V1)) throw new CatalogError("O cofre está indisponível para esta consulta. Tente novamente após a configuração do serviço.", 503);
  const currentTime = Date.now(), id = uuid(), token = uuid(), certificate = workspace.certificate!;
  const values = [id, owner, input.requestId, input.companyId, input.expectedRevision, input.expectedCertificateId, certificate.fingerprintSha256, connection.fingerprint, SEFAZ_CONNECTION_VERSION, payloadHash, token, SEFAZ_CONSENT_VERSION, iso(currentTime), iso(currentTime + CHECK_DEADLINE_MS), iso(currentTime + SEFAZ_COOLDOWN_MS)];
  // One atomic INSERT performs the revision, active-certificate and company cooldown checks.
  let inserted = false;
  try {
    const result = await db().prepare(`INSERT INTO fiscal_sefaz_checks(id,owner_id,request_id,company_id,company_revision,certificate_id,certificate_fingerprint,connector_fingerprint,configuration_version,payload_hash,write_token,state,result_json,consent_version,created_at,deadline_at,next_check_at,completed_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,'processing',NULL,?,?,?,?,NULL
      FROM fiscal_companies c WHERE c.owner_id=? AND c.id=? AND c.active=1 AND c.state='SP' AND c.revision=?
      AND EXISTS(SELECT 1 FROM fiscal_certificates fc WHERE fc.owner_id=c.owner_id AND fc.company_id=c.id AND fc.id=? AND fc.company_cnpj=c.cnpj AND fc.status='active' AND fc.storage_status='stored')
      AND NOT EXISTS(SELECT 1 FROM fiscal_sefaz_checks s WHERE s.owner_id=c.owner_id AND s.company_id=c.id AND s.next_check_at>?)
      ON CONFLICT(owner_id,request_id) DO NOTHING`).bind(...values, owner, input.companyId, input.expectedRevision, input.expectedCertificateId, iso(currentTime)).run();
    inserted = result.meta.changes === 1;
  } catch {
    // A lost D1 response does not mean the claim failed. Only this token may continue.
    const committed = await requestRecord(owner, input.requestId);
    if (!committed) throw new CatalogError("Não foi possível confirmar o início da consulta. Atualize o status da tentativa.", 503);
    assertSameRequest(committed, input, payloadHash);
    inserted = committed.writeToken === token && committed.state === "processing";
  }
  const claimed = await requestRecord(owner, input.requestId);
  if (!claimed) throw new CatalogError("Aguarde o intervalo de três minutos entre consultas ou atualize a empresa e o certificado.", 409);
  assertSameRequest(claimed, input, payloadHash);
  if (!inserted || claimed.writeToken !== token) return getFiscalSefazWorkspace(owner, input.companyId, input.requestId);

  let result: SefazStatusResult;
  const started = performance.now();
  let secret: Awaited<ReturnType<typeof decryptFiscalCertificate>> | undefined;
  let stage: "prepare" | "send" | "response" = "prepare";
  let requestSecret: { pfxBase64: string; password: string } | undefined;
  try {
    const active = await exactActiveCertificate(owner, input);
    if (!active || Date.now() >= currentTime + CHECK_DEADLINE_MS) throw new SafeConnectionError("CERTIFICATE_CHANGED", "O vínculo do certificado mudou antes da consulta. Atualize o painel.", "certificate_error");
    const storedMetadata = JSON.parse(active.metadataJson) as { fingerprintSha256: string; validFrom: string; validTo: string };
    if (storedMetadata.fingerprintSha256 !== certificate.fingerprintSha256 || !(Date.parse(storedMetadata.validFrom) <= Date.now() && Date.parse(storedMetadata.validTo) > Date.now())) throw new SafeConnectionError("CERTIFICATE_INVALID", "O certificado não está vigente para esta consulta.", "certificate_error");
    const object = await env.BUCKET.get(active.objectKey);
    if (!object || object.size > FISCAL_PKCS12_CRYPTO_LIMITS.envelopeBytes) throw new SafeConnectionError("VAULT_UNAVAILABLE", "Não foi possível acessar o certificado protegido.", "certificate_error");
    const encrypted = await readBounded(object.body, FISCAL_PKCS12_CRYPTO_LIMITS.envelopeBytes);
    if (await hash(encrypted) !== active.cipherSha256) throw new SafeConnectionError("VAULT_INTEGRITY", "Não foi possível conferir a integridade do certificado protegido.", "certificate_error");
    secret = await decryptFiscalCertificate(encrypted, { ownerId: owner, companyId: input.companyId, companyCnpj: workspace.company.cnpj, certificateId: certificate.id }, env.PLN_FISCAL_VAULT_KEY_V1);
    const context: SefazBridgeContext = {
      siteId: SEFAZ_SITE_ID, ownerScope: await hash(owner), companyId: input.companyId, companyCnpj: workspace.company.cnpj,
      companyRevision: input.expectedRevision, certificateId: certificate.id, certificateFingerprint: certificate.fingerprintSha256,
      environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: SEFAZ_CONNECTION_VERSION,
    };
    // String secrets cannot be reliably zeroed by JavaScript; references are cleared promptly.
    let binary = ""; for (const byte of secret.pfxBytes) binary += String.fromCharCode(byte);
    requestSecret = { pfxBase64: btoa(binary), password: secret.password }; binary = "";
    const envelope = await sealSefazRequest(context, input.requestId, requestSecret, connection.key);
    secret.pfxBytes.fill(0); secret.password = ""; requestSecret.pfxBase64 = ""; requestSecret.password = "";
    if (!(await exactActiveCertificate(owner, input)) || Date.now() >= currentTime + CHECK_DEADLINE_MS) throw new SafeConnectionError("CERTIFICATE_CHANGED", "O vínculo do certificado mudou antes do envio. Atualize o painel.", "certificate_error");
    const latestConnection = await connector(owner);
    const sameConnection = latestConnection.ready && latestConnection.fingerprint === connection.fingerprint;
    latestConnection.key = "";
    if (!sameConnection) throw new SafeConnectionError("CONNECTOR_CHANGED", "A configuração fiscal mudou antes do envio. Atualize o painel antes de uma nova consulta.", "transport_error");
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), BRIDGE_TIMEOUT_MS);
    try {
      stage = "send";
      const response = await fetch(connection.url, {
        method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(envelope), redirect: "manual", signal: abort.signal,
      });
      stage = "response";
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {});
        throw new SafeConnectionError("CONNECTOR_REDIRECT", "O serviço fiscal redirecionou a consulta. Nenhum dado foi encaminhado ao destino do redirecionamento.", "indeterminate");
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SafeConnectionError("CONNECTOR_RESPONSE", "O serviço fiscal não confirmou esta consulta. Confira a ativação e tente novamente após o intervalo.", "indeterminate");
      }
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) { await response.body?.cancel().catch(() => {}); throw new SafeConnectionError("CONNECTOR_PROTOCOL", "O serviço fiscal retornou um formato não reconhecido.", "protocol_error"); }
      const bytes = await readBounded(response.body, RESPONSE_LIMIT);
      result = await openSefazResponse(new TextDecoder("utf-8", { fatal: true }).decode(bytes), envelope, connection.key);
    } finally { clearTimeout(timer); }
  } catch (error) {
    // Keep only fixed, sanitized stage codes. Never log upstream bodies or thrown errors.
    const fallback = stage === "send"
      ? ["CONNECTOR_TRANSPORT", "Não foi possível estabelecer a comunicação com o serviço fiscal nesta tentativa."]
      : stage === "response"
        ? ["CONNECTOR_RESPONSE_UNVERIFIED", "O serviço fiscal respondeu, mas o ERP não conseguiu validar a resposta."]
        : ["CONNECTOR_PREPARATION", "O ERP não conseguiu preparar a consulta fiscal. Nenhuma consulta foi enviada."];
    result = error instanceof SafeConnectionError
      ? localFailure(error.code, error.message, error.outcome, performance.now() - started)
      : localFailure(fallback[0], fallback[1], "indeterminate", performance.now() - started);
    console.warn("[fiscal-status]", result.code);
  } finally {
    connection.key = "";
    if (secret) { secret.pfxBytes.fill(0); secret.password = ""; }
    if (requestSecret) { requestSecret.pfxBase64 = ""; requestSecret.password = ""; }
  }
  const safeResult = validateSefazStatusResult(result);
  try {
    await db().prepare("UPDATE fiscal_sefaz_checks SET state='completed',result_json=?,completed_at=? WHERE owner_id=? AND request_id=? AND write_token=? AND state='processing'")
      .bind(JSON.stringify(safeResult), iso(), owner, input.requestId, token).run();
  } catch {
    const saved = await requestRecord(owner, input.requestId);
    if (!saved || saved.state !== "completed") throw new CatalogError("A consulta terminou, mas o resultado ainda não foi confirmado no histórico. Use Atualizar status; não repita o envio.", 503);
  }
  return getFiscalSefazWorkspace(owner, input.companyId, input.requestId);
}

class SafeConnectionError extends Error {
  constructor(public code: string, message: string, public outcome: SefazStatusResult["outcome"]) { super(message); }
}
