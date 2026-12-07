import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { getFiscalCompany } from "./fiscal-store";
import { encryptFiscalCertificate, fiscalCertificateRequestDigest, validateFiscalPkcs12, FiscalCertificateCryptoError } from "./fiscal-certificate-crypto";
import { FISCAL_CERTIFICATE_CONSENT_TEXT, FISCAL_CERTIFICATE_CONSENT_VERSION, FISCAL_CERTIFICATE_LIMITS, type FiscalCertificateMetadata, type FiscalCertificateMutationResult, type FiscalCertificateUnlink, type FiscalCertificateUpload, type FiscalCertificateValidation, type FiscalCertificateWorkspace } from "./fiscal-certificate-types";

const now = () => new Date().toISOString(), uuid = () => crypto.randomUUID();
const hash = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), b => b.toString(16).padStart(2, "0")).join("");
function db(): D1Database { if (!env.DB) throw new CatalogError("O cadastro fiscal está indisponível.", 503); return env.DB; }
function bucket(): R2Bucket { if (!env.BUCKET) throw new CatalogError("O armazenamento seguro está indisponível.", 503); return env.BUCKET; }
function masterKey(): string | null { const value = env.PLN_FISCAL_VAULT_KEY_V1; if (typeof value !== "string") return null; try { return atob(value).length === 32 ? value : null; } catch { return null; } }
export function fiscalVaultAvailable(): boolean { return !!env.DB && !!env.BUCKET && !!masterKey(); }
function text(value: unknown, field: string, max = 128): string { if (typeof value !== "string" || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new CatalogError(`Informe ${field} válido.`); return value.trim(); }
function revision(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER) throw new CatalogError("Atualize a revisão da empresa antes de continuar."); return value; }
function conflict(): CatalogError { return new CatalogError("A empresa ou o certificado mudou. Atualize os dados antes de continuar.", 409); }
type CertificateRow = { id: string; ownerId: string; companyId: string; companyCnpj: string; status: "pending" | "active" | "replaced" | "unlinked" | "failed"; metadataJson: string; objectKey: string; cipherSha256: string; expectedRevision: number; storageStatus: string; consentVersion: string; consentAt: string; createdAt: string; updatedAt: string; unlinkedAt: string | null };
const columns = "id,owner_id AS ownerId,company_id AS companyId,company_cnpj AS companyCnpj,status,metadata_json AS metadataJson,object_key AS objectKey,cipher_sha256 AS cipherSha256,expected_revision AS expectedRevision,storage_status AS storageStatus,consent_version AS consentVersion,consent_at AS consentAt,created_at AS createdAt,updated_at AS updatedAt,unlinked_at AS unlinkedAt";
function onlyValidationMetadata(value: FiscalCertificateValidation): FiscalCertificateValidation {
  return { certificateCnpj: value.certificateCnpj, subject: value.subject, issuer: value.issuer, serialNumber: value.serialNumber, fingerprintSha256: value.fingerprintSha256, validFrom: value.validFrom, validTo: value.validTo, keyAlgorithm: value.keyAlgorithm, keyBits: value.keyBits, keyPairVerified: value.keyPairVerified, chainTrust: "not_checked", revocationStatus: "not_checked", sefazConnected: false };
}
function publicCertificate(row: CertificateRow): FiscalCertificateMetadata {
  const metadata = onlyValidationMetadata(JSON.parse(row.metadataJson) as FiscalCertificateValidation), clock = Date.now();
  return { ...metadata, id: row.id, companyId: row.companyId, companyCnpj: row.companyCnpj, status: row.status as FiscalCertificateMetadata["status"], createdAt: row.createdAt, updatedAt: row.updatedAt, unlinkedAt: row.unlinkedAt, validityStatus: clock < Date.parse(metadata.validFrom) ? "not_yet_valid" : clock >= Date.parse(metadata.validTo) ? "expired" : "within_dates", storage: "encrypted", validationScope: "local_checks_only" };
}
async function certificate(owner: string, id: string): Promise<CertificateRow> { const row = await db().prepare(`SELECT ${columns} FROM fiscal_certificates WHERE owner_id=? AND id=?`).bind(owner, id).first<CertificateRow>(); if (!row) throw new CatalogError("Certificado não encontrado.", 404); return row; }
async function activeCertificate(owner: string, companyId: string): Promise<FiscalCertificateMetadata | null> { const row = await db().prepare(`SELECT ${columns} FROM fiscal_certificates WHERE owner_id=? AND company_id=? AND status='active'`).bind(owner, companyId).first<CertificateRow>(); return row ? publicCertificate(row) : null; }
export async function getFiscalCertificateWorkspace(owner: string, companyId: unknown, requestId?: unknown): Promise<FiscalCertificateWorkspace> {
  const company = await getFiscalCompany(owner, text(companyId, "empresa"));
  const rows = await db().prepare(`SELECT ${columns} FROM fiscal_certificates WHERE owner_id=? AND company_id=? AND status IN ('active','replaced','unlinked') ORDER BY created_at DESC,id DESC LIMIT 50`).bind(owner, company.id).all<CertificateRow>();
  const history = rows.results.map(publicCertificate);
  const current = await activeCertificate(owner, company.id);
  let attempt: FiscalCertificateWorkspace["attempt"];
  if (requestId !== undefined && requestId !== null && requestId !== "") {
    const saved = await requestRecord(owner, text(requestId, "tentativa")); attempt = null;
    if (saved && saved.companyId === company.id) {
      const target = await certificate(owner, saved.certificateId);
      attempt = { requestId: saved.requestId, action: saved.action as "upload" | "unlink", status: saved.state, certificateId: saved.certificateId, isCurrent: saved.action === "upload" ? current?.id === saved.certificateId : target.status === "unlinked" && current === null };
    }
  }
  return { companyId: company.id, companyRevision: company.revision, vaultAvailable: fiscalVaultAvailable(), certificate: current, history, consentVersion: FISCAL_CERTIFICATE_CONSENT_VERSION, consentText: FISCAL_CERTIFICATE_CONSENT_TEXT, ...(attempt !== undefined ? { attempt } : {}) };
}
async function result(owner: string, companyId: string): Promise<FiscalCertificateMutationResult> { return { company: await getFiscalCompany(owner, companyId), certificate: await activeCertificate(owner, companyId), vaultAvailable: fiscalVaultAvailable() }; }
type RequestRow = { requestId: string; action: string; companyId: string; certificateId: string; payloadHash: string; writeToken: string; state: "processing" | "completed" | "failed" };
async function requestRecord(owner: string, id: string): Promise<RequestRow | null> { return db().prepare("SELECT request_id AS requestId,action,company_id AS companyId,certificate_id AS certificateId,payload_hash AS payloadHash,write_token AS writeToken,state FROM fiscal_certificate_requests WHERE owner_id=? AND request_id=?").bind(owner, id).first<RequestRow>(); }
function sameRequest(saved: RequestRow, action: string, payloadHash: string): void { if (saved.action !== action || saved.payloadHash !== payloadHash) throw new CatalogError("Esta tentativa corresponde a outros dados. Inicie um novo envio.", 409); }
function gate(): string { return "EXISTS(SELECT 1 FROM fiscal_certificate_requests r WHERE r.owner_id=? AND r.request_id=? AND r.write_token=? AND r.state='processing')"; }
const gateArgs = (owner: string, op: RequestRow) => [owner, op.requestId, op.writeToken];
async function rateLimit(owner: string, companyId: string): Promise<void> {
  const window = Math.floor(Date.now() / 60_000);
  const changed = await db().prepare("INSERT INTO fiscal_certificate_rate_limits(owner_id,company_id,window,attempts) VALUES(?,?,?,1) ON CONFLICT(owner_id,company_id) DO UPDATE SET window=excluded.window,attempts=CASE WHEN fiscal_certificate_rate_limits.window=excluded.window THEN fiscal_certificate_rate_limits.attempts+1 ELSE 1 END WHERE fiscal_certificate_rate_limits.window<>excluded.window OR fiscal_certificate_rate_limits.attempts<5").bind(owner, companyId, window).run();
  if (!changed.meta.changes) throw new CatalogError("Aguarde um minuto antes de tentar validar outro certificado desta empresa.", 429);
}
/** Best effort deletion only after D1 has authoritatively disabled this object. */
async function cleanupInactive(owner: string, companyId: string): Promise<void> {
  if (!env.BUCKET) return;
  const rows = await db().prepare("SELECT id,object_key AS objectKey,storage_status AS storageStatus,cipher_sha256 AS cipherSha256 FROM fiscal_certificates WHERE owner_id=? AND company_id=? AND status IN ('replaced','unlinked','failed') AND storage_status IN ('pending','delete_pending') ORDER BY CASE WHEN storage_status='delete_pending' THEN 0 ELSE 1 END,updated_at,id LIMIT 20").bind(owner, companyId).all<{ id: string; objectKey: string; storageStatus: string; cipherSha256: string }>();
  for (const row of rows.results) {
    try {
      if (row.storageStatus === "pending") {
        // Absence does not prove that an earlier timed-out PUT cannot still commit.
        // Keep its exact object identity tracked until the immutable write is positively observed.
        const object = await bucket().get(row.objectKey);
        if (!object || await hash(new Uint8Array(await object.arrayBuffer())) !== row.cipherSha256) { await db().prepare("UPDATE fiscal_certificates SET updated_at=? WHERE owner_id=? AND id=? AND status='failed'").bind(now(), owner, row.id).run(); continue; }
        await db().prepare("UPDATE fiscal_certificates SET storage_status='delete_pending' WHERE owner_id=? AND id=? AND status='failed'").bind(owner, row.id).run();
      }
      await bucket().delete(row.objectKey); await db().prepare("UPDATE fiscal_certificates SET storage_status='deleted' WHERE owner_id=? AND id=? AND status<>'active'").bind(owner, row.id).run();
    }
    catch { /* The row remains delete_pending; subsequent mutations retry without re-enabling it. */ }
  }
}
async function storedObjectMatches(row: CertificateRow): Promise<boolean> {
  const object = await bucket().get(row.objectKey); if (!object) return false;
  const bytes = new Uint8Array(await object.arrayBuffer()); return (await hash(bytes)) === row.cipherSha256;
}
async function completeUpload(owner: string, op: RequestRow): Promise<FiscalCertificateMutationResult> {
  const latest = await requestRecord(owner, op.requestId); if (!latest) throw conflict(); sameRequest(latest, op.action, op.payloadHash); op = latest;
  if (op.state === "completed") {
    await cleanupInactive(owner, op.companyId);
    const current = await result(owner, op.companyId);
    if (current.certificate?.id !== op.certificateId) throw new CatalogError("Este envio já foi concluído, mas seu certificado foi substituído ou desvinculado. Confira o vínculo atual.", 409);
    return current;
  }
  if (op.state === "failed") { await cleanupInactive(owner, op.companyId); throw conflict(); }
  const row = await certificate(owner, op.certificateId);
  const metadata = JSON.parse(row.metadataJson) as FiscalCertificateValidation;
  if (Date.now() < Date.parse(metadata.validFrom) || Date.now() >= Date.parse(metadata.validTo)) throw new CatalogError("O certificado deste envio não está dentro da validade. Inicie outro envio com um certificado vigente.", 409);
  let stored = false;
  try { stored = await storedObjectMatches(row); }
  catch { throw new CatalogError("Não foi possível conferir o armazenamento. Repita a mesma tentativa; os dados preparados foram preservados.", 503); }
  if (!stored) throw new CatalogError("O armazenamento deste envio ainda não foi confirmado. Aguarde e tente novamente; o certificado anterior foi preservado.", 409);
  const time = now(), args = gateArgs(owner, op);
  try {
    await db().batch([
      db().prepare(`UPDATE fiscal_companies SET revision=CASE WHEN revision=? AND active=1 AND cnpj=? THEN revision+1 ELSE 0 END,write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${gate()}`).bind(row.expectedRevision, row.companyCnpj, op.writeToken, time, owner, op.companyId, ...args),
      db().prepare(`UPDATE fiscal_certificates SET status='replaced',storage_status='delete_pending',updated_at=?,unlinked_at=? WHERE owner_id=? AND company_id=? AND status='active' AND id<>? AND ${gate()}`).bind(time, time, owner, op.companyId, row.id, ...args),
      db().prepare(`UPDATE fiscal_certificates SET status='active',storage_status='stored',updated_at=? WHERE owner_id=? AND id=? AND status='pending' AND ${gate()}`).bind(time, owner, row.id, ...args),
      db().prepare(`UPDATE fiscal_certificates SET status='failed',updated_at=? WHERE owner_id=? AND company_id=? AND status='pending' AND id<>? AND ${gate()}`).bind(time, owner, op.companyId, row.id, ...args),
      db().prepare(`UPDATE fiscal_certificate_requests SET state='failed',updated_at=? WHERE owner_id=? AND company_id=? AND action='upload' AND certificate_id<>? AND state='processing' AND EXISTS(SELECT 1 FROM fiscal_certificates c WHERE c.owner_id=fiscal_certificate_requests.owner_id AND c.id=fiscal_certificate_requests.certificate_id AND c.status='failed') AND ${gate()}`).bind(time, owner, op.companyId, row.id, ...args),
      db().prepare(`INSERT INTO fiscal_company_events(id,owner_id,company_id,revision,action,details_json,created_at) SELECT ?,?,?,?,?,?,? WHERE ${gate()}`).bind(uuid(), owner, op.companyId, row.expectedRevision + 1, "link_certificate", JSON.stringify({ certificateId: row.id, consentVersion: row.consentVersion, consentAt: row.consentAt, consentActor: owner, validationScope: "local_checks_only", sefazConnected: false }), time, ...args),
      db().prepare("UPDATE fiscal_certificate_requests SET state='completed',updated_at=? WHERE owner_id=? AND request_id=? AND write_token=? AND state='processing'").bind(time, ...args),
    ]);
  } catch (error) {
    let saved: RequestRow | null = null; try { saved = await requestRecord(owner, op.requestId); } catch { /* Keep pending ciphertext for later reconciliation. */ }
    if (saved?.state === "completed") return completeUpload(owner, saved);
    if (error instanceof Error && /CHECK constraint failed|UNIQUE constraint failed|FOREIGN KEY constraint failed/.test(error.message)) {
      await db().batch([
        db().prepare(`UPDATE fiscal_certificates SET status='failed',storage_status='delete_pending',updated_at=? WHERE owner_id=? AND id=? AND status='pending' AND ${gate()}`).bind(time, owner, row.id, ...args),
        db().prepare("UPDATE fiscal_certificate_requests SET state='failed',updated_at=? WHERE owner_id=? AND request_id=? AND write_token=? AND state='processing'").bind(time, ...args),
      ]);
      await cleanupInactive(owner, op.companyId); throw conflict();
    }
    throw new CatalogError("Não foi possível confirmar o vínculo. Atualize os dados e repita a mesma tentativa; os arquivos foram preservados para conferência.", 503);
  }
  const completed = await requestRecord(owner, op.requestId);
  if (!completed || completed.state !== "completed") { await cleanupInactive(owner, op.companyId); throw conflict(); }
  return completeUpload(owner, completed);
}
async function completeUnlink(owner: string, op: RequestRow): Promise<FiscalCertificateMutationResult> {
  const latest = await requestRecord(owner, op.requestId); if (!latest) throw conflict();
  sameRequest(latest, "unlink", op.payloadHash);
  if (latest.state !== "completed") throw conflict();
  const target = await certificate(owner, latest.certificateId);
  await cleanupInactive(owner, latest.companyId);
  const current = await result(owner, latest.companyId);
  if (target.companyId !== latest.companyId || target.status !== "unlinked" || current.certificate !== null) throw new CatalogError("Esta desvinculação já foi concluída, mas o vínculo mudou. Confira o certificado atual antes de continuar.", 409);
  return current;
}

