import { XMLParser, XMLValidator } from "fast-xml-parser";
import { FISCAL_CERTIFICATE_LIMITS } from "./fiscal-certificate-types";
import { normalizeFiscalCnpj } from "./fiscal-xml";
import {
  SEFAZ_SITE_ID, SEFAZ_CONNECTION_VERSION, SEFAZ_BRIDGE_REQUEST_TTL_MS,
  type SefazBridgeContext, type SefazBridgeEnvelope, type SefazBridgeSecret, type SefazStatusResult,
} from "./fiscal-sefaz-types";

export const SEFAZ_PROTOCOL_LIMITS = {
  requestEnvelopeBytes: 256 * 1024, requestPlaintextBytes: 180 * 1024,
  responseEnvelopeBytes: 16 * 1024, responsePlaintextBytes: 8 * 1024,
  soapBytes: 64 * 1024, soapDepth: 12, soapNodes: 128, clockSkewMs: 15_000,
} as const;

export class SefazProtocolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = "SefazProtocolError"; this.code = code; }
}
const fail = (code: string, message: string): never => { throw new SefazProtocolError(code, message); };
const invalid = (): never => fail("SEFAZ_PROTOCOL_INVALID", "A mensagem do conector fiscal não pôde ser validada.");
const xmlInvalid = (): never => fail("SEFAZ_RESPONSE_INVALID", "A resposta recebida não possui a estrutura de status esperada da SEFAZ-SP.");
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX_256 = /^[0-9a-f]{64}$/;
const CONTEXT_FIELDS = ["siteId", "ownerScope", "companyId", "companyCnpj", "companyRevision", "certificateId", "certificateFingerprint", "environment", "authorizer", "model", "operation", "configurationVersion"] as const;
const ENVELOPE_FIELDS = ["version", "keyId", "direction", "requestId", "issuedAt", "expiresAt", "context", "iv", "ciphertext"] as const;
const RESULT_FIELDS = ["outcome", "code", "message", "cStat", "xMotivo", "tpAmb", "cUF", "verAplic", "receivedAt", "sefazTimestamp", "durationMs"] as const;
type JsonObject = Record<string, unknown>;

function object(value: unknown, fields: readonly string[]): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return invalid();
  const keys = Object.keys(value);
  if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) return invalid();
  for (const key of keys) if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable || !("value" in Object.getOwnPropertyDescriptor(value, key)!)) return invalid();
  return value as JsonObject;
}

// JSON.parse alone silently overwrites duplicate object keys. This bounded lexical
// preflight rejects duplicates (including escaped aliases) before normal parsing.
// Only JSON objects/scalars are used by this protocol; arrays are not accepted.
function strictJson(value: string, maximum: number): unknown {
  if (value.length > maximum || encoder.encode(value).length > maximum) return invalid();
  let position = 0, nodes = 0;
  const whitespace = () => { while (position < value.length && /[\x20\t\r\n]/.test(value[position])) position++; };
  const string = (): string => {
    if (value[position] !== '"') return invalid();
    const start = position++;
    while (position < value.length) {
      const char = value[position++];
      if (char === '"') {
        try { return JSON.parse(value.slice(start, position)) as string; } catch { return invalid(); }
      }
      if (char === "\\") position++;
      else if (char.charCodeAt(0) < 32) return invalid();
    }
    return invalid();
  };
  const item = (depth: number): void => {
    whitespace();
    if (++nodes > 128 || depth > 6) return invalid();
    const char = value[position];
    if (char === "{") {
      position++; whitespace(); const seen = new Set<string>();
      if (value[position] === "}") { position++; return; }
      while (position < value.length) {
        const key = string();
        if (seen.has(key) || key.length > 100 || ["__proto__", "constructor", "prototype"].includes(key)) return invalid();
        seen.add(key); whitespace();
        if (value[position++] !== ":") return invalid();
        item(depth + 1); whitespace();
        const separator = value[position++];
        if (separator === "}") return;
        if (separator !== ",") return invalid();
        whitespace();
      }
      return invalid();
    }
    if (char === '"') { string(); return; }
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(value.slice(position));
    if (!token) return invalid();
    position += token[0].length;
  };
  item(0); whitespace();
  if (position !== value.length) return invalid();
  try { return JSON.parse(value); } catch { return invalid(); }
}

