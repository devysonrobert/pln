import { XMLParser, XMLValidator } from "fast-xml-parser";

/**
 * Cofre de Notas: reads the identifying facts of an authorized fiscal XML (NF-e/NFC-e 4.00, CT-e 4.00,
 * NFS-e Padrão Nacional, NFS-e Paulistana) and of cancellation events. Pure, no network.
 * Values come only from the XML: a field that is absent stays null and the screen says "não lido".
 * Nothing is recalculated here; tax figures are read by lib/fiscal-tax-extract.ts.
 */
export type VaultDocType = "nfe" | "nfce" | "cte" | "nfse";
export type VaultParty = { doc: string; name: string };
export type VaultDocument = {
  kind: "document";
  type: VaultDocType;
  /** Chave de acesso (44 dígitos NF-e/CT-e, 50 NFS-e nacional) or a composed key for NFS-e Paulistana. */
  key: string;
  number: string;
  series: string;
  issuedAt: string;
  environment: "production" | "homologation";
  issuer: VaultParty;
  recipient: VaultParty | null;
  /** CT-e tomador / NFS-e tomador when different from recipient semantics. */
  taker: VaultParty | null;
  totalCents: number | null;
  /** NF-e tpNF ("0" entrada, "1" saída); null for other types. */
  operationType: "0" | "1" | null;
  /** Cancelled already inside the document itself (NFS-e Paulistana StatusNFe=C). */
  cancelled: boolean;
};
export type VaultEvent = { kind: "event"; type: "nfe" | "cte"; key: string; eventType: string; eventAt: string; protocol: string; environment: "production" | "homologation" };
export type VaultParsed = VaultDocument | VaultEvent;

export class VaultParseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = "VaultParseError"; this.code = code; }
}

type Node = Record<string, unknown>;
const MAX_XML = 2 * 1024 * 1024;
const local = (name: string) => name.split(":").at(-1)!;
const fail = (code: string, message: string): never => { throw new VaultParseError(code, message); };
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: true, htmlEntities: false, ignoreDeclaration: true, ignorePiTags: true });

function children(parent: unknown, name: string): unknown[] {
  if (!parent || typeof parent !== "object") return [];
  const out: unknown[] = [];
  for (const [key, value] of Object.entries(parent as Node)) {
    if (key.startsWith("@_") || key.startsWith("#") || local(key) !== name) continue;
    if (Array.isArray(value)) out.push(...value); else out.push(value);
  }
  return out;
}
function node(parent: unknown, name: string): Node | null {
  const found = children(parent, name);
  if (found.length > 1) return fail("STRUCTURE", `Grupo ${name} repetido.`);
  return found[0] && typeof found[0] === "object" ? found[0] as Node : null;
}
function need(parent: unknown, name: string): Node { return node(parent, name) ?? fail("STRUCTURE", `Grupo ${name} ausente.`); }
function text(parent: unknown, name: string): string | null {
  const found = children(parent, name);
  if (!found.length) return null;
  if (found.length > 1) return fail("STRUCTURE", `Campo ${name} repetido.`);
  const value = found[0];
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && typeof (value as Node)["#text"] === "string") return ((value as Node)["#text"] as string).trim();
  return fail("STRUCTURE", `Campo ${name} inválido.`);
}
const needText = (parent: unknown, name: string) => { const value = text(parent, name); return value ? value : fail("FIELD", `Campo ${name} ausente.`); };
const attr = (parent: Node | null, name: string) => (parent && typeof parent["@_" + name] === "string" ? (parent["@_" + name] as string).trim() : "");

/** Decimal with up to 2 places, as written by the issuer, to integer cents without floating point. */
export function decimalToCents(value: string | null): number | null {
  if (value === null || value === "") return null;
  const match = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return fail("MONEY", `Valor ${value} fora do formato.`);
  const cents = BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return cents > BigInt(Number.MAX_SAFE_INTEGER) ? fail("MONEY", "Valor excede o limite.") : Number(cents);
}
function party(parent: Node | null): VaultParty | null {
  if (!parent) return null;
  const doc = text(parent, "CNPJ") || text(parent, "CPF") || "";
  const name = text(parent, "xNome") || "";
  return doc || name ? { doc, name } : null;
}
const environment = (tpAmb: string | null): VaultDocument["environment"] => tpAmb === "1" ? "production" : tpAmb === "2" ? "homologation" : fail("FIELD", "tpAmb ausente ou inválido.");
const digits = (value: string, size: number, label: string) => /^\d+$/.test(value) && value.length === size ? value : fail("KEY", `${label} inválida.`);

