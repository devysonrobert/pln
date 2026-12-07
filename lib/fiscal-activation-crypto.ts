import { CatalogError } from "./catalog-auth";
import {
  FISCAL_ACTIVATION_PROJECT_ID, FISCAL_ACTIVATION_REGION, FISCAL_ACTIVATION_FUNCTION_NAME, FISCAL_ACTIVATION_SITE_ID,
  FISCAL_ACTIVATION_SECRET_NAME, FISCAL_ACTIVATION_EXPECTED_URL, FISCAL_ACTIVATION_SCHEMA,
  FISCAL_ACTIVATION_LIMITS, type FiscalActivationHeader, type FiscalActivationEnvelope,
} from "./fiscal-activation-types";

const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const HEADER_FIELDS = ["schema", "siteId", "ownerScope", "projectId", "region", "functionName", "expectedUrl", "secretName", "secretVersion", "publicKeyFingerprintSha256", "createdAt"] as const;
const ENCRYPTION_FIELDS = ["algorithm", "keyWrapping", "iv", "tag", "wrappedKey", "ciphertext"] as const;
const invalid = (): never => { throw new CatalogError("Não foi possível validar este arquivo de ativação. Ele pode pertencer a outra preparação. Gere o arquivo com o pacote atual; o segredo do Google será reaproveitado."); };
const unavailable = (): never => { throw new CatalogError("A importação de ativação ainda não está disponível neste ambiente.", 503); };

function object(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid();
  const prototype = Object.getPrototypeOf(raw), keys = Object.keys(raw);
  if ((prototype !== Object.prototype && prototype !== null) || keys.length !== fields.length || keys.some(key => !fields.includes(key))) return invalid();
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(raw, key); if (!descriptor?.enumerable || !("value" in descriptor)) return invalid(); }
  return raw as Record<string, unknown>;
}

/** Bounded JSON preflight preserves duplicate-key detection before JSON.parse. */
export function parseFiscalActivationJson(value: string, maximum: number = FISCAL_ACTIVATION_LIMITS.envelopeBytes): unknown {
  if (typeof value !== "string" || value.length > maximum || encoder.encode(value).length > maximum) return invalid();
  let position = 0, nodes = 0;
  const whitespace = () => { while (position < value.length && /[\x20\t\r\n]/.test(value[position])) position++; };
  const string = (): string => {
    if (value[position] !== '"') return invalid();
    const start = position++;
    while (position < value.length) {
      const char = value[position++];
      if (char === '"') { try { return JSON.parse(value.slice(start, position)) as string; } catch { return invalid(); } }
      if (char === "\\") position++;
      else if (char.charCodeAt(0) < 32) return invalid();
    }
    return invalid();
  };
  const item = (depth: number): void => {
    whitespace();
    if (++nodes > 96 || depth > 5) return invalid();
    if (value[position] === "{") {
      position++; whitespace(); const seen = new Set<string>();
      if (value[position] === "}") { position++; return; }
      while (position < value.length) {
        const key = string();
        if (seen.has(key) || key.length > 100 || ["__proto__", "constructor", "prototype"].includes(key)) return invalid();
        seen.add(key); whitespace(); if (value[position++] !== ":") return invalid();
        item(depth + 1); whitespace(); const separator = value[position++];
        if (separator === "}") return;
        if (separator !== ",") return invalid();
        whitespace();
      }
      return invalid();
    }
    if (value[position] === '"') { string(); return; }
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(value.slice(position));
    if (!token) return invalid();
    if (!/^(true|false|null)$/.test(token[0]) && !Number.isFinite(Number(token[0]))) return invalid();
    position += token[0].length;
  };
  item(0); whitespace(); if (position !== value.length) return invalid();
  try { return JSON.parse(value); } catch { return invalid(); }
}

