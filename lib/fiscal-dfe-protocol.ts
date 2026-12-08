import { XMLParser, XMLValidator } from "fast-xml-parser";

/**
 * NFeDistribuicaoDFe (Ambiente Nacional), NT 2014.002 v1.40, leiaute distDFeInt 1.01.
 * Pure functions: build the request XML and read the response. No network, no certificate.
 * Shared by the fiscal bridge (which performs the mTLS call) and by the ERP Worker (which stores the result).
 */
export const DFE_LAYOUT_VERSION = "1.01";
export const DFE_ENDPOINTS = {
  homologation: "https://hom.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
  production: "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
} as const;
/** To confirm against the WSDL in homologation before the first real call. */
export const DFE_SOAP_ACTION = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse";
export const DFE_BATCH_LIMIT = 50;
/** NT 2014.002 §3.11.4.1: after cStat 137 (or ultNSU = maxNSU) wait one hour before the next distNSU. */
export const DFE_IDLE_WAIT_MS = 60 * 60 * 1000;

export type DfeEnvironment = keyof typeof DFE_ENDPOINTS;
export type DfeSchema = "resNFe" | "procNFe" | "resEvento" | "procEventoNFe";
export type DfeDocument = { nsu: string; schema: DfeSchema; schemaVersion: string; xml: string };
export type DfeResponse = {
  environment: DfeEnvironment;
  status: string;
  reason: string;
  respondedAt: string;
  lastNsu: string;
  maxNsu: string;
  state: "stored" | "empty" | "rate_limited" | "rejected";
  documents: DfeDocument[];
};
export type DfeNoteSummary = {
  key: string;
  issuerCnpj: string;
  issuerName: string;
  issuedAt: string;
  operationType: "0" | "1";
  totalCents: number;
  protocol: string;
  /** cSitNFe of resNFe: 1 autorizada, 2 denegada, 3 cancelada (as stated in the summary). */
  situation: string;
  complete: boolean;
};

export class DfeProtocolError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "DfeProtocolError"; }
}
const fail = (code: string, message: string): never => { throw new DfeProtocolError(code, message); };
type Node = Record<string, unknown>;
const NSU = /^\d{15}$/;
const local = (name: string) => name.split(":").at(-1)!;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: false, ignoreDeclaration: true, ignorePiTags: true, htmlEntities: false });

function children(parent: Node, name: string): unknown[] {
  const out: unknown[] = [];
  for (const [key, value] of Object.entries(parent)) {
    if (key.startsWith("@_") || key.startsWith("#") || local(key) !== name) continue;
    if (Array.isArray(value)) out.push(...value); else out.push(value);
  }
  return out;
}
function one(parent: Node, name: string): Node {
  const values = children(parent, name);
  if (values.length !== 1 || !values[0] || typeof values[0] !== "object") return fail("DFE_STRUCTURE", `Grupo ${name} ausente ou repetido.`);
  return values[0] as Node;
}
function text(parent: Node, name: string, required = true): string {
  const values = children(parent, name);
  if (!values.length && !required) return "";
  if (values.length !== 1) return fail("DFE_STRUCTURE", `Campo ${name} ausente ou repetido.`);
  const value = values[0];
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof (value as Node)["#text"] === "string") return (value as Node)["#text"] as string;
  return fail("DFE_STRUCTURE", `Campo ${name} inválido.`);
}

export function normalizeNsu(value: string): string {
  if (!/^\d{1,15}$/.test(value)) return fail("DFE_NSU", "NSU inválido.");
  return value.padStart(15, "0");
}