function safeString(value: unknown, maximum: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > maximum || (!allowEmpty && !value.length) || /[\u0000-\u001f\u007f]/.test(value)) return invalid();
  return value;
}
function opaque(value: unknown): string {
  const text = safeString(value, 200);
  if (text !== text.trim()) return invalid();
  return text;
}
function clock(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000 - SEFAZ_BRIDGE_REQUEST_TTL_MS) return invalid();
  return value;
}
function binary(value: Uint8Array): string {
  let result = "";
  for (let i = 0; i < value.length; i += 8192) result += String.fromCharCode(...value.subarray(i, i + 8192));
  return result;
}
const base64 = (value: Uint8Array): string => btoa(binary(value));
function unbase64(value: unknown, maximum: number, minimum = 1): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || value.length > 4 * Math.ceil(maximum / 3) || !value.length || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return invalid();
  let result: Uint8Array<ArrayBuffer>;
  try { result = Uint8Array.from(atob(value), char => char.charCodeAt(0)); } catch { return invalid(); }
  if (result.length < minimum || result.length > maximum || base64(result) !== value) return invalid();
  return result;
}

function context(raw: unknown): SefazBridgeContext {
  const value = object(raw, CONTEXT_FIELDS);
  if (value.siteId !== SEFAZ_SITE_ID || value.configurationVersion !== SEFAZ_CONNECTION_VERSION || value.environment !== "homologation" || value.authorizer !== "SP" || value.model !== "55" || value.operation !== "status_service") return invalid();
  const companyCnpj = safeString(value.companyCnpj, 14);
  try { if (normalizeFiscalCnpj(companyCnpj) !== companyCnpj) return invalid(); } catch { return invalid(); }
  if (!Number.isSafeInteger(value.companyRevision) || Number(value.companyRevision) < 1 || !HEX_256.test(safeString(value.certificateFingerprint, 64))) return invalid();
  return {
    siteId: SEFAZ_SITE_ID, ownerScope: opaque(value.ownerScope), companyId: opaque(value.companyId), companyCnpj,
    companyRevision: value.companyRevision as number, certificateId: opaque(value.certificateId), certificateFingerprint: value.certificateFingerprint as string,
    environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: SEFAZ_CONNECTION_VERSION,
  };
}
function secret(raw: unknown): SefazBridgeSecret {
  const value = object(raw, ["pfxBase64", "password"]);
  const pfx = unbase64(value.pfxBase64, FISCAL_CERTIFICATE_LIMITS.fileBytes, 32); pfx.fill(0);
  if (typeof value.password !== "string" || value.password.length > FISCAL_CERTIFICATE_LIMITS.passwordCharacters || value.password.includes("\u0000")) return invalid();
  return { pfxBase64: value.pfxBase64 as string, password: value.password };
}
function envelope(raw: unknown, direction: "request" | "response", now: number): SefazBridgeEnvelope {
  const maximum = direction === "request" ? SEFAZ_PROTOCOL_LIMITS.requestEnvelopeBytes : SEFAZ_PROTOCOL_LIMITS.responseEnvelopeBytes;
  const value = object(typeof raw === "string" ? strictJson(raw, maximum) : raw, ENVELOPE_FIELDS);
  if (value.version !== 1 || value.keyId !== "v1" || value.direction !== direction || !UUID.test(safeString(value.requestId, 36))) return invalid();
  const issuedAt = clock(value.issuedAt as number), expiresAt = clock(value.expiresAt as number);
  // Responses retain the request's absolute expiry. A bridge clock up to 15s
  // behind the caller may therefore report a nominal response span over 90s;
  // it does not extend the original authorization and is checked again below.
  const maximumSpan = SEFAZ_BRIDGE_REQUEST_TTL_MS + (direction === "response" ? SEFAZ_PROTOCOL_LIMITS.clockSkewMs : 0);
  if (expiresAt <= issuedAt || expiresAt - issuedAt > maximumSpan || (direction === "request" && expiresAt - issuedAt !== SEFAZ_BRIDGE_REQUEST_TTL_MS)) return invalid();
  clock(now);
  if (issuedAt > now + SEFAZ_PROTOCOL_LIMITS.clockSkewMs || now >= expiresAt + SEFAZ_PROTOCOL_LIMITS.clockSkewMs) return fail("SEFAZ_PROTOCOL_EXPIRED", "A autorização de conexão expirou. Inicie uma nova tentativa pelo sistema.");
  const iv = unbase64(value.iv, 12, 12), ciphertext = unbase64(value.ciphertext, (direction === "request" ? SEFAZ_PROTOCOL_LIMITS.requestPlaintextBytes : SEFAZ_PROTOCOL_LIMITS.responsePlaintextBytes) + 16, 17);
  const result: SefazBridgeEnvelope = { version: 1, keyId: "v1", direction, requestId: value.requestId as string, issuedAt, expiresAt, context: context(value.context), iv: base64(iv), ciphertext: base64(ciphertext) };
  if (encoder.encode(JSON.stringify(result)).length > maximum) return invalid();
  return result;
}
function header(value: SefazBridgeEnvelope): unknown[] {
  return ["PLN-SEFAZ-BRIDGE", value.version, value.keyId, value.direction, value.requestId, value.issuedAt, value.expiresAt, ...CONTEXT_FIELDS.map(key => value.context[key]), value.iv];
}
async function aad(value: SefazBridgeEnvelope, request?: SefazBridgeEnvelope): Promise<Uint8Array<ArrayBuffer>> {
  const parts = header(value);
  if (request) {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify([header(request), request.ciphertext])));
    parts.push("request-binding", base64(new Uint8Array(digest)));
  }
  return encoder.encode(JSON.stringify(parts));
}
async function bridgeKey(value: string, direction: "request" | "response"): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = unbase64(value, 32, 32); } catch { return fail("SEFAZ_BRIDGE_KEY_INVALID", "A chave do conector fiscal não está configurada corretamente."); }
  try {
    const master = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("PLN-SEFAZ-BRIDGE-v1"), info: encoder.encode(`aes-gcm-${direction}`) }, master, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  } finally { raw.fill(0); }
}
async function seal(value: SefazBridgeEnvelope, plainValue: unknown, key: string, request?: SefazBridgeEnvelope): Promise<SefazBridgeEnvelope> {
  const plain = encoder.encode(JSON.stringify(plainValue));
  try {
    const maximum = value.direction === "request" ? SEFAZ_PROTOCOL_LIMITS.requestPlaintextBytes : SEFAZ_PROTOCOL_LIMITS.responsePlaintextBytes;
    if (plain.length > maximum) return invalid();
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", tagLength: 128, iv: unbase64(value.iv, 12, 12), additionalData: await aad(value, request) }, await bridgeKey(key, value.direction), plain);
    return { ...value, ciphertext: base64(new Uint8Array(ciphertext)) };
  } catch (error) {
    if (error instanceof SefazProtocolError) throw error;
    return fail("SEFAZ_PROTOCOL_ENCRYPTION", "Não foi possível proteger a mensagem do conector fiscal.");
  } finally { plain.fill(0); }
}
async function open(value: SefazBridgeEnvelope, key: string, request?: SefazBridgeEnvelope): Promise<unknown> {
  let plain: Uint8Array<ArrayBuffer> | undefined;
  try {
    const maximum = value.direction === "request" ? SEFAZ_PROTOCOL_LIMITS.requestPlaintextBytes : SEFAZ_PROTOCOL_LIMITS.responsePlaintextBytes;
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", tagLength: 128, iv: unbase64(value.iv, 12, 12), additionalData: await aad(value, request) }, await bridgeKey(key, value.direction), unbase64(value.ciphertext, maximum + 16, 17)));
    return strictJson(decoder.decode(plain), maximum);
  } catch (error) {
    if (error instanceof SefazProtocolError) throw error;
    return fail("SEFAZ_PROTOCOL_INTEGRITY", "Não foi possível autenticar a mensagem do conector fiscal.");
  } finally { plain?.fill(0); }
}

