import { createHmac, createPrivateKey, createPublicKey, sign, X509Certificate } from "node:crypto";
import { extractFiscalTlsMaterial } from "../../../lib/fiscal-certificate-crypto";
import { MANIFEST_OPERATION, manifestEnvelopeKey, signCofreRelay, verifyCofreRelay } from "../../../lib/fiscal-cofre-relay";
import { buildCienciaRequest, MANIFEST_BATCH_LIMIT, parseCienciaResponse, type CienciaOutcome } from "../../../lib/fiscal-manifest-protocol";
import { openSefazRequest } from "../../../lib/fiscal-sefaz-protocol";
import type { DfeStore } from "./dfe-store";
import type { DfeTarget } from "./dfe";
import { safeHint, type TlsMaterial } from "./transport";

export const MANIFEST_MAX_REQUEST = 32 * 1024;
export type ManifestBridgeResult = {
  operation: typeof MANIFEST_OPERATION;
  environment: DfeTarget;
  outcome: "completed" | "duplicate" | "busy" | "certificate_error" | "transport_error" | "storage_error";
  message: string;
  status: string | null;
  events: CienciaOutcome[];
};
export interface ManifestDependencies {
  store: DfeStore;
  transport: (material: TlsMaterial, soap: string, environment: DfeTarget) => Promise<string>;
  extract?: typeof extractFiscalTlsMaterial;
  now?: () => number;
  report?: (code: string) => void;
}
export class ManifestRequestRejected extends Error { constructor(readonly status: 400 | 401) { super("MANIFEST_REQUEST_REJECTED"); } }

function errorCode(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
  const detail = error && typeof error === "object" && "detail" in error ? (error as { detail: unknown }).detail : "";
  const base = typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code : "UNKNOWN";
  const hint = error && typeof error === "object" && "hint" in error && typeof (error as { hint: unknown }).hint === "string" ? safeHint((error as { hint: string }).hint) : "";
  const coded = typeof detail === "string" && /^[A-Z0-9_]{2,64}$/.test(detail) ? base + ":" + detail : base;
  return hint ? coded + " | " + hint : coded;
}

/** The A1 leaf is the chain certificate whose public key matches the private key. */
export function leafCertificateBase64(material: TlsMaterial): string {
  const expected = createPublicKey(createPrivateKey(material.privateKeyPem)).export({ type: "spki", format: "der" });
  for (const block of material.certificateChainPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []) {
    const certificate = new X509Certificate(block);
    if (Buffer.from(certificate.publicKey.export({ type: "spki", format: "der" })).equals(Buffer.from(expected))) return certificate.raw.toString("base64");
  }
  throw new Error("LEAF_NOT_FOUND");
}

/**
 * Ciência da Operação (210210) for up to 20 keys of the envelope's company. Same order of checks as distNSU:
 * HMAC proof → strict body → sealed envelope (A1) → durable per-request claim → certificate check → one mTLS call.
 * The claim uses its own Firestore window ("<env>:manifest"), released right after the call: events have no NT wait,
 * and a repeated event only returns 573 (duplicidade), which the ERP reads as already registered.
 */