/** distNSU request: the next batch after lastNsu. CNPJ may be alphanumeric (NT 2014.002 v1.40). */
export function buildDistNsuRequest(input: { environment: DfeEnvironment; authorUf: string; cnpj: string; lastNsu: string }): string {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(input.cnpj)) return fail("DFE_CNPJ", "CNPJ inválido.");
  if (!/^\d{2}$/.test(input.authorUf)) return fail("DFE_UF", "Código da UF inválido.");
  const tpAmb = input.environment === "production" ? "1" : "2";
  const body = `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="${DFE_LAYOUT_VERSION}"><tpAmb>${tpAmb}</tpAmb><cUFAutor>${input.authorUf}</cUFAutor><CNPJ>${input.cnpj}</CNPJ><distNSU><ultNSU>${normalizeNsu(input.lastNsu)}</ultNSU></distNSU></distDFeInt>`;
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>${body}</nfeDadosMsg></nfeDistDFeInteresse></soap12:Body></soap12:Envelope>`;
}

const SCHEMAS: Record<string, DfeSchema> = { resNFe: "resNFe", procNFe: "procNFe", resEvento: "resEvento", procEventoNFe: "procEventoNFe" };

/**
 * Reads retDistDFeInt from the SOAP response. `gunzip` decodes one docZip (base64 of gzip) into UTF-8 XML;
 * it is injected so the bridge can use node:zlib and the Worker can use DecompressionStream.
 */
export async function parseDistResponse(soap: string, gunzip: (base64: string) => Promise<string>): Promise<DfeResponse> {
  if (XMLValidator.validate(soap) !== true) return fail("DFE_MALFORMED", "Resposta da SEFAZ malformada.");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(soap)) return fail("DFE_UNSAFE", "Resposta com DTD não é aceita.");
  const root = parser.parse(soap) as Node;
  const envelopeKey = Object.keys(root).find(key => local(key) === "Envelope");
  if (!envelopeKey) return fail("DFE_STRUCTURE", "Envelope SOAP ausente.");
  const body = one(root[envelopeKey] as Node, "Body");
  const result = one(one(body, "nfeDistDFeInteresseResponse"), "nfeDistDFeInteresseResult");
  const ret = one(result, "retDistDFeInt");
  const tpAmb = text(ret, "tpAmb");
  if (tpAmb !== "1" && tpAmb !== "2") return fail("DFE_STRUCTURE", "tpAmb inválido.");
  const status = text(ret, "cStat");
  if (!/^\d{3}$/.test(status)) return fail("DFE_STRUCTURE", "cStat inválido.");
  const lastNsuText = text(ret, "ultNSU", false), maxNsuText = text(ret, "maxNSU", false);
  const lastNsu = lastNsuText ? normalizeNsu(lastNsuText) : "", maxNsu = maxNsuText ? normalizeNsu(maxNsuText) : "";
  const documents: DfeDocument[] = [];
  const lots = children(ret, "loteDistDFeInt");
  if (lots.length > 1) return fail("DFE_STRUCTURE", "Mais de um lote na resposta.");
  if (lots.length === 1) {
    for (const value of children(lots[0] as Node, "docZip")) {
      if (!value || typeof value !== "object") return fail("DFE_STRUCTURE", "docZip inválido.");
      const zip = value as Node, nsu = zip["@_NSU"], schemaAttr = zip["@_schema"], content = zip["#text"];
      if (typeof nsu !== "string" || !NSU.test(nsu)) return fail("DFE_STRUCTURE", "NSU do documento inválido.");
      if (typeof schemaAttr !== "string" || typeof content !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) return fail("DFE_STRUCTURE", "docZip sem schema ou conteúdo.");
      const match = /^(resNFe|procNFe|resEvento|procEventoNFe)_v(\d+\.\d{2})\.xsd$/.exec(schemaAttr);
      if (!match) return fail("DFE_SCHEMA", `Schema não suportado: ${schemaAttr.slice(0, 40)}`);
      documents.push({ nsu, schema: SCHEMAS[match[1]], schemaVersion: match[2], xml: await gunzip(content) });
    }
    if (documents.length > DFE_BATCH_LIMIT) return fail("DFE_STRUCTURE", "Lote acima do limite da NT.");
    for (let index = 1; index < documents.length; index++) if (documents[index].nsu <= documents[index - 1].nsu) return fail("DFE_STRUCTURE", "NSUs fora de ordem.");
  }
  const state = status === "138" ? "stored" : status === "137" ? "empty" : status === "656" ? "rate_limited" : "rejected";
  if ((state === "stored") !== (documents.length > 0)) return fail("DFE_STRUCTURE", "cStat incoerente com o lote recebido.");
  if ((state === "stored" || state === "empty") && (!lastNsu || !maxNsu)) return fail("DFE_STRUCTURE", "ultNSU/maxNSU ausentes.");
  return { environment: tpAmb === "1" ? "production" : "homologation", status, reason: text(ret, "xMotivo"), respondedAt: text(ret, "dhResp", false), lastNsu, maxNsu, state, documents };
}

/** Earliest time for the next distNSU, per NT 2014.002 §3.11.4.1. */
export function nextAllowedAt(response: Pick<DfeResponse, "state" | "lastNsu" | "maxNsu">, now: number): number {
  return response.state === "empty" || response.state === "rate_limited" || (response.lastNsu && response.lastNsu === response.maxNsu) ? now + DFE_IDLE_WAIT_MS : now;
}

const cents = (value: string) => { if (!/^\d{1,13}\.\d{2}$/.test(value)) return fail("DFE_MONEY", "vNF inválido."); return Number(value.replace(".", "")); };

/** Reads the key data of a resNFe or procNFe document returned by the distribution. */
export function summarizeNote(document: DfeDocument): DfeNoteSummary {
  if (document.schema !== "resNFe" && document.schema !== "procNFe") return fail("DFE_SCHEMA", "Documento não é NF-e.");
  const root = parser.parse(document.xml) as Node;
  const rootKey = Object.keys(root).find(key => !key.startsWith("?") && !key.startsWith("#"));
  if (!rootKey) return fail("DFE_STRUCTURE", "Documento vazio.");
  const node = root[rootKey] as Node;
  if (document.schema === "resNFe") {
    if (local(rootKey) !== "resNFe") return fail("DFE_SCHEMA", "Schema declarado difere do conteúdo.");
    const tpNF = text(node, "tpNF");
    if (tpNF !== "0" && tpNF !== "1") return fail("DFE_STRUCTURE", "tpNF inválido.");
    return { key: text(node, "chNFe"), issuerCnpj: text(node, "CNPJ", false) || text(node, "CPF", false), issuerName: text(node, "xNome"), issuedAt: text(node, "dhEmi"), operationType: tpNF, totalCents: cents(text(node, "vNF")), protocol: text(node, "nProt", false), situation: text(node, "cSitNFe"), complete: false };
  }
  if (local(rootKey) !== "nfeProc") return fail("DFE_SCHEMA", "Schema declarado difere do conteúdo.");
  const info = one(one(node, "NFe"), "infNFe");
  const ide = one(info, "ide"), emit = one(info, "emit"), prot = one(one(node, "protNFe"), "infProt");
  const tpNF = text(ide, "tpNF");
  if (tpNF !== "0" && tpNF !== "1") return fail("DFE_STRUCTURE", "tpNF inválido.");
  return { key: text(prot, "chNFe"), issuerCnpj: text(emit, "CNPJ", false) || text(emit, "CPF", false), issuerName: text(emit, "xNome"), issuedAt: text(ide, "dhEmi"), operationType: tpNF, totalCents: cents(text(one(one(info, "total"), "ICMSTot"), "vNF")), protocol: text(prot, "nProt"), situation: text(prot, "cStat") === "100" ? "1" : text(prot, "cStat"), complete: true };
}