export async function uploadFiscalCertificate(owner: string, input: FiscalCertificateUpload): Promise<FiscalCertificateMutationResult> {
  const companyId = text(input.companyId, "empresa"), expectedRevision = revision(input.expectedRevision), requestId = text(input.requestId, "tentativa"), company = await getFiscalCompany(owner, companyId);
  if (!company.active) throw new CatalogError("Reative a empresa antes de vincular um certificado.", 409);
  if (input.consentVersion !== FISCAL_CERTIFICATE_CONSENT_VERSION || input.consentAcknowledged !== true) throw new CatalogError("Confirme a autorização de armazenamento e uso fiscal informada neste formulário.");
  if (typeof input.password !== "string" || input.password.length > FISCAL_CERTIFICATE_LIMITS.passwordCharacters) throw new CatalogError("A senha deve ter até 256 caracteres.");
  if (!input.file || typeof input.file.arrayBuffer !== "function" || !input.file.size) throw new CatalogError("Selecione um certificado A1 PFX ou P12.");
  if (input.file.size > FISCAL_CERTIFICATE_LIMITS.fileBytes) throw new CatalogError("O certificado deve ter até 128 KiB.", 413);
  const key = masterKey(); if (!key || !env.BUCKET) throw new CatalogError("O armazenamento seguro de certificados não está configurado neste ambiente.", 503);
  const bytes = new Uint8Array(await input.file.arrayBuffer()); if (bytes.byteLength > FISCAL_CERTIFICATE_LIMITS.fileBytes) throw new CatalogError("O certificado deve ter até 128 KiB.", 413);
  try {
    const pfxSha256 = await hash(bytes), payloadHash = await fiscalCertificateRequestDigest(JSON.stringify({ owner, companyId, companyCnpj: company.cnpj, expectedRevision, pfxSha256, password: input.password, consentVersion: input.consentVersion }), key);
    const previous = await requestRecord(owner, requestId);
    if (previous) { sameRequest(previous, "upload", payloadHash); return completeUpload(owner, previous); }
    if (company.revision !== expectedRevision) throw conflict();
    await rateLimit(owner, companyId);
    let metadata: FiscalCertificateValidation;
    try { metadata = onlyValidationMetadata(await validateFiscalPkcs12(bytes, input.password, company.cnpj)); }
    catch (error) { throw new CatalogError(error instanceof FiscalCertificateCryptoError ? error.message : "Não foi possível validar o certificado. Confira arquivo, senha, CNPJ e validade."); }
    if (metadata.certificateCnpj !== company.cnpj || metadata.keyPairVerified !== true || metadata.keyAlgorithm !== "RSA") throw new CatalogError("O certificado não corresponde ao perfil A1 e ao CNPJ desta empresa.");
    const id = uuid(), objectKey = `fiscal-vault/${companyId}/${id}.enc`, token = uuid(), time = now();
    const encrypted = await encryptFiscalCertificate({ pfxBytes: bytes, password: input.password }, { ownerId: owner, companyId, companyCnpj: company.cnpj, certificateId: id }, key), cipherSha256 = await hash(encrypted);
    // Stage only metadata and a HMAC; neither plaintext bytes nor password are persisted in D1.
    const stageGate = "EXISTS(SELECT 1 FROM fiscal_certificate_requests WHERE owner_id=? AND request_id=? AND write_token=?)";
    try {
      await db().batch([
        db().prepare("INSERT INTO fiscal_certificate_requests(owner_id,request_id,action,company_id,certificate_id,payload_hash,write_token,state,valid,created_at,updated_at) VALUES(?,?,'upload',?,?,?,?,'processing',1,?,?) ON CONFLICT(owner_id,request_id) DO NOTHING").bind(owner, requestId, companyId, id, payloadHash, token, time, time),
        db().prepare("UPDATE fiscal_certificate_requests SET valid=CASE WHEN action='upload' AND payload_hash=? THEN 1 ELSE 0 END WHERE owner_id=? AND request_id=?").bind(payloadHash, owner, requestId),
        db().prepare(`INSERT INTO fiscal_certificates(id,owner_id,company_id,company_cnpj,status,metadata_json,object_key,pfx_sha256,cipher_sha256,key_version,expected_revision,storage_status,consent_version,consent_at,created_at,updated_at) SELECT ?,?,?,?,'pending',?,?,?,?, 'v1',?,'pending',?,?,?,? WHERE ${stageGate}`).bind(id, owner, companyId, company.cnpj, JSON.stringify(metadata), objectKey, pfxSha256, cipherSha256, expectedRevision, input.consentVersion, time, time, time, owner, requestId, token),
      ]);
    } catch (error) {
      const saved = await requestRecord(owner, requestId).catch(() => null);
      if (!saved) throw new CatalogError("Não foi possível preparar o envio seguro. Tente novamente.", 503);
      sameRequest(saved, "upload", payloadHash);
      if (saved.certificateId !== id) return completeUpload(owner, saved);
      // A lost D1 stage response may still have committed. The exact stored identity permits continuation.
      if ((await certificate(owner, id)).cipherSha256 !== cipherSha256) throw error;
    }
    const saved = await requestRecord(owner, requestId); if (!saved) throw new CatalogError("Não foi possível confirmar a preparação do envio.", 503); sameRequest(saved, "upload", payloadHash);
    if (saved.certificateId !== id) return completeUpload(owner, saved);
    try { await bucket().put(objectKey, encrypted, { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/octet-stream" }, customMetadata: { cipherSha256, envelopeVersion: "v1" } }); }
    catch { /* Reconcile the exact staged object below; never delete on a timeout. */ }
    return completeUpload(owner, saved);
  } finally { bytes.fill(0); }
}

export async function unlinkFiscalCertificate(owner: string, input: FiscalCertificateUnlink): Promise<FiscalCertificateMutationResult> {
  const companyId = text(input.companyId, "empresa"), certificateId = text(input.certificateId, "certificado"), requestId = text(input.requestId, "tentativa"), expectedRevision = revision(input.expectedRevision);
  const company = await getFiscalCompany(owner, companyId);
  const payloadHash = await hash(new TextEncoder().encode(JSON.stringify({ action: "unlink", owner, companyId, certificateId, expectedRevision }))), previous = await requestRecord(owner, requestId);
  if (previous) { sameRequest(previous, "unlink", payloadHash); return completeUnlink(owner, previous); }
  const row = await certificate(owner, certificateId); if (row.companyId !== companyId) throw new CatalogError("Certificado não encontrado nesta empresa.", 404);
  if (company.revision !== expectedRevision || row.status !== "active") throw conflict();
  const token = uuid(), time = now(), args = [owner, requestId, token];
  try {
    await db().batch([
      db().prepare("INSERT INTO fiscal_certificate_requests(owner_id,request_id,action,company_id,certificate_id,payload_hash,write_token,state,valid,created_at,updated_at) VALUES(?,?,'unlink',?,?,?,?,'processing',1,?,?) ON CONFLICT(owner_id,request_id) DO NOTHING").bind(owner, requestId, companyId, certificateId, payloadHash, token, time, time),
      db().prepare("UPDATE fiscal_certificate_requests SET valid=CASE WHEN action='unlink' AND payload_hash=? THEN 1 ELSE 0 END WHERE owner_id=? AND request_id=?").bind(payloadHash, owner, requestId),
      db().prepare(`UPDATE fiscal_companies SET revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END,write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${gate()}`).bind(expectedRevision, token, time, owner, companyId, ...args),
      db().prepare(`UPDATE fiscal_certificates SET status='unlinked',storage_status='delete_pending',updated_at=?,unlinked_at=? WHERE owner_id=? AND id=? AND status='active' AND ${gate()}`).bind(time, time, owner, certificateId, ...args),
      db().prepare(`INSERT INTO fiscal_company_events(id,owner_id,company_id,revision,action,details_json,created_at) SELECT ?,?,?,?,?,?,? WHERE ${gate()}`).bind(uuid(), owner, companyId, expectedRevision + 1, "unlink_certificate", JSON.stringify({ certificateId, localOnly: true, authorityRevocationRequested: false }), time, ...args),
      db().prepare("UPDATE fiscal_certificate_requests SET state='completed',updated_at=? WHERE owner_id=? AND request_id=? AND write_token=? AND state='processing'").bind(time, ...args),
    ]);
  } catch (error) {
    const saved = await requestRecord(owner, requestId).catch(() => null);
    if (saved) { sameRequest(saved, "unlink", payloadHash); if (saved.state === "completed") return completeUnlink(owner, saved); }
    if (error instanceof Error && /constraint failed/.test(error.message)) throw conflict();
    throw new CatalogError("Não foi possível confirmar a desvinculação. Atualize os dados e repita a mesma tentativa.", 503);
  }
  const saved = await requestRecord(owner, requestId); if (!saved) throw conflict();
  sameRequest(saved, "unlink", payloadHash); return completeUnlink(owner, saved);
}