/** Encrypts one short-lived operation. The receiver MUST also atomically consume requestId in shared storage. */
export async function sealSefazRequest(rawContext: SefazBridgeContext, requestId: string, rawSecret: SefazBridgeSecret, key: string, now = Date.now()): Promise<SefazBridgeEnvelope> {
  clock(now); if (!UUID.test(requestId)) return invalid();
  const value: SefazBridgeEnvelope = { version: 1, keyId: "v1", direction: "request", requestId, issuedAt: now, expiresAt: now + SEFAZ_BRIDGE_REQUEST_TTL_MS, context: context(rawContext), iv: base64(crypto.getRandomValues(new Uint8Array(12))), ciphertext: "" };
  return seal(value, secret(rawSecret), key);
}
export async function openSefazRequest(raw: unknown, key: string, now = Date.now()): Promise<{ envelope: SefazBridgeEnvelope; secret: SefazBridgeSecret }> {
  const value = envelope(raw, "request", now);
  return { envelope: value, secret: secret(await open(value, key)) };
}
export async function sealSefazResponse(rawRequest: SefazBridgeEnvelope, result: SefazStatusResult, key: string, now = Date.now()): Promise<SefazBridgeEnvelope> {
  const request = envelope(rawRequest, "request", now);
  if (now >= request.expiresAt) return fail("SEFAZ_PROTOCOL_EXPIRED", "A autorização de conexão expirou. Inicie uma nova tentativa pelo sistema.");
  const value: SefazBridgeEnvelope = { ...request, direction: "response", issuedAt: now, iv: base64(crypto.getRandomValues(new Uint8Array(12))), ciphertext: "" };
  return seal(value, validateSefazStatusResult(result), key, request);
}
export async function openSefazResponse(raw: unknown, rawRequest: SefazBridgeEnvelope, key: string, now = Date.now()): Promise<SefazStatusResult> {
  const request = envelope(rawRequest, "request", now), response = envelope(raw, "response", now);
  if (response.requestId !== request.requestId || JSON.stringify(response.context) !== JSON.stringify(request.context) || response.expiresAt !== request.expiresAt || response.issuedAt < request.issuedAt - SEFAZ_PROTOCOL_LIMITS.clockSkewMs) return invalid();
  const result = validateSefazStatusResult(await open(response, key, request));
  if (Date.parse(result.receivedAt) > response.issuedAt + SEFAZ_PROTOCOL_LIMITS.clockSkewMs) return invalid();
  return result;
}

