import { createHmac } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { extractFiscalTlsMaterial } from "../../../lib/fiscal-certificate-crypto";
import { DFE_OPERATION, dfeEnvelopeKey, signCofreRelay, verifyCofreRelay } from "../../../lib/fiscal-cofre-relay";
import { buildDistNsuRequest, DFE_IDLE_WAIT_MS, nextAllowedAt, normalizeNsu, parseDistResponse, type DfeDocument } from "../../../lib/fiscal-dfe-protocol";
import { openSefazRequest } from "../../../lib/fiscal-sefaz-protocol";
import type { DfeStore } from "./dfe-store";
import { safeHint, type TlsMaterial } from "./transport";

export const DFE_MAX_REQUEST = 256 * 1024;
/** gunzip output per docZip: one NF-e XML is capped at 1 MiB by the NF-e layout rules used in the ERP importer. */
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

export type DfeTarget = "homologation" | "production";
export type DfeBridgeResult = {
  operation: typeof DFE_OPERATION;
  environment: DfeTarget;
  outcome: "completed" | "cooldown" | "duplicate" | "certificate_error" | "transport_error" | "storage_error";
  message: string;
  status: string | null;
  reason: string | null;
  lastNsu: string | null;
  maxNsu: string | null;
  state: "stored" | "empty" | "rate_limited" | "rejected" | null;
  nextAllowedAt: number;
  documents: DfeDocument[];
};
export interface DfeDependencies {
  store: DfeStore;
  transport: (material: TlsMaterial, soap: string, environment: DfeTarget) => Promise<string>;
  extract?: typeof extractFiscalTlsMaterial;
  now?: () => number;
  /** Receives only a fixed error code (never XML, PFX, password or envelope), for the operational log. */
  report?: (code: string) => void;
}
export class DfeRequestRejected extends Error { constructor(readonly status: 400 | 401) { super("DFE_REQUEST_REJECTED"); } }

/** Only fixed codes leave this module: an error code property of our own errors, or a Node system code. */
function errorCode(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
  const detail = error && typeof error === "object" && "detail" in error ? (error as { detail: unknown }).detail : "";
  const base = typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code : "UNKNOWN";
  const hint = error && typeof error === "object" && "hint" in error && typeof (error as { hint: unknown }).hint === "string" ? safeHint((error as { hint: string }).hint) : "";
  const coded = typeof detail === "string" && /^[A-Z0-9_]{2,64}$/.test(detail) ? base + ":" + detail : base;
  return hint ? coded + " | " + hint : coded;
}
const gunzip = async (base64: string) => {
  const bytes = gunzipSync(Buffer.from(base64, "base64"), { maxOutputLength: MAX_DOCUMENT_BYTES });
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
};

/**
 * Handles one authenticated distNSU request from the ERP Worker.
 * Order: HMAC proof → strict body → sealed envelope (A1) → durable per-CNPJ window → certificate check → one mTLS call.
 * Returns the signed JSON body; never logs or stores XML, PFX, password or envelope.
 */
