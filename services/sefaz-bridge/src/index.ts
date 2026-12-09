import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret, defineString } from "firebase-functions/params";
import { onRequest } from "firebase-functions/v2/https";
import { FirestoreReplayStore } from "./replay-store";
import { createSefazTransport } from "./transport";
import { processBridgeEnvelope } from "./core";
import { DFE_MAX_REQUEST, DfeRequestRejected, processDfeRequest } from "./dfe";
import { FirestoreDfeStore } from "./dfe-store";
import { createDfeTransport } from "./dfe-transport";
import { MANIFEST_MAX_REQUEST, ManifestRequestRejected, processManifestRequest } from "./manifest";
import { MANIFEST_ENDPOINTS, MANIFEST_SOAP_ACTION } from "../../../lib/fiscal-manifest-protocol";
import { SefazProtocolError } from "../../../lib/fiscal-sefaz-protocol";

const bridgeKey = defineSecret("PLN_FISCAL_BRIDGE_KEY_V1");
const runtimeServiceAccount = defineString("PLN_FISCAL_SERVICE_ACCOUNT", { description: "Conta de serviço dedicada ao bridge, com acesso ao Firestore e somente ao secret do bridge. Informe o e-mail completo; não envie chave JSON." });
const MAX_REQUEST = 256 * 1024, MAX_ENCRYPTED_RESPONSE = 16 * 1024;

export const sefazHomologationStatus = onRequest({
  region: "southamerica-east1", memory: "512MiB", cpu: 1, minInstances: 0, maxInstances: 2,
  concurrency: 4, timeoutSeconds: 60, invoker: "public", cors: false, secrets: [bridgeKey], serviceAccount: runtimeServiceAccount,
}, async (request, response) => {
  response.set({ "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" });
  if (request.method !== "POST") { response.set("Allow", "POST").status(405).json({ error: "Método não permitido." }); return; }
  if (!/^application\/json(?:\s*;|$)/i.test(request.get("content-type") ?? "")) { response.status(415).json({ error: "Envie o envelope JSON autenticado." }); return; }
  if (!request.rawBody || request.rawBody.length > MAX_REQUEST) { response.status(413).json({ error: "Requisição excede o limite." }); return; }
  const key = bridgeKey.value();
  if (!key || !/^[A-Za-z0-9+/]{43}=$/.test(key) || Buffer.from(key, "base64").length !== 32 || Buffer.from(key, "base64").toString("base64") !== key) { response.status(503).json({ error: "Serviço fiscal não configurado." }); return; }
  if (request.path === "/cofre-manifest") {
    // Ciência da Operação (210210), NFeRecepcaoEvento4 do Ambiente Nacional. Same secret, separate HKDF domain.
    if (request.rawBody.length > MANIFEST_MAX_REQUEST) { response.status(413).json({ error: "Requisição excede o limite." }); return; }
    try {
      if (!getApps().length) initializeApp();
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(request.rawBody);
      const signed = await processManifestRequest(raw, request.get("x-pln-time") ?? "", request.get("x-pln-proof") ?? "", key, { store: new FirestoreDfeStore(getFirestore()),
        transport: createDfeTransport(undefined, MANIFEST_ENDPOINTS, MANIFEST_SOAP_ACTION), report: code => console.warn(JSON.stringify({ event: "cofre_manifest_failure", code })) });
      response.set({ "X-PLN-Time": signed.time, "X-PLN-Proof": signed.proof }).type("application/json").status(200).send(signed.body);
    } catch (error) {
      const status = error instanceof ManifestRequestRejected ? error.status : 503;
      response.status(status).json({ error: status === 503 ? "Não foi possível concluir o envio da ciência." : "Requisição não autorizada ou inválida." });
    }
    return;
  }
  if (request.path === "/cofre-dfe") {
    // Distribuição DF-e (NT 2014.002), homologation or production chosen in the signed body. Same secret, separate HKDF domain per environment.
    if (request.rawBody.length > DFE_MAX_REQUEST) { response.status(413).json({ error: "Requisição excede o limite." }); return; }
    try {
      if (!getApps().length) initializeApp();
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(request.rawBody);
      const signed = await processDfeRequest(raw, request.get("x-pln-time") ?? "", request.get("x-pln-proof") ?? "", key, { store: new FirestoreDfeStore(getFirestore()), transport: createDfeTransport(), report: code => console.warn(JSON.stringify({ event: "cofre_dfe_failure", code })) });
      response.set({ "X-PLN-Time": signed.time, "X-PLN-Proof": signed.proof }).type("application/json").status(200).send(signed.body);
    } catch (error) {
      const status = error instanceof DfeRequestRejected ? error.status : 503;
      response.status(status).json({ error: status === 503 ? "Não foi possível concluir a consulta de documentos." : "Requisição não autorizada ou inválida." });
    }
    return;
  }
  try {
    if (!getApps().length) initializeApp();
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(request.rawBody);
    const result = await processBridgeEnvelope(raw, key, { store: new FirestoreReplayStore(getFirestore()), transport: createSefazTransport() });
    const serialized = JSON.stringify(result);
    if (Buffer.byteLength(serialized) > MAX_ENCRYPTED_RESPONSE) throw new Error("RESPONSE_LIMIT");
    response.type("application/json").status(200).send(serialized);
  } catch (error) {
    // No request body, exception text, PFX, PEM, password or secret is ever written to logs.
    const invalidRequest = error instanceof SefazProtocolError && ["SEFAZ_PROTOCOL_INVALID", "SEFAZ_PROTOCOL_INTEGRITY", "SEFAZ_PROTOCOL_EXPIRED"].includes(error.code);
    response.status(invalidRequest ? 401 : 503).json({ error: invalidRequest ? "Requisição não autorizada ou envelope inválido." : "Não foi possível confirmar a consulta fiscal. Consulte o estado da tentativa no sistema." });
  }
});
