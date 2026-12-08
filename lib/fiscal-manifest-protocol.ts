import { XMLParser, XMLValidator } from "fast-xml-parser";

/**
 * Manifestação do Destinatário — evento 210210 "Ciência da Operação" (NT 2012.002 e NT 2020.001),
 * web service NFeRecepcaoEvento4 do Ambiente Nacional (cOrgao 91), envEvento/evento/detEvento versão 1.00,
 * até 20 eventos por lote. Funções puras: montar o lote assinado (XMLDSig enveloped, C14N, RSA-SHA1, como as demais
 * mensagens da NF-e) e ler o retorno. A assinatura RSA é injetada (a ponte usa node:crypto com o A1).
 */
export const MANIFEST_ENDPOINTS = {
  homologation: "https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx",
  production: "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx",
} as const;
export const MANIFEST_SOAP_ACTION = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento";
export const MANIFEST_BATCH_LIMIT = 20;
export const CIENCIA_EVENT = "210210";
export const CIENCIA_DESCRIPTION = "Ciencia da Operacao";
export type ManifestEnvironment = keyof typeof MANIFEST_ENDPOINTS;

const NFE_NS = "http://www.portalfiscal.inf.br/nfe";
const DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";

export class ManifestProtocolError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "ManifestProtocolError"; }
}
const fail = (code: string, message: string): never => { throw new ManifestProtocolError(code, message); };
const KEY = /^\d{44}$/;

/** dhEvento in Brasília time (UTC−03:00, no daylight saving since 2019), seconds precision. */
export function brasiliaTimestamp(now: number): string {
  const local = new Date(now - 3 * 60 * 60 * 1000).toISOString().slice(0, 19);
  return local + "-03:00";
}

/**
 * Canonical (inclusive C14N) form of one infEvento as it appears inside an evento in the NF-e namespace.
 * Every value is digits or fixed ASCII text, so no escaping is involved; the element is written exactly like this.
 */
export function cienciaInfEvento(input: { environment: ManifestEnvironment; cnpj: string; key: string; at: string; sequence?: number }): { id: string; canonical: string; body: string } {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(input.cnpj)) return fail("MANIFEST_CNPJ", "CNPJ inválido.");
  if (!KEY.test(input.key)) return fail("MANIFEST_KEY", "Chave da NF-e inválida.");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/.test(input.at)) return fail("MANIFEST_DATE", "dhEvento inválido.");
  const sequence = input.sequence ?? 1;
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 2) return fail("MANIFEST_SEQUENCE", "nSeqEvento inválido.");
  const id = "ID" + CIENCIA_EVENT + input.key + String(sequence).padStart(2, "0");
  const body = `<cOrgao>91</cOrgao><tpAmb>${input.environment === "production" ? "1" : "2"}</tpAmb><CNPJ>${input.cnpj}</CNPJ><chNFe>${input.key}</chNFe><dhEvento>${input.at}</dhEvento><tpEvento>${CIENCIA_EVENT}</tpEvento><nSeqEvento>${sequence}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>${CIENCIA_DESCRIPTION}</descEvento></detEvento>`;
  return { id, body, canonical: `<infEvento xmlns="${NFE_NS}" Id="${id}">${body}</infEvento>` };
}

/** SignedInfo without its namespace declaration (as written inside Signature) and in canonical form (for signing). */
export function signedInfo(id: string, digestBase64: string): { inner: string; canonical: string } {
  const content = `<CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="${DSIG_NS}rsa-sha1"></SignatureMethod><Reference URI="#${id}"><Transforms><Transform Algorithm="${DSIG_NS}enveloped-signature"></Transform><Transform Algorithm="${C14N}"></Transform></Transforms><DigestMethod Algorithm="${DSIG_NS}sha1"></DigestMethod><DigestValue>${digestBase64}</DigestValue></Reference>`;
  return { inner: `<SignedInfo>${content}</SignedInfo>`, canonical: `<SignedInfo xmlns="${DSIG_NS}">${content}</SignedInfo>` };
}

const b64 = (bytes: ArrayBuffer) => { let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };

/**
 * Builds the SOAP 1.2 request with one signed evento per key. `sign` receives the canonical SignedInfo and returns the
 * base64 RSA-SHA1 signature; `certificateBase64` is the DER of the A1 leaf certificate.
 */
