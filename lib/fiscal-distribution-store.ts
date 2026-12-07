import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { resolveFiscalActivationConnector } from "./fiscal-activation-store";
import { FISCAL_ACTIVATION_EXPECTED_URL } from "./fiscal-activation-types";
import { decryptFiscalCertificate, FISCAL_PKCS12_CRYPTO_LIMITS } from "./fiscal-certificate-crypto";
import { sealDistribution, signCofreRelay } from "./fiscal-cofre-relay";
import { DISTRIBUTION_CONSENT, DISTRIBUTION_OPERATION, PREFLIGHT_OPERATION, readinessMessages, type DistributedRecord, type DistributionResult, type Readiness, type Receipt } from "./fiscal-distribution-types";
import { exactActiveCertificate, getFiscalSefazWorkspace, readBounded } from "./fiscal-sefaz-store";
import { SEFAZ_CONNECTION_VERSION, SEFAZ_SITE_ID } from "./fiscal-sefaz-types";
import { getFiscalCompany } from "./fiscal-store";

async function hash(input: string | ArrayBuffer) {
  const value = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", value));
  return Array.from(bytes, n => n.toString(16).padStart(2,"0")).join("");
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const blocked = (code: Readiness["code"]): Readiness => ({ready:false, code, notBefore:null});
const time = (n:unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 8.64e15;
const sequence = (n:unknown): n is string => typeof n === "string" && /^\d{15}$/.test(n);
const text = (v:unknown,limit:number): v is string => typeof v === "string" && v.length > 0 && v.length <= limit;
const nullableText = (v:unknown,limit:number) => v === null || text(v,limit);
const date = (v:unknown) => v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
function mismatch(): never { throw new Error("Contrato de distribuição inválido."); }
class RelayRefusal extends Error {}

async function relay(master:string, body:string, timeout:number): Promise<Record<string,unknown>> {
  const timestamp = String(Date.now()), proof = await signCofreRelay(master, body, timestamp);
  const response = await fetch(FISCAL_ACTIVATION_EXPECTED_URL + "/cofre-distribuicao", {
    method:"POST", redirect:"manual", cache:"no-store", signal:AbortSignal.timeout(timeout),
    headers:{"Content-Type":"application/json","X-PLN-Time":timestamp,"X-PLN-Proof":proof}, body,
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    throw new Error("A ponte redirecionou a consulta de distribuição.");
  }
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) {
    await response.body?.cancel(); throw new Error("Distribuição indisponível na ponte.");
  }
  const raw = JSON.parse(new TextDecoder().decode(await readBounded(response.body, 96*1024)));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) mismatch();
  if (!response.ok) {
    if (typeof raw.error==="string" && ["CURSOR_BUSY","COOLDOWN","PENDING_RECONCILIATION","CURSOR_NOT_INITIALIZED","CURSOR_SCOPE_MISMATCH","CURSOR_INVALID","DISTRIBUTION_DISABLED"].includes(raw.error))
      throw new RelayRefusal(readinessMessages[raw.error as Readiness["code"]]);
    if (["CERTIFICATE_INVALID","CERTIFICATE_MISMATCH","INVALID_ENVELOPE","ENVELOPE_EXPIRING"].includes(raw.error))
      throw new RelayRefusal("A ponte recusou a identificação do certificado ou a autorização desta tentativa.");
    mismatch();
  }
  return raw;
}
async function readiness(owner:string, companyId:string) {
  const { company, certificate } = await getFiscalSefazWorkspace(owner, companyId);
  if (!company.active || company.state !== "SP") return { check:blocked("COMPANY_INACTIVE") };
  if (!env.BUCKET || !env.PLN_FISCAL_VAULT_KEY_V1 || !certificate || certificate.validityStatus !== "within_dates" ||
      certificate.status !== "active" || certificate.companyCnpj !== company.cnpj) return { check:blocked("CERTIFICATE_UNAVAILABLE") };
  const scope = {companyId, expectedRevision:company.revision, expectedCertificateId:certificate.id};
  const active = await exactActiveCertificate(owner,scope);
  if (!active) return { check:blocked("CERTIFICATE_UNAVAILABLE") };
  const connection = await resolveFiscalActivationConnector(owner);
  if (!connection.ready || connection.url !== FISCAL_ACTIVATION_EXPECTED_URL) return { check:blocked("RELAY_UNAVAILABLE") };
  const ownerScope = await hash(owner);
  try {
    const p = await relay(connection.key, JSON.stringify({operation:PREFLIGHT_OPERATION,ownerScope,companyCnpj:company.cnpj}), 12_000);
    if (p.operation!==PREFLIGHT_OPERATION || p.environment!=="homologation" || typeof p.ready!=="boolean" ||
        typeof p.code!=="string" || !Object.hasOwn(readinessMessages,p.code) || (p.code==="READY")!==p.ready ||
        !(p.notBefore===null || time(p.notBefore))) mismatch();
    const check:Readiness = {ready:p.ready,code:p.code as Readiness["code"],notBefore:p.notBefore};
    return {check, context:{company,certificate,scope,active,connection,ownerScope}};
  } catch { return {check:blocked("RELAY_UNAVAILABLE")}; }
}
export async function checkDistribution(owner:string,companyId:string) {
  return (await readiness(owner,companyId)).check;
}
async function receiptKey(owner:string, companyId:string, requestId:string) {
  if (!uuid.test(requestId)) throw new CatalogError("Identificador de consulta inválido.");
  const company = await getFiscalCompany(owner, companyId);
  return "fiscal/cofre/distribuicao/hml/" + await hash(owner) + "/" + company.id + "/" + requestId.toLowerCase() + ".json";
}
export async function readDistributionReceipt(owner:string,companyId:string,requestId:string) {
  const key = await receiptKey(owner,companyId,requestId);
  if (!env.BUCKET) throw new CatalogError("Histórico do Cofre indisponível.",503);
  const object = await env.BUCKET.get(key);
  if (!object) throw new CatalogError("Não há tentativa registrada com este identificador.",404);
  return object.json<Receipt>();
}
function fromRelay(r:Record<string,unknown>): DistributionResult {
  if (r.operation!==DISTRIBUTION_OPERATION || r.environment!=="homologation" || typeof r.status!=="string" ||
      !/^\d{3}$/.test(r.status) || !sequence(r.cursor) || !time(r.notBefore) ||
      !Array.isArray(r.documents) || r.documents.length>50 || r.documentCount!==r.documents.length) mismatch();
  const state = r.status==="138" ? "stored" : r.status==="137" ? "empty" : r.status==="656" ? "rate_limited":"rejected";
  if (r.state!==state || (state==="stored")!==(r.documents.length>0)) mismatch();
  const documents:DistributedRecord[] = r.documents.map(d => {
    if (!d || !sequence(d.nsu) || typeof d.key!=="string" || !/^\d{6}[A-Z\d]{12}\d{26}$/.test(d.key) ||
        !["invoice","summary","event","event_summary"].includes(d.kind) || !["issuer","recipient","interested"].includes(d.role) ||
        !text(d.number,9) || !/^\d+$/.test(d.number) || d.issuerCnpj!==d.key.slice(6,20) ||
        !date(d.issuedOn) || !nullableText(d.issuerName,200) || !(d.eventType===null || (typeof d.eventType==="string" && /^\d{6}$/.test(d.eventType))) || !date(d.eventOn)) mismatch();
    return {nsu:d.nsu,key:d.key,kind:d.kind,role:d.role,number:d.number,issuerCnpj:d.issuerCnpj,issuedOn:d.issuedOn,
      issuerName:d.issuerName,eventType:d.eventType,eventOn:d.eventOn};
  });
  return {state,status:r.status,cursor:r.cursor,notBefore:r.notBefore,documentCount:documents.length,documents};
}
export async function runDistribution(owner:string,companyId:string,requestId:string,consent:string) {
  if (consent !== DISTRIBUTION_CONSENT) throw new CatalogError("Confirme a consulta de distribuição em homologação.");
  const key = await receiptKey(owner,companyId,requestId);
  const bucket = env.BUCKET;
  if (!bucket) throw new CatalogError("Histórico do Cofre indisponível.",503);
  const previous = await bucket.get(key);
  if (previous) return previous.json<Receipt>();
  const {check,context} = await readiness(owner,companyId);
  if (!check.ready || !context) throw new CatalogError(readinessMessages[check.code],409);
  const {company,certificate,scope,active,connection,ownerScope} = context;
  const receipt:Receipt = {state:"processing",at:new Date().toISOString(),requestId};
  const reservation = await bucket.put(key,JSON.stringify(receipt),{onlyIf:{etagDoesNotMatch:"*"}});
  if (!reservation) return readDistributionReceipt(owner,companyId,requestId);
  let secret:Awaited<ReturnType<typeof decryptFiscalCertificate>>|undefined, submitted=false;
  try {
    const object = await bucket.get(active.objectKey);
    if (!object || object.size>FISCAL_PKCS12_CRYPTO_LIMITS.envelopeBytes) mismatch();
    const stored = await object.arrayBuffer();
    if (await hash(stored)!==active.cipherSha256) mismatch();
    secret = await decryptFiscalCertificate(new Uint8Array(stored),{ownerId:owner,companyId,companyCnpj:company.cnpj,certificateId:certificate.id},env.PLN_FISCAL_VAULT_KEY_V1!);
    let binary = "";
    for (const b of secret.pfxBytes) binary += String.fromCharCode(b);
    const body = await sealDistribution({siteId:SEFAZ_SITE_ID,ownerScope,companyId,companyCnpj:company.cnpj,companyRevision:company.revision,
      certificateId:certificate.id,certificateFingerprint:certificate.fingerprintSha256,environment:"homologation",authorizer:"SP",model:"55",
      operation:"status_service",configurationVersion:SEFAZ_CONNECTION_VERSION},requestId,{pfxBase64:btoa(binary),password:secret.password},connection.key);
    binary=""; secret.pfxBytes.fill(0); secret.password="";
    const latest = await exactActiveCertificate(owner,scope);
    const binding = await resolveFiscalActivationConnector(owner);
    if (!latest || latest.cipherSha256!==active.cipherSha256 || !binding.ready || binding.url!==connection.url || binding.key!==connection.key) mismatch();
    submitted=true;
    receipt.result=fromRelay(await relay(connection.key,body,48_000));
    receipt.state="concluded";
  } catch (error) {
    receipt.state=submitted && !(error instanceof RelayRefusal)?"unconfirmed":"not_sent";
    receipt.reason=error instanceof RelayRefusal ? error.message : submitted?"A ponte não confirmou o resultado da tentativa. Consulte este registro antes de repetir.":"O Cofre não conseguiu preparar a consulta com o A1 vinculado.";
  } finally {
    if (secret) {secret.pfxBytes.fill(0);secret.password="";}
    connection.key="";
  }
  const persisted = await bucket.put(key,JSON.stringify(receipt),{onlyIf:{etagMatches:reservation.etag}});
  if (!persisted) throw new CatalogError("A gravação do resultado não foi confirmada. Consulte o registro da tentativa.",503);
  return receipt;
}