function nfe(root: Node, rootName: string): VaultDocument {
  const nfeNode = rootName === "nfeProc" ? need(root, "NFe") : root;
  const inf = need(nfeNode, "infNFe"), ide = need(inf, "ide"), prot = rootName === "nfeProc" ? node(need(root, "protNFe"), "infProt") : null;
  if (rootName === "nfeProc" && prot && !["100", "150"].includes(text(prot, "cStat") ?? "")) fail("NOT_AUTHORIZED", "NF-e sem protocolo de autorização (cStat 100/150).");
  const key = digits(attr(inf, "Id").replace(/^NFe/, ""), 44, "Chave da NF-e");
  const model = needText(ide, "mod");
  if (model !== "55" && model !== "65") fail("MODEL", "Modelo de NF-e não suportado.");
  const rawTpNF = needText(ide, "tpNF");
  const tpNF: "0" | "1" = rawTpNF === "0" || rawTpNF === "1" ? rawTpNF : fail("FIELD", "tpNF inválido.");
  const issuer = party(need(inf, "emit")) ?? fail("FIELD", "Emitente ausente.");
  return { kind: "document", type: model === "55" ? "nfe" : "nfce", key, number: needText(ide, "nNF"), series: text(ide, "serie") ?? "", issuedAt: text(ide, "dhEmi") ?? text(ide, "dEmi") ?? fail("FIELD", "Data de emissão ausente."),
    environment: environment(text(ide, "tpAmb")), issuer, recipient: party(node(inf, "dest")), taker: null,
    totalCents: decimalToCents(text(node(node(inf, "total"), "ICMSTot"), "vNF")), operationType: tpNF, cancelled: false };
}

function cte(root: Node, rootName: string): VaultDocument {
  const cteNode = rootName === "cteProc" ? need(root, "CTe") : root;
  const inf = need(cteNode, "infCte"), ide = need(inf, "ide");
  if (rootName === "cteProc") { const prot = node(need(root, "protCTe"), "infProt"); if (!["100", "150"].includes(text(prot, "cStat") ?? "")) fail("NOT_AUTHORIZED", "CT-e sem protocolo de autorização (cStat 100/150)."); }
  const key = digits(attr(inf, "Id").replace(/^CTe/, ""), 44, "Chave do CT-e");
  const roles: Record<string, string> = { "0": "rem", "1": "exped", "2": "receb", "3": "dest" };
  const toma3 = node(ide, "toma3"), toma4 = node(ide, "toma4");
  const taker = toma4 ? party(toma4) : toma3 ? party(node(inf, roles[text(toma3, "toma") ?? ""] ?? "")) : null;
  return { kind: "document", type: "cte", key, number: needText(ide, "nCT"), series: text(ide, "serie") ?? "", issuedAt: needText(ide, "dhEmi"),
    environment: environment(text(ide, "tpAmb")), issuer: party(need(inf, "emit")) ?? fail("FIELD", "Emitente ausente."), recipient: party(node(inf, "dest")), taker,
    totalCents: decimalToCents(text(node(inf, "vPrest"), "vTPrest")), operationType: null, cancelled: false };
}

/** NFS-e Padrão Nacional (leiaute SPED NFS-e): NFSe/infNFSe with the DPS inside. */
function nfseNational(root: Node): VaultDocument {
  const inf = need(root, "infNFSe"), dps = need(need(inf, "DPS"), "infDPS");
  const key = digits(attr(inf, "Id").replace(/^NFS/, ""), 50, "Chave da NFS-e");
  const values = node(inf, "valores"), dpsValues = node(node(dps, "valores"), "vServPrest");
  const issuer = party(need(inf, "emit")) ?? fail("FIELD", "Emitente ausente.");
  return { kind: "document", type: "nfse", key, number: needText(inf, "nNFSe"), series: text(dps, "serie") ?? "", issuedAt: text(dps, "dhEmi") ?? needText(inf, "dhProc"),
    environment: environment(text(dps, "tpAmb")), issuer, recipient: party(node(dps, "toma")), taker: party(node(dps, "toma")),
    totalCents: decimalToCents(text(dpsValues, "vServ") ?? text(values, "vLiq")), operationType: null, cancelled: false };
}