function base64(value: Uint8Array): string { let text = ""; for (const byte of value) text += String.fromCharCode(byte); return btoa(text); }
function unbase64(value: unknown, maximum: number, minimum = maximum): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || !value.length || value.length > 4 * Math.ceil(maximum / 3) || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return invalid();
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0)); } catch { return invalid(); }
  if (bytes.length < minimum || bytes.length > maximum || base64(bytes) !== value) { bytes.fill(0); return invalid(); }
  return bytes;
}
export function isFiscalBridgeKey(value: unknown): value is string {
  try { const bytes = unbase64(value, 32); bytes.fill(0); return true; } catch { return false; }
}
export async function fiscalActivationHash(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), byte => byte.toString(16).padStart(2, "0")).join("");
}
export async function fiscalActivationOwnerScope(owner: string): Promise<string> {
  return fiscalActivationHash(JSON.stringify(["PLN-FISCAL-ACTIVATION", FISCAL_ACTIVATION_SITE_ID, owner]));
}
function header(value: Record<string, unknown>): FiscalActivationHeader {
  if (value.schema !== FISCAL_ACTIVATION_SCHEMA || value.siteId !== FISCAL_ACTIVATION_SITE_ID || typeof value.ownerScope !== "string" || !/^[a-f0-9]{64}$/.test(value.ownerScope) || value.projectId !== FISCAL_ACTIVATION_PROJECT_ID || value.region !== FISCAL_ACTIVATION_REGION || value.functionName !== FISCAL_ACTIVATION_FUNCTION_NAME || value.expectedUrl !== FISCAL_ACTIVATION_EXPECTED_URL || value.secretName !== FISCAL_ACTIVATION_SECRET_NAME) return invalid();
  if (typeof value.secretVersion !== "string" || !/^[1-9][0-9]{0,19}$/.test(value.secretVersion) || typeof value.publicKeyFingerprintSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.publicKeyFingerprintSha256) || typeof value.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt)) return invalid();
  try { if (new Date(value.createdAt).toISOString() !== value.createdAt) return invalid(); } catch { return invalid(); }
  // This exact order is the bootstrap v2 AES-GCM AAD and RSA-OAEP label.
  return { schema: FISCAL_ACTIVATION_SCHEMA, siteId: FISCAL_ACTIVATION_SITE_ID, ownerScope: value.ownerScope, projectId: FISCAL_ACTIVATION_PROJECT_ID, region: FISCAL_ACTIVATION_REGION, functionName: FISCAL_ACTIVATION_FUNCTION_NAME, expectedUrl: FISCAL_ACTIVATION_EXPECTED_URL, secretName: FISCAL_ACTIVATION_SECRET_NAME, secretVersion: value.secretVersion, publicKeyFingerprintSha256: value.publicKeyFingerprintSha256, createdAt: value.createdAt };
}
export function validateFiscalActivationEnvelope(raw: unknown): FiscalActivationEnvelope {
  const value = object(typeof raw === "string" ? parseFiscalActivationJson(raw) : raw, [...HEADER_FIELDS, "encryption"]);
  const metadata = header(value), encryption = object(value.encryption, ENCRYPTION_FIELDS);
  if (encryption.algorithm !== "AES-256-GCM" || encryption.keyWrapping !== "RSA-OAEP-SHA256") return invalid();
  for (const [field, maximum, minimum] of [["iv", 12, 12], ["tag", 16, 16], ["wrappedKey", 512, 384], ["ciphertext", FISCAL_ACTIVATION_LIMITS.plaintextBytes, 1]] as const) unbase64(encryption[field], maximum, minimum).fill(0);
  const result: FiscalActivationEnvelope = { ...metadata, encryption: { algorithm: "AES-256-GCM", keyWrapping: "RSA-OAEP-SHA256", iv: encryption.iv as string, tag: encryption.tag as string, wrappedKey: encryption.wrappedKey as string, ciphertext: encryption.ciphertext as string } };
  if (encoder.encode(JSON.stringify(result)).length > FISCAL_ACTIVATION_LIMITS.envelopeBytes) return invalid();
  return result;
}
function pem(raw: unknown, label: "PUBLIC KEY" | "PRIVATE KEY", maximum: number): Uint8Array<ArrayBuffer> {
  if (typeof raw !== "string" || raw.length > maximum || encoder.encode(raw).length > maximum) return unavailable();
  const value = raw.trim(), beginning = `-----BEGIN ${label}-----`, ending = `-----END ${label}-----`;
  if (!value.startsWith(beginning + "\n") || !value.endsWith("\n" + ending)) return unavailable();
  const body = value.slice(beginning.length + 1, -(ending.length + 1));
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(body)) return unavailable();
  try { return unbase64(body.replace(/[\r\n]/g, ""), maximum, 128); } catch { return unavailable(); }
}
export type FiscalActivationRecipient = { privateKey: CryptoKey; modulusBytes: number; publicKeyPem: string; publicKeyFingerprintSha256: string };
/** Runtime-only recipient. No private PEM or decrypted bridge key is returned by any API. */
export async function loadFiscalActivationRecipient(privatePem: unknown, publicPem: unknown): Promise<FiscalActivationRecipient> {
  let privateDer: Uint8Array<ArrayBuffer> | undefined, publicDer: Uint8Array<ArrayBuffer> | undefined, challenge: Uint8Array<ArrayBuffer> | undefined, opened: Uint8Array<ArrayBuffer> | undefined;
  try {
    privateDer = pem(privatePem, "PRIVATE KEY", FISCAL_ACTIVATION_LIMITS.privatePemBytes);
    publicDer = pem(publicPem, "PUBLIC KEY", FISCAL_ACTIVATION_LIMITS.publicPemBytes);
    const algorithm = { name: "RSA-OAEP", hash: "SHA-256" };
    const [privateKey, publicKey] = await Promise.all([
      crypto.subtle.importKey("pkcs8", privateDer, algorithm, false, ["decrypt"]),
      crypto.subtle.importKey("spki", publicDer, algorithm, false, ["encrypt"]),
    ]);
    const privateAlgorithm = privateKey.algorithm as RsaHashedKeyAlgorithm, publicAlgorithm = publicKey.algorithm as RsaHashedKeyAlgorithm;
    if (![3072, 4096].includes(publicAlgorithm.modulusLength) || privateAlgorithm.modulusLength !== publicAlgorithm.modulusLength || base64(publicAlgorithm.publicExponent) !== "AQAB" || base64(privateAlgorithm.publicExponent) !== "AQAB") return unavailable();
    challenge = crypto.getRandomValues(new Uint8Array(32));
    const checkAlgorithm = { name: "RSA-OAEP", label: encoder.encode("PLN-FISCAL-ACTIVATION-RECIPIENT-v1") };
    const sealed = await crypto.subtle.encrypt(checkAlgorithm, publicKey, challenge);
    opened = new Uint8Array(await crypto.subtle.decrypt(checkAlgorithm, privateKey, sealed));
    let difference = opened.length ^ challenge.length; for (let index = 0; index < challenge.length; index++) difference |= challenge[index] ^ (opened[index] ?? 0);
    if (difference) return unavailable();
    const canonicalPublic = base64(publicDer).match(/.{1,64}/g)!.join("\n");
    return { privateKey, modulusBytes: publicAlgorithm.modulusLength / 8, publicKeyPem: `-----BEGIN PUBLIC KEY-----\n${canonicalPublic}\n-----END PUBLIC KEY-----\n`, publicKeyFingerprintSha256: await fiscalActivationHash(publicDer) };
  } catch { return unavailable(); }
  finally { privateDer?.fill(0); publicDer?.fill(0); challenge?.fill(0); opened?.fill(0); }
}