function timestamp(raw: unknown, canonical = false): string {
  const value = safeString(raw, 35);
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return invalid();
  const [year, month, day] = match.slice(1, 4).map(Number), civil = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || civil.getUTCFullYear() !== year || civil.getUTCMonth() !== month - 1 || civil.getUTCDate() !== day || /[+-]14:(?!00)/.test(match[8])) return invalid();
  if (canonical && new Date(value).toISOString() !== value) return invalid();
  return value;
}
export function validateSefazStatusResult(raw: unknown): SefazStatusResult {
  const value = object(raw, RESULT_FIELDS);
  const outcome = value.outcome;
  if (!["available", "unavailable", "rejected", "transport_error", "protocol_error", "certificate_error", "indeterminate"].includes(outcome as string)) return invalid();
  const code = safeString(value.code, 64), message = safeString(value.message, 400);
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(code) || !Number.isSafeInteger(value.durationMs) || Number(value.durationMs) < 0 || Number(value.durationMs) > 120_000) return invalid();
  const receivedAt = timestamp(value.receivedAt, true);
  const fiscal = outcome === "available" || outcome === "unavailable" || outcome === "rejected";
  if (!fiscal) {
    if (["cStat", "xMotivo", "tpAmb", "cUF", "verAplic", "sefazTimestamp"].some(field => value[field] !== null)) return invalid();
    return { outcome: outcome as SefazStatusResult["outcome"], code, message, cStat: null, xMotivo: null, tpAmb: null, cUF: null, verAplic: null, receivedAt, sefazTimestamp: null, durationMs: value.durationMs as number };
  }
  const cStat = safeString(value.cStat, 3), xMotivo = safeString(value.xMotivo, 255), verAplic = safeString(value.verAplic, 20);
  if (!/^\d{3}$/.test(cStat) || value.tpAmb !== "2" || value.cUF !== "35" || (outcome === "available" && cStat !== "107") || (outcome === "unavailable" && !["108", "109"].includes(cStat)) || (outcome === "rejected" && ["107", "108", "109"].includes(cStat)) || code !== `SEFAZ_${cStat}`) return invalid();
  return { outcome, code, message, cStat, xMotivo, tpAmb: "2", cUF: "35", verAplic, receivedAt, sefazTimestamp: timestamp(value.sefazTimestamp), durationMs: value.durationMs as number } as SefazStatusResult;
}