/** NFS-e Paulistana (Prefeitura de São Paulo), as returned by its consultation web service. */
function nfsePaulistana(nfeNode: Node): VaultDocument {
  const chave = need(nfeNode, "ChaveNFe"), im = needText(chave, "InscricaoPrestador"), number = needText(chave, "NumeroNFe"), verification = text(chave, "CodigoVerificacao") ?? "";
  const provider = node(nfeNode, "CPFCNPJPrestador"), taker = node(nfeNode, "CPFCNPJTomador");
  const issuer = { doc: text(provider, "CNPJ") || text(provider, "CPF") || "", name: text(nfeNode, "RazaoSocialPrestador") ?? "" };
  if (!issuer.doc) fail("FIELD", "Prestador ausente.");
  const tomador = taker ? { doc: text(taker, "CNPJ") || text(taker, "CPF") || "", name: text(nfeNode, "RazaoSocialTomador") ?? "" } : null;
  return { kind: "document", type: "nfse", key: `SP-${digits(im, im.length, "Inscrição municipal")}-${number}${verification ? "-" + verification : ""}`, number, series: "",
    issuedAt: needText(nfeNode, "DataEmissaoNFe"), environment: "production", issuer, recipient: tomador, taker: tomador,
    totalCents: decimalToCents(text(nfeNode, "ValorServicos")), operationType: null, cancelled: text(nfeNode, "StatusNFe") === "C" };
}

function event(root: Node, type: "nfe" | "cte"): VaultEvent {
  const inf = need(need(root, type === "nfe" ? "evento" : "eventoCTe"), "infEvento");
  const ret = node(node(root, type === "nfe" ? "retEvento" : "retEventoCTe"), "infEvento");
  if (!ret || !["135", "136", "155"].includes(text(ret, "cStat") ?? "")) fail("NOT_AUTHORIZED", "Evento sem registro (cStat 135/136/155).");
  const key = digits(needText(inf, type === "nfe" ? "chNFe" : "chCTe"), 44, "Chave do evento");
  return { kind: "event", type, key, eventType: needText(inf, "tpEvento"), eventAt: needText(inf, "dhEvento"), protocol: text(ret, "nProt") ?? "", environment: environment(text(inf, "tpAmb")) };
}

export function parseVaultXml(xml: string): VaultParsed {
  if (typeof xml !== "string" || !xml.trim()) return fail("EMPTY", "Arquivo vazio.");
  if (xml.length > MAX_XML) return fail("SIZE", "XML acima de 2 MB.");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return fail("UNSAFE", "XML com DOCTYPE não é aceito.");
  if (XMLValidator.validate(xml) !== true) return fail("MALFORMED", "XML mal formado.");
  const parsed = parser.parse(xml) as Node;
  const rootKey = Object.keys(parsed).find(key => !key.startsWith("?") && !key.startsWith("#") && !key.startsWith("@_"));
  if (!rootKey) return fail("EMPTY", "XML sem conteúdo.");
  const name = local(rootKey), root = parsed[rootKey] as Node;
  switch (name) {
    case "nfeProc": case "NFe": return nfe(root, name);
    case "cteProc": case "CTe": return cte(root, name);
    case "NFSe": return nfseNational(root);
    case "procEventoNFe": return event(root, "nfe");
    case "procEventoCTe": return event(root, "cte");
    case "RetornoConsulta": case "RetornoConsultaNFe": { const list = children(root, "NFe"); return list.length === 1 && typeof list[0] === "object" ? nfsePaulistana(list[0] as Node) : fail("FORMAT", "Retorno da Prefeitura com mais de uma NFS-e: separe os arquivos."); }
    default: return fail("FORMAT", `Formato ${name} não reconhecido pelo Cofre.`);
  }
}

/** Cancellation events: NF-e/CT-e 110111 (cancelamento) and 110112 (cancelamento por substituição, NFC-e). */
export const CANCEL_EVENTS = new Set(["110111", "110112"]);

export type VaultFlow = "entrada" | "saida" | "terceiro";
/** Flow seen from the company. NF-e follows tpNF when the company issued it; otherwise the company receives. */
export function vaultFlow(companyDoc: string, doc: VaultDocument): VaultFlow {
  if (doc.issuer.doc === companyDoc) return doc.type === "nfe" || doc.type === "nfce" ? (doc.operationType === "0" ? "entrada" : "saida") : "saida";
  if (doc.recipient?.doc === companyDoc || doc.taker?.doc === companyDoc) return "entrada";
  return "terceiro";
}