export async function processManifestRequest(rawBody: string, time: string, proof: string, master: string, dependencies: ManifestDependencies): Promise<{ body: string; time: string; proof: string }> {
  const now = dependencies.now ?? Date.now, start = now();
  if (!await verifyCofreRelay(master, rawBody, time, proof, start)) throw new ManifestRequestRejected(401);
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); } catch { throw new ManifestRequestRejected(400); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ManifestRequestRejected(400);
  const input = parsed as Record<string, unknown>;
  if (Object.keys(input).sort().join(",") !== "batchId,envelope,environment,keys,operation" || input.operation !== MANIFEST_OPERATION || typeof input.envelope !== "string" ||
    (input.environment !== "homologation" && input.environment !== "production") || typeof input.batchId !== "string" || !/^\d{1,15}$/.test(input.batchId) ||
    !Array.isArray(input.keys) || !input.keys.length || input.keys.length > MANIFEST_BATCH_LIMIT || !input.keys.every(k => typeof k === "string" && /^\d{44}$/.test(k)) || new Set(input.keys).size !== input.keys.length)
    throw new ManifestRequestRejected(400);
  const target = input.environment as DfeTarget, keys = input.keys as string[], batchId = input.batchId;
  let opened: Awaited<ReturnType<typeof openSefazRequest>>;
  try { opened = await openSefazRequest(JSON.parse(input.envelope), await manifestEnvelopeKey(master, target), start); }
  catch { throw new ManifestRequestRejected(401); }
  const { envelope, secret } = opened;
  let pfx: Buffer | undefined, material: Awaited<ReturnType<typeof extractFiscalTlsMaterial>> | undefined;
  const base = (outcome: ManifestBridgeResult["outcome"], message: string): ManifestBridgeResult => ({ operation: MANIFEST_OPERATION, environment: target, outcome, message, status: null, events: [] });
  const signed = async (result: ManifestBridgeResult) => { const body = JSON.stringify(result), stamp = String(now()); return { body, time: stamp, proof: await signCofreRelay(master, body, stamp) }; };
  try {
    if (envelope.context.environment !== "homologation") throw new ManifestRequestRejected(400);
    const digest = createHmac("sha256", Buffer.from(master, "base64")).update(JSON.stringify([envelope.requestId, envelope.context.companyCnpj, envelope.context.certificateFingerprint, batchId, keys])).digest("hex");
    let claim;
    try { claim = await dependencies.store.claim({ siteId: envelope.context.siteId, ownerScope: envelope.context.ownerScope, cnpj: envelope.context.companyCnpj, environment: target + ":manifest", requestId: envelope.requestId, digest }, start); }
    catch { return signed(base("storage_error", "Não foi possível reservar o envio com segurança. Nada foi enviado à SEFAZ.")); }
    if (claim.kind === "conflict") throw new ManifestRequestRejected(400);
    if (claim.kind === "cooldown") return signed(base("busy", "Outro envio de ciência deste CNPJ está em andamento. Tente de novo em alguns minutos."));
    if (claim.kind === "duplicate") return signed(base("duplicate", "Este envio já foi feito. Atualize a lista para ver o resultado."));
    let result: ManifestBridgeResult;
    try {
      pfx = Buffer.from(secret.pfxBase64, "base64");
      material = await (dependencies.extract ?? extractFiscalTlsMaterial)(pfx, secret.password, envelope.context.companyCnpj, new Date(now()));
      const valid = material.validation.fingerprintSha256 === envelope.context.certificateFingerprint && material.validation.certificateCnpj === envelope.context.companyCnpj && Date.parse(material.validation.validFrom) <= now() && Date.parse(material.validation.validTo) > now();
      if (!valid) result = base("certificate_error", "O certificado não corresponde ao CNPJ vinculado ou está fora da validade. Nada foi enviado à SEFAZ.");
      else {
        const key = material.privateKeyPem;
        const soap = await buildCienciaRequest({ environment: target, cnpj: envelope.context.companyCnpj, keys, batchId, now: now(), certificateBase64: leafCertificateBase64(material),
          sign: async canonical => sign("RSA-SHA1", Buffer.from(canonical, "utf8"), key).toString("base64") });
        try {
          let response: string;
          try { response = await dependencies.transport(material, soap, target); }
          catch (error) { dependencies.report?.("manifest_transport:" + errorCode(error)); throw error; }
          let parsedResponse: ReturnType<typeof parseCienciaResponse>;
          try { parsedResponse = parseCienciaResponse(response); }
          catch (error) { dependencies.report?.("manifest_response:" + errorCode(error)); throw error; }
          if (parsedResponse.environment !== target) { dependencies.report?.("manifest_response:ENVIRONMENT_MISMATCH"); throw new Error("ENVIRONMENT_MISMATCH"); }
          result = { ...base("completed", parsedResponse.reason), status: parsedResponse.status, events: parsedResponse.events.filter(e => keys.includes(e.key)) };
        } catch {
          result = base("transport_error", "Não foi possível confirmar a resposta da SEFAZ. Reenviar é seguro: um evento já registrado volta como duplicidade.");
        }
      }
    } catch { result = base("certificate_error", "O certificado não pôde ser aberto para este envio. Nada foi enviado à SEFAZ."); }
    try {
      if (!await dependencies.store.complete(claim, { status: result.status ?? result.outcome, lastNsu: "000000000000000", documents: result.events.length }, now(), now())) throw new Error("COMMIT");
    } catch { /* The window stays locked for the in-flight period; the result still reaches the Worker. */ }
    return signed(result);
  } finally {
    pfx?.fill(0); secret.password = ""; secret.pfxBase64 = "";
    if (material) { material.privateKeyPem = ""; material.certificateChainPem = ""; }
  }
}