const SOAP_NS = "http://www.w3.org/2003/05/soap-envelope";
const SERVICE_NS = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4";
const NFE_NS = "http://www.portalfiscal.inf.br/nfe";
type XmlElement = { name: string; namespace: string; attributes: Record<string, string>; children: XmlElement[]; text: string };
function decodeXmlText(raw: string): string {
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(raw)) return xmlInvalid();
  return raw.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, entity: string) => {
    const builtins: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (entity in builtins) return builtins[entity];
    const point = entity.startsWith("#x") ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    if (!(point === 9 || point === 10 || point === 13 || (point >= 32 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff))) return xmlInvalid();
    return String.fromCodePoint(point);
  });
}
function readXmlTree(raw: unknown, inherited: Record<string, string>, depth: number, budget: { count: number }): XmlElement {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || depth > SEFAZ_PROTOCOL_LIMITS.soapDepth || ++budget.count > SEFAZ_PROTOCOL_LIMITS.soapNodes) return xmlInvalid();
  const node = raw as JsonObject, names = Object.keys(node).filter(key => key !== ":@");
  if (names.length !== 1 || !/^(?:[A-Za-z_][A-Za-z0-9_.-]*:)?[A-Za-z_][A-Za-z0-9_.-]*$/.test(names[0])) return xmlInvalid();
  const fullName = names[0], rawChildren = node[fullName];
  if (!Array.isArray(rawChildren)) return xmlInvalid();
  const ns = { ...inherited }, attributes: Record<string, string> = {};
  if (node[":@"] !== undefined) {
    const attrs = node[":@"];
    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) return xmlInvalid();
    for (const [key, value] of Object.entries(attrs)) {
      if (!key.startsWith("@_") || typeof value !== "string" || value.length > 512) return xmlInvalid();
      const name = key.slice(2), text = decodeXmlText(value);
      if (name === "xmlns") ns[""] = text;
      else if (name.startsWith("xmlns:")) {
        const prefix = name.slice(6);
        if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(prefix) || prefix === "xmlns" || (prefix === "xml" && text !== "http://www.w3.org/XML/1998/namespace")) return xmlInvalid();
        ns[prefix] = text;
      } else attributes[name] = text;
    }
  }
  const split = fullName.split(":"), prefix = split.length === 2 ? split[0] : "", name = split.at(-1)!;
  if (!ns[prefix]) return xmlInvalid();
  const result: XmlElement = { name, namespace: ns[prefix], attributes, children: [], text: "" };
  for (const child of rawChildren) {
    if (child && typeof child === "object" && Object.keys(child).length === 1 && typeof child["#text"] === "string") result.text += decodeXmlText(child["#text"]);
    else result.children.push(readXmlTree(child, ns, depth + 1, budget));
  }
  return result;
}
function group(value: XmlElement, name: string, namespace: string, allowedAttributes: readonly string[] = []): void {
  if (value.name !== name || value.namespace !== namespace || value.text.trim() || Object.keys(value.attributes).some(key => !allowedAttributes.includes(key))) return xmlInvalid();
}
function onlyChild(value: XmlElement): XmlElement { if (value.children.length !== 1) return xmlInvalid(); return value.children[0]; }