export async function openFiscalActivation(raw: unknown, recipient: FiscalActivationRecipient, ownerScope: string, vaultKey?: string): Promise<{ envelope: FiscalActivationEnvelope; key: string }> {
  let contentKey: Uint8Array<ArrayBuffer> | undefined, plaintext: Uint8Array<ArrayBuffer> | undefined;
  try {
    const envelope = validateFiscalActivationEnvelope(raw), metadata = header(envelope);
    if (metadata.publicKeyFingerprintSha256 !== recipient.publicKeyFingerprintSha256 || metadata.ownerScope !== ownerScope) return invalid();
    const aad = encoder.encode(JSON.stringify(metadata)), encryption = envelope.encryption;
    const wrappedKey = unbase64(encryption.wrappedKey, recipient.modulusBytes);
    contentKey = new Uint8Array(await crypto.subtle.decrypt({ name: "RSA-OAEP", label: aad }, recipient.privateKey, wrappedKey));
    if (contentKey.length !== 32) return invalid();
    const aesKey = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["decrypt"]);
    const ciphertext = unbase64(encryption.ciphertext, FISCAL_ACTIVATION_LIMITS.plaintextBytes, 1), tag = unbase64(encryption.tag, 16), authenticated = new Uint8Array(ciphertext.length + tag.length);
    authenticated.set(ciphertext); authenticated.set(tag, ciphertext.length);
    plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", tagLength: 128, iv: unbase64(encryption.iv, 12), additionalData: aad }, aesKey, authenticated));
    if (plaintext.length > FISCAL_ACTIVATION_LIMITS.plaintextBytes) return invalid();
    const parsed = object(parseFiscalActivationJson(decoder.decode(plaintext), FISCAL_ACTIVATION_LIMITS.plaintextBytes), [...HEADER_FIELDS, "bridgeKeyBase64"]);
    for (const field of HEADER_FIELDS) if (parsed[field] !== metadata[field]) return invalid();
    if (!isFiscalBridgeKey(parsed.bridgeKeyBase64) || parsed.bridgeKeyBase64 === vaultKey) return invalid();
    return { envelope, key: parsed.bridgeKeyBase64 };
  } catch { return invalid(); }
  finally { contentKey?.fill(0); plaintext?.fill(0); }
}