export async function buildCienciaRequest(input: {
  environment: ManifestEnvironment; cnpj: string; keys: string[]; batchId: string; now: number;
  certificateBase64: string; sign: (canonicalSignedInfo: string) => Promise<string>;
}): Promise<string> {
  if (!input.keys.length || input.keys.length > MANIFEST_BATCH_LIMIT) return fail("MANIFEST_BATCH", "Lote de 1 a 20 notas.");
  if (new Set(input.keys).size !== input.keys.length) return fail("MANIFEST_BATCH", "Chave repetida no lote.");
  if (!/^\d{1,15}$/.test(input.batchId)) return fail("MANIFEST_BATCH", "idLote inválido.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.certificateBase64)) return fail("MANIFEST_CERT", "Certificado inválido.");
  const at = brasiliaTimestamp(input.now);
  const events: string[] = [];
  for (const key of input.keys) {
    const info = cienciaInfEvento({ environment: input.environment, cnpj: input.cnpj, key, at });
    const digest = b64(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(info.canonical)));
    const signed = signedInfo(info.id, digest);
    const signature = await input.sign(signed.canonical);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return fail("MANIFEST_SIGNATURE", "Assinatura inválida.");
    events.push(`<evento versao="1.00"><infEvento Id="${info.id}">${info.body}</infEvento><Signature xmlns="${DSIG_NS}">${signed.inner}<SignatureValue>${signature}</SignatureValue><KeyInfo><X509Data><X509Certificate>${input.certificateBase64}</X509Certificate></X509Data></KeyInfo></Signature></evento>`);
  }
  const envEvento = `<envEvento xmlns="${NFE_NS}" versao="1.00"><idLote>${input.batchId}</idLote>${events.join("")}</envEvento>`;
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">${envEvento}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
}

export type CienciaOutcome = { key: string; status: string; reason: string; protocol: string; registeredAt: string;
  /** registered: 135/136 (and 573 duplicate, already registered); rejected: any other cStat for this event. */
  state: "registered" | "rejected" };
export type CienciaResponse = { environment: ManifestEnvironment; status: string; reason: string; events: CienciaOutcome[] };

type Node = Record<string, unknown>;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: false, ignoreDeclaration: true, ignorePiTags: true, htmlEntities: false });
const local = (name: string) => name.split(":").at(-1)!;
function children(parent: Node, name: string): unknown[] {
  const out: unknown[] = [];
  for (const [k, v] of Object.entries(parent)) { if (k.startsWith("@_") || k.startsWith("#") || local(k) !== name) continue; if (Array.isArray(v)) out.push(...v); else out.push(v); }
  return out;
}
function find(node: unknown, name: string, depth = 0): Node | null {
  if (!node || typeof node !== "object" || depth > 8) return null;
  for (const [k, v] of Object.entries(node as Node)) {
    if (k.startsWith("@_") || k.startsWith("#")) continue;
    if (local(k) === name && v && typeof v === "object" && !Array.isArray(v)) return v as Node;
    const inner = find(Array.isArray(v) ? v[0] : v, name, depth + 1); if (inner) return inner;
  }
  return null;
}
function text(parent: Node, name: string, required = true): string {
  const values = children(parent, name);
  if (!values.length && !required) return "";
  if (values.length !== 1) return fail("MANIFEST_STRUCTURE", `Campo ${name} ausente ou repetido.`);
  const v = values[0];
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as Node)["#text"] === "string") return (v as Node)["#text"] as string;
  return fail("MANIFEST_STRUCTURE", `Campo ${name} inválido.`);
}

/** Reads retEnvEvento (cStat 128 = lote processado; per event 135/136 registrado, 573 duplicidade). */
export function parseCienciaResponse(soap: string): CienciaResponse {
  if (XMLValidator.validate(soap) !== true) return fail("MANIFEST_MALFORMED", "Resposta da SEFAZ malformada.");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(soap)) return fail("MANIFEST_UNSAFE", "Resposta com DTD não é aceita.");
  const ret = find(parser.parse(soap), "retEnvEvento");
  if (!ret) return fail("MANIFEST_STRUCTURE", "retEnvEvento ausente.");
  const tpAmb = text(ret, "tpAmb"), status = text(ret, "cStat");
  if (tpAmb !== "1" && tpAmb !== "2") return fail("MANIFEST_STRUCTURE", "tpAmb inválido.");
  if (!/^\d{3}$/.test(status)) return fail("MANIFEST_STRUCTURE", "cStat inválido.");
  const events: CienciaOutcome[] = [];
  for (const item of children(ret, "retEvento")) {
    if (!item || typeof item !== "object") return fail("MANIFEST_STRUCTURE", "retEvento inválido.");
    const info = children(item as Node, "infEvento")[0] as Node | undefined;
    if (!info || typeof info !== "object") return fail("MANIFEST_STRUCTURE", "infEvento do retorno ausente.");
    const key = text(info, "chNFe", false), eventStatus = text(info, "cStat");
    if (!/^\d{3}$/.test(eventStatus)) return fail("MANIFEST_STRUCTURE", "cStat do evento inválido.");
    if (key && !KEY.test(key)) return fail("MANIFEST_STRUCTURE", "chNFe do retorno inválida.");
    events.push({ key, status: eventStatus, reason: text(info, "xMotivo", false).slice(0, 255), protocol: text(info, "nProt", false), registeredAt: text(info, "dhRegEvento", false),
      state: eventStatus === "135" || eventStatus === "136" || eventStatus === "573" ? "registered" : "rejected" });
  }
  if (status === "128" && !events.length) return fail("MANIFEST_STRUCTURE", "Lote processado sem eventos.");
  return { environment: tpAmb === "1" ? "production" : "homologation", status, reason: text(ret, "xMotivo", false).slice(0, 255), events };
}
