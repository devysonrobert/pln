import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { resolveFiscalActivationConnector } from "./fiscal-activation-store";
import { FISCAL_ACTIVATION_EXPECTED_URL } from "./fiscal-activation-types";
import { decryptFiscalCertificate, FISCAL_PKCS12_CRYPTO_LIMITS } from "./fiscal-certificate-crypto";
import { DFE_OPERATION, sealDfeRequest, signCofreRelay, verifyCofreRelay } from "./fiscal-cofre-relay";
import { summarizeNote, type DfeDocument, type DfeNoteSummary } from "./fiscal-dfe-protocol";
import { exactActiveCertificate, getFiscalSefazWorkspace, readBounded } from "./fiscal-sefaz-store";
import { finishVaultRun, safeParse, startVaultRun, storeVaultFiles } from "./fiscal-vault-store";
import type { VaultIngestSummary } from "./fiscal-vault-types";
import { SEFAZ_CONNECTION_VERSION, SEFAZ_SITE_ID, type SefazBridgeContext, type SefazBridgeSecret } from "./fiscal-sefaz-types";

import { DFE_CONSENT, DFE_CONSENTS, type DfeBlock, type DfeEnvironment, type DfeListItem, type DfeRunResult, type DfeStatus } from "./fiscal-dfe-types";
export { DFE_CONSENT };
export { sha256 as dfeSha256 };
const ZERO_NSU = "000000000000000";
const MAX_RESPONSE = 14 * 1024 * 1024;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

function db(): D1Database { if (!env.DB) throw new CatalogError("O Cofre está temporariamente indisponível.", 503); return env.DB; }
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string | ArrayBuffer) => hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value));

async function cursor(owner: string, companyId: string, environment: DfeEnvironment) {
  return db().prepare("SELECT last_nsu AS lastNsu, max_nsu AS maxNsu, next_allowed_at AS nextAllowedAt, last_status AS lastStatus, last_message AS lastMessage FROM fiscal_dfe_cursors WHERE owner_id=? AND company_id=? AND environment=?")
    .bind(owner, companyId, environment).first<{ lastNsu: string; maxNsu: string; nextAllowedAt: number; lastStatus: string; lastMessage: string }>();
}