export async function processDfeRequest(rawBody: string, time: string, proof: string, master: string, dependencies: DfeDependencies): Promise<{ body: string; time: string; proof: string }> {
  const now = dependencies.now ?? Date.now, start = now();
  if (!await verifyCofreRelay(master, rawBody, time, proof, start)) throw new DfeRequestRejected(401);
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); } catch { throw new DfeRequestRejected(400); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new DfeRequestRejected(400);
  const input = parsed as Record<string, unknown>;
  // The target environment is part of the HMAC-signed body and selects the envelope key; older Workers omit it (homologation).
  const keys = Object.keys(input).sort().join(",");
  if ((keys !== "envelope,lastNsu,operation" && keys !== "envelope,environment,lastNsu,operation") || input.operation !== DFE_OPERATION || typeof input.envelope !== "string" || typeof input.lastNsu !== "string" || !/^\d{15}$/.test(input.lastNsu)) throw new DfeRequestRejected(400);
  const target: DfeTarget = input.environment === undefined ? "homologation" : input.environment === "homologation" || input.environment === "production" ? input.environment : (() => { throw new DfeRequestRejected(400); })();
  const lastNsu = normalizeNsu(input.lastNsu);
  let opened: Awaited<ReturnType<typeof openSefazRequest>>;
  try { opened = await openSefazRequest(JSON.parse(input.envelope), await dfeEnvelopeKey(master, target), start); }
  catch { throw new DfeRequestRejected(401); }
  const { envelope, secret } = opened;
  let pfx: Buffer | undefined, material: Awaited<ReturnType<typeof extractFiscalTlsMaterial>> | undefined;
  const base = (outcome: DfeBridgeResult["outcome"], message: string, nextAt: number): DfeBridgeResult => ({ operation: DFE_OPERATION, environment: target, outcome, message, status: null, reason: null, lastNsu: null, maxNsu: null, state: null, nextAllowedAt: nextAt, documents: [] });
  const sign = async (result: DfeBridgeResult) => { const body = JSON.stringify(result), stamp = String(now()); return { body, time: stamp, proof: await signCofreRelay(master, body, stamp) }; };
  try {
    // The sealed context keeps the fixed status-service shape; the target comes from the signed body (see fiscal-cofre-relay).
    if (envelope.context.environment !== "homologation") throw new DfeRequestRejected(400);
    const digest = createHmac("sha256", Buffer.from(master, "base64")).update(JSON.stringify([envelope.requestId, envelope.context.companyCnpj, envelope.context.certificateFingerprint, lastNsu])).digest("hex");
    let claim;
    try { claim = await dependencies.store.claim({ siteId: envelope.context.siteId, ownerScope: envelope.context.ownerScope, cnpj: envelope.context.companyCnpj, environment: target, requestId: envelope.requestId, digest }, start); }
    catch { return sign(base("storage_error", "Não foi possível reservar a consulta com segurança. Nada foi enviado à SEFAZ.", start)); }
    if (claim.kind === "conflict") throw new DfeRequestRejected(400);
    if (claim.kind === "cooldown") return sign(base("cooldown", "A SEFAZ exige aguardar antes de consultar este CNPJ de novo (NT 2014.002).", claim.nextAllowedAt));
    if (claim.kind === "duplicate") return sign(base("duplicate", "Esta consulta já foi feita. Consulte de novo a partir do último NSU guardado, depois do horário liberado.", claim.nextAllowedAt));
    let result: DfeBridgeResult;
    try {
      pfx = Buffer.from(secret.pfxBase64, "base64");
      material = await (dependencies.extract ?? extractFiscalTlsMaterial)(pfx, secret.password, envelope.context.companyCnpj, new Date(now()));
      const valid = material.validation.fingerprintSha256 === envelope.context.certificateFingerprint && material.validation.certificateCnpj === envelope.context.companyCnpj && Date.parse(material.validation.validFrom) <= now() && Date.parse(material.validation.validTo) > now();
      if (!valid) result = base("certificate_error", "O certificado não corresponde ao CNPJ vinculado ou está fora da validade. Nada foi enviado à SEFAZ.", start);
      else {
        try {
          let soap: string;
          try { soap = await dependencies.transport(material, buildDistNsuRequest({ environment: target, authorUf: "35", cnpj: envelope.context.companyCnpj, lastNsu }), target); }
          catch (error) { dependencies.report?.("transport:" + errorCode(error)); throw error; }
          let response: Awaited<ReturnType<typeof parseDistResponse>>;
          try { response = await parseDistResponse(soap, gunzip); }
          catch (error) { dependencies.report?.("response:" + errorCode(error)); throw error; }
          if (response.environment !== target) { dependencies.report?.("response:ENVIRONMENT_MISMATCH"); throw new Error("ENVIRONMENT_MISMATCH"); }
          result = { ...base("completed", response.reason, nextAllowedAt(response, now())), status: response.status, reason: response.reason, lastNsu: response.lastNsu || null, maxNsu: response.maxNsu || null, state: response.state, documents: response.documents };
        } catch {
          // Outcome unknown: keep the CNPJ locked for the whole NT idle window to avoid cStat 656.
          result = base("transport_error", "Não foi possível confirmar a resposta da SEFAZ. A próxima consulta fica liberada depois de 1 hora.", now() + DFE_IDLE_WAIT_MS);
        }
      }
    } catch { result = base("certificate_error", "O certificado não pôde ser aberto para esta consulta. Nada foi enviado à SEFAZ.", start); }
    try {
      const released = result.outcome === "certificate_error" ? now() : result.nextAllowedAt;
      if (!await dependencies.store.complete(claim, { status: result.status ?? result.outcome, lastNsu: result.lastNsu ?? lastNsu, documents: result.documents.length }, released, now())) throw new Error("COMMIT");
    } catch { /* The window stays locked by the claim; the result is still returned to the Worker, which persists it. */ }
    return sign(result);
  } finally {
    pfx?.fill(0); secret.password = ""; secret.pfxBase64 = "";
    if (material) { material.privateKeyPem = ""; material.certificateChainPem = ""; }
  }
}
