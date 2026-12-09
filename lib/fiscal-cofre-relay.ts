import { sealSefazRequest } from "./fiscal-sefaz-protocol";
import type { SefazBridgeContext, SefazBridgeSecret } from "./fiscal-sefaz-types";
import { DISTRIBUTION_CONSENT, DISTRIBUTION_OPERATION } from "./fiscal-distribution-types";

const enc = new TextEncoder();
const purpose = "PLN-COFRE-SP-HOMOLOGATION-V1";
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (text: string) => Uint8Array.from(atob(text), character => character.charCodeAt(0));

async function derive(master: string, scope: string) {
  const bytes = decode(master);
  try {
    const key = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF", hash:"SHA-256", salt:enc.encode(purpose), info:enc.encode(scope)}, key, 256));
  } finally { bytes.fill(0); }
}

export async function makeCofreBody(context: SefazBridgeContext, requestId: string, key: string, secret: SefazBridgeSecret, master: string) {
  const derived = await derive(master, "cofre_protocol_v1:" + key);
  try {
    const envelope = await sealSefazRequest(context, requestId, secret, b64(derived));
    return JSON.stringify({operation:"cofre_protocol_v1", key, envelope:JSON.stringify(envelope)});
  } finally { derived.fill(0); }
}

async function relayMacKey(master: string) {
  const bytes = await derive(master, "relay-hmac-v1");
  try { return await crypto.subtle.importKey("raw", bytes, {name:"HMAC",hash:"SHA-256"},false, ["sign","verify"]); }
  finally { bytes.fill(0); }
}

export async function sealDistribution(context: SefazBridgeContext, requestId: string, secret: SefazBridgeSecret, master: string) {
  const derived = await derive(master, DISTRIBUTION_OPERATION + ":" + DISTRIBUTION_CONSENT);
  try {
    const envelope = await sealSefazRequest(context, requestId, secret, b64(derived));
    return JSON.stringify({operation:DISTRIBUTION_OPERATION, consent:DISTRIBUTION_CONSENT, envelope:JSON.stringify(envelope)});
  } finally { derived.fill(0); }
}
function proofInput(body: string, time: string) { return enc.encode("pln-cofre-relay-v1\n" + time + "\n" + body); }
export async function signCofreRelay(master: string, body: string, time: string) {
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", await relayMacKey(master), proofInput(body,time))));
}
export async function verifyCofreRelay(master: string, body: string, time: string, signature: string, now = Date.now()) {
  if (!/^\d{13}$/.test(time) || Number(time) > now + 5_000 || Number(time) < now - 30_000 ||
      !/^[a-zA-Z0-9+/]{43}=$/.test(signature)) return false;
  return crypto.subtle.verify("HMAC", await relayMacKey(master), decode(signature), proofInput(body,time));
}

/**
 * DF-e v2: the envelope key is domain-separated from status, from the legacy distribution contract and per SEFAZ environment.
 * The sealed context keeps the fixed status-service shape (environment "homologation"); the target environment travels in the
 * HMAC-signed request body and selects the key, so an envelope sealed for one environment cannot be opened for the other.
 */
export const DFE_OPERATION = "cofre_dfe_v2";
export async function sealDfeRequest(context: SefazBridgeContext, target: "homologation" | "production", requestId: string, secret: SefazBridgeSecret, master: string, now = Date.now()) {
  const derived = await derive(master, DFE_OPERATION + ":" + target);
  try { return JSON.stringify(await sealSefazRequest(context, requestId, secret, b64(derived), now)); }
  finally { derived.fill(0); }
}
/** Same derivation for the bridge side, which opens the envelope with openSefazRequest. */
export async function dfeEnvelopeKey(master: string, environment: string) {
  const derived = await derive(master, DFE_OPERATION + ":" + environment);
  try { return b64(derived); } finally { derived.fill(0); }
}

/** Ciência da Operação: its own operation name and HKDF domain ("cofre_manifest_v1:<environment>"). */
export const MANIFEST_OPERATION = "cofre_manifest_v1";
export async function sealManifestRequest(context: SefazBridgeContext, target: "homologation" | "production", requestId: string, secret: SefazBridgeSecret, master: string, now = Date.now()) {
  const derived = await derive(master, MANIFEST_OPERATION + ":" + target);
  try { return JSON.stringify(await sealSefazRequest(context, requestId, secret, b64(derived), now)); }
  finally { derived.fill(0); }
}
export async function manifestEnvelopeKey(master: string, environment: string) {
  const derived = await derive(master, MANIFEST_OPERATION + ":" + environment);
  try { return b64(derived); } finally { derived.fill(0); }
}