export async function prepare(owner: string, companyId: string) {
  const { company, certificate } = await getFiscalSefazWorkspace(owner, companyId);
  if (!company.active || company.state !== "SP") return { block: "COMPANY_INACTIVE" as const };
  if (!env.BUCKET || !env.PLN_FISCAL_VAULT_KEY_V1 || !certificate || certificate.status !== "active" || certificate.validityStatus !== "within_dates" || certificate.companyCnpj !== company.cnpj) return { block: "CERTIFICATE_UNAVAILABLE" as const };
  const scope = { companyId, expectedRevision: company.revision, expectedCertificateId: certificate.id };
  const active = await exactActiveCertificate(owner, scope);
  if (!active) return { block: "CERTIFICATE_UNAVAILABLE" as const };
  const connection = await resolveFiscalActivationConnector(owner);
  if (!connection.ready || connection.url !== FISCAL_ACTIVATION_EXPECTED_URL) return { block: "BRIDGE_UNAVAILABLE" as const };
  return { block: null, company, certificate, scope, active, connection };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;
/**
 * Opens the company's A1 from the vault (R2 object checked by SHA-256), seals it for the bridge with `seal`, and wipes
 * the plaintext. Throws Error("certificate") if the stored object is missing, altered or replaced meanwhile.
 */
export async function sealWithA1(owner: string, prepared: Prepared, seal: (context: SefazBridgeContext, secret: SefazBridgeSecret) => Promise<string>): Promise<string> {
  if (prepared.block || !prepared.company || !prepared.certificate || !prepared.active || !prepared.scope) throw new Error("certificate");
  const { company, certificate, active, scope } = prepared, companyId = company.id;
  let secret: Awaited<ReturnType<typeof decryptFiscalCertificate>> | undefined;
  try {
    const object = await env.BUCKET!.get(active.objectKey);
    if (!object || object.size > FISCAL_PKCS12_CRYPTO_LIMITS.envelopeBytes) throw new Error("certificate");
    const stored = await object.arrayBuffer();
    if (await sha256(stored) !== active.cipherSha256) throw new Error("certificate");
    secret = await decryptFiscalCertificate(new Uint8Array(stored), { ownerId: owner, companyId, companyCnpj: company.cnpj, certificateId: certificate.id }, env.PLN_FISCAL_VAULT_KEY_V1!);
    let binary = "";
    for (const b of secret.pfxBytes) binary += String.fromCharCode(b);
    const envelope = await seal({ siteId: SEFAZ_SITE_ID, ownerScope: await sha256(owner), companyId, companyCnpj: company.cnpj, companyRevision: company.revision,
      certificateId: certificate.id, certificateFingerprint: certificate.fingerprintSha256, environment: "homologation", authorizer: "SP", model: "55",
      operation: "status_service", configurationVersion: SEFAZ_CONNECTION_VERSION }, { pfxBase64: btoa(binary), password: secret.password });
    binary = "";
    const latest = await exactActiveCertificate(owner, scope);
    if (!latest || latest.cipherSha256 !== active.cipherSha256) throw new Error("certificate");
    return envelope;
  } finally {
    if (secret) { secret.pfxBytes.fill(0); secret.password = ""; }
  }
}

export async function getDfeStatus(owner: string, companyId: string, environment: DfeEnvironment = "homologation"): Promise<DfeStatus> {
  const [prepared, position, counts] = await Promise.all([
    prepare(owner, companyId),
    cursor(owner, companyId, environment),
    db().prepare("SELECT COUNT(*) AS documents, SUM(complete) AS complete FROM fiscal_dfe_documents WHERE owner_id=? AND company_id=? AND environment=?").bind(owner, companyId, environment).first<{ documents: number; complete: number | null }>(),
  ]);
  if ("connection" in prepared && prepared.connection) prepared.connection.key = "";
  const nextAllowedAt = position?.nextAllowedAt ?? 0;
  const waiting = nextAllowedAt > Date.now();
  const block: DfeBlock | null = prepared.block ?? (waiting ? "WAIT" : null);
  return { environment, ready: block === null, block, lastNsu: position?.lastNsu ?? ZERO_NSU, maxNsu: position?.maxNsu ?? "", nextAllowedAt, waiting, lastStatus: position?.lastStatus ?? "", lastMessage: position?.lastMessage ?? "", documents: counts?.documents ?? 0, complete: counts?.complete ?? 0 };
}

export async function listDfeDocuments(owner: string, companyId: string, limit = 100, environment: DfeEnvironment = "homologation"): Promise<DfeListItem[]> {
  const rows = await db().prepare(`SELECT nsu, schema, nf_key AS key, issuer_cnpj AS issuerCnpj, issuer_name AS issuerName, issued_at AS issuedAt, operation_type AS operationType, total_cents AS totalCents, situation, complete, created_at AS createdAt
      FROM fiscal_dfe_documents WHERE owner_id=? AND company_id=? AND environment=? AND schema IN ('resNFe','procNFe') ORDER BY nsu DESC LIMIT ?`).bind(owner, companyId, environment, Math.min(Math.max(limit, 1), 200)).all<Omit<DfeListItem, "complete"> & { complete: number }>();
  return rows.results.map(row => ({ ...row, complete: row.complete === 1 }));
}

type BridgeResult = { operation: string; environment: string; outcome: string; message: string; status: string | null; lastNsu: string | null; maxNsu: string | null; state: string | null; nextAllowedAt: number; documents: DfeDocument[] };
function validateBridge(raw: unknown, environment: DfeEnvironment): BridgeResult {
  const r = raw as BridgeResult;
  const ok = r && typeof r === "object" && r.operation === DFE_OPERATION && r.environment === environment && typeof r.outcome === "string" && typeof r.message === "string" && r.message.length <= 500 &&
    Number.isSafeInteger(r.nextAllowedAt) && Array.isArray(r.documents) && r.documents.length <= 50 &&
    (r.lastNsu === null || /^\d{15}$/.test(r.lastNsu)) && (r.maxNsu === null || /^\d{15}$/.test(r.maxNsu)) &&
    r.documents.every(d => d && /^\d{15}$/.test(d.nsu) && ["resNFe", "procNFe", "resEvento", "procEventoNFe"].includes(d.schema) && typeof d.xml === "string" && d.xml.length <= 2 * 1024 * 1024);
  if (!ok) throw new Error("Contrato da ponte DF-e inválido.");
  return r;
}

/**
 * Production only: complete NF-e XMLs (procNFe) and NF-e events go to the Cofre de Notas, which the monthly taxes read.
 * Runs after the DF-e batch is committed; a failure here leaves the batch intact and is recorded in the Cofre run history.
 * Summaries (resNFe/resEvento) carry no XML of the note and stay only in the DF-e list.
 */
async function copyToVault(owner: string, companyCnpj: string, documents: DfeDocument[]): Promise<number> {
  const files = documents.filter(d => d.schema === "procNFe" || d.schema === "procEventoNFe").map(d => ({ name: `SEFAZ NSU ${d.nsu}`, xml: d.xml }));
  if (!files.length) return 0;
  let runId = "";
  const summary: VaultIngestSummary = { runId, received: files.length, stored: 0, duplicates: 0, events: 0, rejected: [] };
  try {
    runId = summary.runId = await startVaultRun(owner, owner, companyCnpj, "dfe", files.length);
    await storeVaultFiles(owner, owner, companyCnpj, files.map(file => ({ ...file, parsed: safeParse(file) })), "dfe", summary);
    await finishVaultRun(owner, runId, summary);
  } catch {
    if (runId) await finishVaultRun(owner, runId, summary, "Falha ao copiar as notas da SEFAZ para o Cofre. Elas continuam guardadas na busca da SEFAZ.").catch(() => {});
  }
  return summary.stored + summary.events;
}

/**
 * One distNSU consultation (homologation or production), from the stored position of that environment. Reserved in D1
 * before calling the bridge, so the same requestId never reaches SEFAZ twice. Documents go to R2 (XML) and D1 (facts)
 * with the new position. In production, complete XMLs are then copied into the Cofre de Notas (best effort, idempotent).
 */
export async function runDfe(owner: string, companyId: string, requestId: string, consent: string, environment: DfeEnvironment = "homologation"): Promise<DfeRunResult> {
  if (consent !== DFE_CONSENTS[environment]) throw new CatalogError(environment === "production" ? "Confirme a busca de notas reais na SEFAZ." : "Confirme a consulta de documentos em homologação.");
  if (!uuid.test(requestId)) throw new CatalogError("Identificador de consulta inválido.");
  const previous = await db().prepare("SELECT state, outcome, message, status, documents FROM fiscal_dfe_requests WHERE owner_id=? AND request_id=?").bind(owner, requestId).first<{ state: DfeRunResult["state"] | "processing"; outcome: string | null; message: string | null; status: string | null; documents: number }>();
  if (previous) { const at = await cursor(owner, companyId, environment); return { requestId, state: previous.state === "processing" ? "unconfirmed" : previous.state, outcome: previous.outcome ?? "", message: previous.message ?? "Consulta já registrada.", status: previous.status, stored: previous.documents, nextAllowedAt: at?.nextAllowedAt ?? 0, lastNsu: at?.lastNsu ?? ZERO_NSU, maxNsu: at?.maxNsu ?? "", vaultStored: 0 }; }
  const prepared = await prepare(owner, companyId);
  if (prepared.block || !prepared.connection) throw new CatalogError(prepared.block === "COMPANY_INACTIVE" ? "A consulta exige uma empresa ativa de São Paulo." : prepared.block === "CERTIFICATE_UNAVAILABLE" ? "Confira o A1 vigente no cadastro desta empresa." : "A ponte fiscal ainda não está ativada.", 409);
  const { company, connection } = prepared;
  const position = await cursor(owner, companyId, environment);
  if (position && position.nextAllowedAt > Date.now()) throw new CatalogError("A SEFAZ exige aguardar antes de consultar este CNPJ de novo.", 409);
  const fromNsu = position?.lastNsu ?? ZERO_NSU, createdAt = new Date().toISOString();
  const reserved = await db().prepare("INSERT INTO fiscal_dfe_requests (owner_id,request_id,company_id,environment,from_nsu,state,created_at) VALUES (?,?,?,?,?, 'processing', ?) ON CONFLICT DO NOTHING")
    .bind(owner, requestId, companyId, environment, fromNsu, createdAt).run();
  if (!reserved.meta.changes) return runDfe(owner, companyId, requestId, consent, environment);
  const bucket = env.BUCKET!;
  let submitted = false;
  const finish = async (state: DfeRunResult["state"], outcome: string, message: string, status: string | null, stored: number, nextAllowedAt: number, extra: D1PreparedStatement[] = [], lastNsu = fromNsu, maxNsu = position?.maxNsu ?? ""): Promise<DfeRunResult> => {
    await db().batch([...extra, db().prepare("UPDATE fiscal_dfe_requests SET state=?, outcome=?, status=?, message=?, documents=?, completed_at=? WHERE owner_id=? AND request_id=? AND state='processing'")
      .bind(state, outcome, status, message.slice(0, 500), stored, new Date().toISOString(), owner, requestId)]);
    return { requestId, state, outcome, message, status, stored, nextAllowedAt, lastNsu, maxNsu, vaultStored: 0 };
  };
  try {
    const envelope = await sealWithA1(owner, prepared, (context, secretPayload) => sealDfeRequest(context, environment, requestId, secretPayload, connection.key));
    const body = JSON.stringify({ operation: DFE_OPERATION, environment, lastNsu: fromNsu, envelope }), time = String(Date.now());
    submitted = true;
    const response = await fetch(FISCAL_ACTIVATION_EXPECTED_URL + "/cofre-dfe", { method: "POST", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(55_000),
      headers: { "Content-Type": "application/json", "X-PLN-Time": time, "X-PLN-Proof": await signCofreRelay(connection.key, body, time) }, body });
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) { await response.body?.cancel().catch(() => {}); throw new Error(response.status === 401 || response.status === 400 ? "refused" : "bridge"); }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await readBounded(response.body, MAX_RESPONSE));
    if (!await verifyCofreRelay(connection.key, text, response.headers.get("x-pln-time") || "", response.headers.get("x-pln-proof") || "")) throw new Error("bridge");
    const result = validateBridge(JSON.parse(text), environment);
    const now = new Date().toISOString(), ownerHash = await sha256(owner);
    const statements: D1PreparedStatement[] = [];
    for (const document of result.documents) {
      const objectKey = `fiscal/cofre/dfe/${environment}/${ownerHash}/${companyId}/${document.nsu}.xml`;
      await bucket.put(objectKey, document.xml, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
      let summary: Partial<DfeNoteSummary> = {};
      if (document.schema === "resNFe" || document.schema === "procNFe") { try { summary = summarizeNote(document); } catch { summary = {}; } }
      statements.push(db().prepare(`INSERT INTO fiscal_dfe_documents (owner_id,company_id,environment,nsu,schema,nf_key,issuer_cnpj,issuer_name,issued_at,operation_type,total_cents,situation,complete,object_key,xml_sha256,request_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner_id,company_id,environment,nsu) DO NOTHING`).bind(owner, companyId, environment, document.nsu, document.schema,
        summary.key ?? "", summary.issuerCnpj ?? "", summary.issuerName ?? "", summary.issuedAt ?? "", summary.operationType ?? "", summary.totalCents ?? null, summary.situation ?? "", summary.complete ? 1 : 0, objectKey, await sha256(document.xml), requestId, now));
    }
    const nextNsu = result.lastNsu && result.lastNsu > fromNsu ? result.lastNsu : fromNsu;
    statements.push(db().prepare(`INSERT INTO fiscal_dfe_cursors (owner_id,company_id,environment,last_nsu,max_nsu,next_allowed_at,last_status,last_message,updated_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(owner_id,company_id,environment) DO UPDATE SET last_nsu=excluded.last_nsu,max_nsu=excluded.max_nsu,next_allowed_at=excluded.next_allowed_at,last_status=excluded.last_status,last_message=excluded.last_message,updated_at=excluded.updated_at`)
      .bind(owner, companyId, environment, nextNsu, result.maxNsu ?? position?.maxNsu ?? "", result.nextAllowedAt, result.status ?? result.outcome, result.message.slice(0, 500), now));
    const done = await finish(result.outcome === "completed" ? "completed" : result.outcome === "transport_error" ? "unconfirmed" : "not_sent", result.outcome, result.message, result.status, result.documents.length, result.nextAllowedAt, statements, nextNsu, result.maxNsu ?? position?.maxNsu ?? "");
    if (environment === "production") done.vaultStored = await copyToVault(owner, company.cnpj, result.documents);
    return done;
  } catch (error) {
    const refused = error instanceof Error && error.message === "refused";
    return finish(submitted && !refused ? "unconfirmed" : "not_sent", submitted ? "bridge_error" : "preparation_error",
      submitted && !refused ? "A ponte não confirmou o resultado. Nada é repetido automaticamente; aguarde 1 hora e consulte de novo a partir da mesma posição." : refused ? "A ponte recusou a autorização desta consulta." : "O Cofre não conseguiu preparar a consulta com o A1 vinculado.", null, 0, 0);
  } finally {
    connection.key = "";
  }
}
