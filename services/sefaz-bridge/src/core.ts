import { createHmac, hkdfSync } from "node:crypto";
import { extractFiscalTlsMaterial } from "../../../lib/fiscal-certificate-crypto";
import { openSefazRequest, sealSefazResponse, validateSefazStatusResult, SefazProtocolError } from "../../../lib/fiscal-sefaz-protocol";
import type { SefazBridgeContext, SefazBridgeEnvelope, SefazBridgeSecret, SefazStatusResult } from "../../../lib/fiscal-sefaz-types";
import type { ReplayStore } from "./replay-store";
import { SefazTransportError, type TlsMaterial } from "./transport";

export interface BridgeDependencies {
  store: ReplayStore;
  transport: (material: TlsMaterial) => Promise<SefazStatusResult>;
  extract?: typeof extractFiscalTlsMaterial;
  now?: () => number;
}
export function bridgeFailure(outcome: SefazStatusResult["outcome"], code: string, message: string, now: number, durationMs = 0): SefazStatusResult {
  return { outcome, code, message, cStat: null, xMotivo: null, tpAmb: null, cUF: null, verAplic: null, receivedAt: new Date(now).toISOString(), sefazTimestamp: null, durationMs: Math.min(120_000, Math.max(0, Math.round(durationMs))) };
}
function digestRequest(context: SefazBridgeContext, requestId: string, secret: SefazBridgeSecret, key: string) {
  const source = Buffer.from(key, "base64");
  const digestKey = Buffer.from(hkdfSync("sha256", source, "PLN-SEFAZ-BRIDGE-v1", "semantic-idempotency-hmac", 32));
  source.fill(0);
  // Explicit key order: a fresh IV/TTL may replay a completed semantic request, but no field may change.
  const identity = [requestId, context.siteId, context.ownerScope, context.companyId, context.companyCnpj, context.companyRevision,
    context.certificateId, context.certificateFingerprint, context.environment, context.authorizer, context.model,
    context.operation, context.configurationVersion, secret.pfxBase64, secret.password];
  try { return createHmac("sha256", digestKey).update(JSON.stringify(identity)).digest("hex"); }
  finally { digestKey.fill(0); }
}

export async function processBridgeEnvelope(raw: unknown, key: string, dependencies: BridgeDependencies): Promise<SefazBridgeEnvelope> {
  const now = dependencies.now ?? Date.now, start = now();
  // Authentication and bounded schema checks happen before any persistence or TLS operation.
  const { envelope, secret } = await openSefazRequest(raw, key, start);
  let pfx: Buffer | undefined, material: Awaited<ReturnType<typeof extractFiscalTlsMaterial>> | undefined;
  const reply = (result: SefazStatusResult) => sealSefazResponse(envelope, validateSefazStatusResult(result), key, now());
  try {
    if (start >= envelope.expiresAt) throw new SefazProtocolError("SEFAZ_PROTOCOL_EXPIRED", "A autorização desta consulta expirou.");
    const digest = digestRequest(envelope.context, envelope.requestId, secret, key);
    let claim;
    try { claim = await dependencies.store.claim(envelope.context, envelope.requestId, digest, start); }
    catch { return reply(bridgeFailure("transport_error", "BRIDGE_STORAGE_UNAVAILABLE", "Não foi possível reservar esta consulta com segurança. Nenhuma chamada à SEFAZ foi iniciada.", now())); }
    if (claim.kind === "completed") return reply(claim.result);
    if (claim.kind === "conflict") return reply(bridgeFailure("protocol_error", "BRIDGE_REQUEST_CONFLICT", "Este identificador pertence a uma consulta diferente.", now()));
    if (claim.kind === "processing") return reply(bridgeFailure("indeterminate", "BRIDGE_PROCESSING", "Esta consulta já foi reservada. Ela não será transmitida novamente com o mesmo identificador.", now()));
    if (claim.kind === "cooldown") return reply(bridgeFailure("indeterminate", "BRIDGE_COOLDOWN", "Aguarde o intervalo mínimo de três minutos entre consultas deste CNPJ.", now()));
    let result: SefazStatusResult;
    try {
      pfx = Buffer.from(secret.pfxBase64, "base64");
      material = await (dependencies.extract ?? extractFiscalTlsMaterial)(pfx, secret.password, envelope.context.companyCnpj, new Date(now()));
      if (material.validation.fingerprintSha256 !== envelope.context.certificateFingerprint || material.validation.certificateCnpj !== envelope.context.companyCnpj || Date.parse(material.validation.validFrom) > now() || Date.parse(material.validation.validTo) <= now()) {
        result = bridgeFailure("certificate_error", "BRIDGE_CERTIFICATE_MISMATCH", "O certificado não corresponde ao vínculo ou não está no período de validade.", now());
      } else {
        // Leave time for the 30s total network deadline and durable completion within the 60s function limit.
        if (now() - start > 15_000 || now() + 30_000 >= envelope.expiresAt) result = bridgeFailure("transport_error", "BRIDGE_PREPARATION_TIMEOUT", "A preparação ou autorização não permite concluir a consulta no prazo. Nenhuma chamada à SEFAZ foi iniciada.", now());
        else {
          try { result = validateSefazStatusResult(await dependencies.transport(material)); }
          catch (error) {
            const code = error instanceof SefazTransportError ? error.code : "BRIDGE_INVALID_RESPONSE";
            result = bridgeFailure(code === "BRIDGE_INVALID_RESPONSE" || code === "BRIDGE_RESPONSE_LIMIT" || code === "BRIDGE_RESPONSE_ENCODING" ? "protocol_error" : "transport_error", code,
              "Não foi possível confirmar uma resposta válida da SEFAZ-SP. Nenhuma nota ou evento fiscal foi enviado.", now(), now() - start);
          }
        }
      }
    } catch { result = bridgeFailure("certificate_error", "BRIDGE_CERTIFICATE_INVALID", "O certificado não pôde ser validado para esta consulta.", now()); }
    try {
      if (await dependencies.store.complete(claim, result, now())) return reply(result);
    } catch { /* A lost commit is not proof of success or permission to retransmit. */ }
    return reply(bridgeFailure("indeterminate", "BRIDGE_COMMIT_UNCONFIRMED", "A consulta pode ter sido executada, mas seu resultado não foi confirmado no controle de tentativas. O mesmo identificador não será retransmitido.", now(), now() - start));
  } finally {
    pfx?.fill(0); secret.password = ""; secret.pfxBase64 = "";
    if (material) { material.privateKeyPem = ""; material.certificateChainPem = ""; }
  }
}