/** Parses only the SOAP 1.2 / NF-e 4.00 status response from the fixed SP homologation service. */
export function parseSefazStatusResponse(xml: string, durationMs: number, nowDate = new Date()): SefazStatusResult {
  try {
    if (typeof xml !== "string" || xml.length > SEFAZ_PROTOCOL_LIMITS.soapBytes || encoder.encode(xml).length > SEFAZ_PROTOCOL_LIMITS.soapBytes || !xml.trim() || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || /<!\[CDATA\[/i.test(xml) || (xml.match(/</g) ?? []).length > SEFAZ_PROTOCOL_LIMITS.soapNodes * 2 + 4) return xmlInvalid();
    if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) return xmlInvalid();
    let count = 0;
    const raw: unknown = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: false, ignoreDeclaration: true, ignorePiTags: false, commentPropName: "#comment", cdataPropName: "#cdata", maxNestedTags: SEFAZ_PROTOCOL_LIMITS.soapDepth,
      updateTag: name => { if (++count > SEFAZ_PROTOCOL_LIMITS.soapNodes) return xmlInvalid(); return name; },
    }).parse(xml);
    if (!Array.isArray(raw) || raw.length !== 1) return xmlInvalid();
    const root = readXmlTree(raw[0], { xml: "http://www.w3.org/XML/1998/namespace" }, 1, { count: 0 });
    group(root, "Envelope", SOAP_NS);
    if (root.children.length === 2) { group(root.children[0], "Header", SOAP_NS); if (root.children[0].children.length) return xmlInvalid(); }
    else if (root.children.length !== 1) return xmlInvalid();
    const body = root.children.at(-1)!; group(body, "Body", SOAP_NS);
    const message = onlyChild(body); group(message, "nfeResultMsg", SERVICE_NS);
    const status = onlyChild(message); group(status, "retConsStatServ", NFE_NS, ["versao"]);
    if (status.attributes.versao !== "4.00") return xmlInvalid();
    const fields: Record<string, string> = {}, allowed = ["tpAmb", "verAplic", "cStat", "xMotivo", "cUF", "dhRecbto", "tMed", "dhRetorno", "xObs"];
    for (const field of status.children) {
      if (field.namespace !== NFE_NS || !allowed.includes(field.name) || Object.hasOwn(fields, field.name) || field.children.length || Object.keys(field.attributes).length) return xmlInvalid();
      fields[field.name] = field.text.trim();
    }
    if (["tpAmb", "verAplic", "cStat", "xMotivo", "cUF", "dhRecbto"].some(name => !fields[name]) || fields.tpAmb !== "2" || fields.cUF !== "35") return xmlInvalid();
    if (fields.tMed !== undefined && !/^\d{1,4}$/.test(fields.tMed)) return xmlInvalid();
    if (fields.dhRetorno !== undefined) timestamp(fields.dhRetorno);
    if (fields.xObs !== undefined) safeString(fields.xObs, 255, true);
    const outcome = fields.cStat === "107" ? "available" : ["108", "109"].includes(fields.cStat) ? "unavailable" : "rejected";
    return validateSefazStatusResult({ outcome, code: `SEFAZ_${fields.cStat}`, message: outcome === "available" ? "SEFAZ-SP em operação no ambiente de homologação." : outcome === "unavailable" ? "A SEFAZ-SP informou indisponibilidade no ambiente de homologação." : "A SEFAZ-SP rejeitou a consulta de status.", cStat: fields.cStat, xMotivo: fields.xMotivo, tpAmb: "2", cUF: "35", verAplic: fields.verAplic, receivedAt: nowDate.toISOString(), sefazTimestamp: fields.dhRecbto, durationMs });
  } catch (error) {
    if (error instanceof SefazProtocolError && error.code === "SEFAZ_RESPONSE_INVALID") throw error;
    return xmlInvalid();
  }
}
