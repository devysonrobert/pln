import { XMLParser, XMLValidator } from "fast-xml-parser";

export type FiscalDirection = "payable" | "receivable";
export type FiscalParty = { cnpj: string; name: string };
export type FiscalXmlDraft = {
  nfKey: string;
  number: string;
  series: string;
  issuedOn: string;
  totalCents: number;
  issuer: FiscalParty;
  recipient: FiscalParty;
  direction: FiscalDirection;
  installments: Array<{ number: string; dueOn: string | null; amountCents: number }>;
  authorization: { protocol: string; authorizedAt: string; statusCode: string };
  source: "imported_xml";
  warnings: string[];
  requiresReview: boolean;
  originalXml: string;
  xmlSha256: string;
  verification: { signatureVerified: false; sefazConsulted: false; currentStatusVerified: false };
};

export class FiscalXmlError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "FiscalXmlError";
    this.code = code;
  }
}

type Node = Record<string, unknown>;
const NFE_NS = "http://www.portalfiscal.inf.br/nfe";
const DS_NS = "http://www.w3.org/2000/09/xmldsig#";
const MAX_XML_BYTES = 2 * 1024 * 1024;
const KEY_PATTERN = /^[0-9]{6}[A-Z0-9]{12}[0-9]{26}$/;
const fail = (code: string, message: string): never => { throw new FiscalXmlError(code, message); };
const localName = (name: string) => name.split(":").at(-1)!;

function node(value: unknown, field: string): Node {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fail("INVALID_STRUCTURE", `O XML precisa conter exatamente um grupo ${field}.`);
  }
  return value as Node;
}

function child(parent: Node, name: string, required = true): unknown {
  const matches = Object.keys(parent).filter((key) => !key.startsWith("@_") && localName(key) === name);
  if (matches.length !== 1) {
    if (!required && matches.length === 0) return undefined;
    return fail("INVALID_STRUCTURE", `Campo ou grupo ${name} ausente ou repetido.`);
  }
  const value = parent[matches[0]];
  if (Array.isArray(value)) return fail("DUPLICATE_ELEMENT", `O campo ou grupo ${name} está repetido.`);
  return value;
}

function children(parent: Node, name: string): unknown[] {
  const keys = Object.keys(parent).filter((key) => !key.startsWith("@_") && localName(key) === name);
  if (keys.length > 1) return fail("DUPLICATE_ELEMENT", `Grupo ${name} repetido em namespaces diferentes.`);
  if (!keys.length) return [];
  return Array.isArray(parent[keys[0]]) ? parent[keys[0]] as unknown[] : [parent[keys[0]]];
}

function decodeText(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, entity: string) => {
    const builtins: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (entity in builtins) return builtins[entity];
    const point = entity.startsWith("#x") ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    if (!(point === 9 || point === 10 || point === 13 || (point >= 32 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff))) {
      return fail("INVALID_ENTITY", "O XML contém uma referência de caractere inválida.");
    }
    return String.fromCodePoint(point);
  });
}

function text(parent: Node, name: string, required = true): string {
  const value = child(parent, name, required);
  if (value === undefined) return "";
  if (typeof value !== "string") return fail("INVALID_FIELD", `O campo ${name} precisa conter texto simples.`);
  const result = decodeText(value).trim();
  if (required && !result) return fail("MISSING_FIELD", `O campo ${name} está vazio.`);
  return result;
}

function checkNamespaces(rootName: string, root: Node): void {
  const stack: Array<{ name: string; value: unknown; inherited: Record<string, string>; depth: number; signature: boolean }> = [{ name: rootName, value: root, inherited: {}, depth: 0, signature: false }];
  let count = 0;
  const forbidden = new Set(["evento", "infEvento", "procEventoNFe", "retEvento", "resEvento", "resNFe", "retConsSitNFe"]);
  while (stack.length) {
    const current = stack.pop()!;
    if (++count > 50000 || current.depth > 64) return fail("XML_LIMIT", "O XML excede o limite de estrutura permitido.");
    if (Array.isArray(current.value)) {
      for (const item of current.value) stack.push({ ...current, value: item });
      continue;
    }
    const own = current.value && typeof current.value === "object" ? current.value as Node : {};
    const ns = { ...current.inherited };
    for (const [key, value] of Object.entries(own)) {
      if (key === "@_xmlns" && typeof value === "string") ns[""] = value;
      if (key.startsWith("@_xmlns:") && typeof value === "string") ns[key.slice(8)] = value;
    }
    const local = localName(current.name);
    if (forbidden.has(local)) return fail("EVENT_NOT_INVOICE", "Eventos, cancelamentos e resumos não podem ser importados como uma NF-e autorizada completa.");
    const prefix = current.name.includes(":") ? current.name.slice(0, current.name.indexOf(":")) : "";
    const signature = current.signature || local === "Signature";
    if (ns[prefix] !== (signature ? DS_NS : NFE_NS)) return fail("INVALID_NAMESPACE", "O XML possui namespace fiscal ou de assinatura incompatível.");
    for (const [key, value] of Object.entries(own)) {
      if (!key.startsWith("@_") && !key.startsWith("#") && !key.startsWith("?")) {
        stack.push({ name: key, value, inherited: ns, depth: current.depth + 1, signature });
      }
    }
  }
}

function mod11(chars: string, maximumWeight: number): number {
  let sum = 0;
  let weight = 2;
  for (let index = chars.length - 1; index >= 0; index--) {
    sum += (chars.charCodeAt(index) - 48) * weight;
    weight = weight === maximumWeight ? 2 : weight + 1;
  }
  const result = 11 - (sum % 11);
  return result >= 10 ? 0 : result;
}

export function normalizeFiscalCnpj(input: string): string {
  if (typeof input !== "string") return fail("INVALID_CNPJ", "Informe o CNPJ da empresa como texto.");
  const value = input.trim().toUpperCase().replace(/[.\-/\s]/g, "");
  if (!/^[A-Z0-9]{12}[0-9]{2}$/.test(value) || /^(\d)\1{13}$/.test(value)) return fail("INVALID_CNPJ", "CNPJ inválido. Preserve as letras quando o CNPJ for alfanumérico.");
  if (String(mod11(value.slice(0, 12), 9)) !== value[12] || String(mod11(value.slice(0, 13), 9)) !== value[13]) return fail("INVALID_CNPJ", "Os dígitos verificadores do CNPJ não conferem.");
  return value;
}

function party(parent: Node, name: string): FiscalParty {
  const group = node(child(parent, name), name);
  if (child(group, "CPF", false) !== undefined || child(group, "idEstrangeiro", false) !== undefined) return fail("COUNTERPARTY_DOCUMENT_UNSUPPORTED", "Este fluxo inicial aceita notas entre pessoas jurídicas identificadas por CNPJ. CPF ou destinatário estrangeiro exige revisão específica.");
  const cnpj = normalizeFiscalCnpj(text(group, "CNPJ"));
  const legalName = text(group, "xNome");
  if (legalName.length > 200) return fail("INVALID_FIELD", "A razão social excede o limite permitido.");
  return { cnpj, name: legalName };
}

function civilDate(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail("INVALID_DATE", `A data ${field} não está no formato AAAA-MM-DD.`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return fail("INVALID_DATE", `A data ${field} não é válida.`);
  return value;
}

function instant(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return fail("INVALID_DATE", `O instante ${field} não é válido ou não informa fuso horário.`);
  civilDate(value.slice(0, 10), field);
  return value;
}

function cents(value: string, field: string, positive = false): number {
  if (!/^\d{1,13}\.\d{2}$/.test(value)) return fail("INVALID_MONEY", `O valor ${field} deve ter duas casas decimais, sem sinal ou notação exponencial.`);
  const result = BigInt(value.replace(".", ""));
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || (positive && result === 0n)) return fail("INVALID_MONEY", `O valor ${field} está fora do limite permitido.`);
  return Number(result);
}

/** Reads an uploaded invoice; does not authenticate its signature or query SEFAZ. */
export async function parseFiscalXml(xml: string, options: { companyCnpj: string; direction: FiscalDirection }): Promise<FiscalXmlDraft> {
  if (typeof xml !== "string" || !xml.trim()) return fail("EMPTY_XML", "Selecione um arquivo XML de NF-e.");
  const bytes = new TextEncoder().encode(xml);
  if (bytes.byteLength > MAX_XML_BYTES) return fail("XML_LIMIT", "O XML deve ter no máximo 2 MiB.");
  if (options.direction !== "payable" && options.direction !== "receivable") return fail("INVALID_DIRECTION", "Selecione contas a pagar ou contas a receber.");
  const company = normalizeFiscalCnpj(options.companyCnpj);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) return fail("UNSAFE_XML", "DTD e declarações de entidades não são permitidos neste importador.");
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(xml)) return fail("INVALID_ENTITY", "O XML contém uma entidade não permitida.");
  if ((xml.match(/</g) ?? []).length > 100000) return fail("XML_LIMIT", "O XML excede o limite de elementos permitido.");
  if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) return fail("MALFORMED_XML", "O arquivo XML está malformado. Use o XML completo fornecido pelo emissor.");
  let parsed: Node;
  try {
    parsed = node(new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: false, ignoreDeclaration: true, ignorePiTags: true, htmlEntities: false }).parse(xml), "documento");
  } catch (error) {
    if (error instanceof FiscalXmlError) throw error;
    return fail("MALFORMED_XML", "Não foi possível interpretar a estrutura do XML.");
  }
  const rootKeys = Object.keys(parsed).filter((key) => !key.startsWith("?") && !key.startsWith("#"));
  if (rootKeys.length !== 1 || !["nfeProc", "procNFe"].includes(localName(rootKeys[0]))) return fail("COMPLETE_INVOICE_REQUIRED", "Importe o XML completo nfeProc com NF-e e protocolo. Resumo, evento e XML sem protocolo não são aceitos.");
  const root = node(parsed[rootKeys[0]], "nfeProc");
  checkNamespaces(rootKeys[0], root);
  if (root["@_versao"] !== "4.00") return fail("UNSUPPORTED_VERSION", "Este importador aceita o leiaute NF-e 4.00.");
  const wrapperElements = Object.keys(root).filter((key) => !key.startsWith("@_") && !key.startsWith("#"));
  if (wrapperElements.some((key) => !["NFe", "protNFe"].includes(localName(key)))) return fail("INVALID_STRUCTURE", "O processo da NF-e contém grupos adicionais incompatíveis.");
  const nfe = node(child(root, "NFe"), "NFe");
  const info = node(child(nfe, "infNFe"), "infNFe");
  const protocol = node(child(root, "protNFe"), "protNFe");
  const authorization = node(child(protocol, "infProt"), "infProt");
  if (info["@_versao"] !== "4.00" || protocol["@_versao"] !== "4.00") return fail("UNSUPPORTED_VERSION", "Os grupos da NF-e precisam informar versão 4.00.");
  const statusCode = text(authorization, "cStat");
  if (!["100", "150"].includes(statusCode)) return fail("NOT_AUTHORIZED", "O protocolo informado não indica autorização de uso. Notas canceladas, denegadas ou rejeitadas não podem gerar títulos neste fluxo.");
  const id = info["@_Id"];
  if (typeof id !== "string" || !id.startsWith("NFe")) return fail("INVALID_KEY", "A identificação da NF-e está ausente ou inválida.");
  const nfKey = id.slice(3);
  if (!KEY_PATTERN.test(nfKey) || String(mod11(nfKey.slice(0, 43), 9)) !== nfKey[43]) return fail("INVALID_KEY", "A chave de acesso ou seu dígito verificador não confere.");
  if (text(authorization, "chNFe") !== nfKey) return fail("PROTOCOL_KEY_MISMATCH", "O protocolo pertence a uma chave de NF-e diferente.");
  const ide = node(child(info, "ide"), "ide");
  if (text(ide, "mod") !== "55" || nfKey.slice(20, 22) !== "55") return fail("UNSUPPORTED_MODEL", "Este fluxo aceita NF-e de mercadorias, modelo 55.");
  const environment = text(ide, "tpAmb");
  if (text(authorization, "tpAmb") !== environment) return fail("PROTOCOL_ENVIRONMENT_MISMATCH", "O ambiente da NF-e difere do protocolo.");
  if (environment !== "1") return fail("HOMOLOGATION_INVOICE", "Notas de homologação não podem alimentar o financeiro real.");
  const issuer = party(info, "emit");
  const recipient = party(info, "dest");
  if (issuer.cnpj === company && recipient.cnpj === company) return fail("COMPANY_AMBIGUOUS", "Emitente e destinatário são a mesma empresa. Revise a operação antes de criar títulos.");
  if ((options.direction === "receivable" ? issuer.cnpj : recipient.cnpj) !== company) return fail("COMPANY_DIRECTION_MISMATCH", options.direction === "receivable" ? "Para contas a receber, o CNPJ informado deve ser o emitente da nota." : "Para contas a pagar, o CNPJ informado deve ser o destinatário da nota.");
  const number = text(ide, "nNF");
  const series = text(ide, "serie");
  if (!/^\d{1,9}$/.test(number) || BigInt(number) === 0n || !/^\d{1,3}$/.test(series)) return fail("INVALID_NUMBER", "Número ou série da NF-e inválidos.");
  const issuedAt = instant(text(ide, "dhEmi"), "emissão");
  const issuedOn = issuedAt.slice(0, 10);
  if (nfKey.slice(6, 20) !== issuer.cnpj || nfKey.slice(22, 25) !== series.padStart(3, "0") || nfKey.slice(25, 34) !== number.padStart(9, "0") || nfKey.slice(2, 6) !== issuedOn.slice(2, 4) + issuedOn.slice(5, 7) || nfKey.slice(0, 2) !== text(ide, "cUF") || nfKey[34] !== text(ide, "tpEmis") || nfKey.slice(35, 43) !== text(ide, "cNF") || nfKey[43] !== text(ide, "cDV")) return fail("KEY_FIELDS_MISMATCH", "Os campos de identificação não correspondem à chave de acesso.");
  const signature = node(child(nfe, "Signature"), "Signature");
  const signedInfo = node(child(signature, "SignedInfo"), "SignedInfo");
  const reference = node(child(signedInfo, "Reference"), "Reference");
  if (reference["@_URI"] !== `#${id}`) return fail("SIGNATURE_REFERENCE_MISMATCH", "A referência da assinatura não aponta para esta NF-e.");
  const signatureDigest = text(reference, "DigestValue");
  const protocolDigest = text(authorization, "digVal");
  if (signatureDigest !== protocolDigest) return fail("PROTOCOL_DIGEST_MISMATCH", "O resumo informado no protocolo difere da assinatura do XML.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signatureDigest) || !/^[A-Za-z0-9+/]+={0,2}$/.test(text(signature, "SignatureValue"))) return fail("INVALID_SIGNATURE_STRUCTURE", "A estrutura textual da assinatura está incompleta.");
  const protocolNumber = text(authorization, "nProt");
  if (!/^(?:\d{15}|\d{17})$/.test(protocolNumber)) return fail("INVALID_PROTOCOL", "O número do protocolo deve conter 15 ou 17 dígitos.");
  const authorizedAt = instant(text(authorization, "dhRecbto"), "autorização");
  const totals = node(child(node(child(info, "total"), "total"), "ICMSTot"), "ICMSTot");
  const totalCents = cents(text(totals, "vNF"), "total da nota", true);
  const warnings = ["XML enviado pelo usuário. Assinatura digital e situação atual na SEFAZ não foram verificadas; o protocolo foi conferido apenas dentro do arquivo."];
  let requiresReview = false;
  const operation = text(ide, "tpNF");
  if (!["0", "1"].includes(operation)) return fail("INVALID_OPERATION", "O tipo de operação da NF-e é inválido.");
  if (operation === "0" || text(ide, "finNFe") !== "1") {
    warnings.push("Nota de entrada ou finalidade especial: confirme o efeito financeiro e a direção selecionada antes de efetivar títulos.");
    requiresReview = true;
  }
  const billingValue = child(info, "cobr", false);
  const billing = billingValue === undefined || (typeof billingValue === "string" && !billingValue.trim()) ? {} : node(billingValue, "cobr");
  const invoiceValue = child(billing, "fat", false);
  let billingTotal: number | null = null;
  if (invoiceValue !== undefined) {
    const invoice = node(invoiceValue, "fat");
    const original = text(invoice, "vOrig", false);
    const discount = text(invoice, "vDesc", false);
    const net = text(invoice, "vLiq", false);
    if (net) billingTotal = cents(net, "líquido da fatura");
    if (original) cents(original, "original da fatura");
    if (discount) cents(discount, "desconto da fatura");
    if (original && net && cents(original, "original da fatura") - (discount ? cents(discount, "desconto da fatura") : 0) !== billingTotal) return fail("INVALID_BILLING_TOTAL", "Original menos desconto não corresponde ao líquido da fatura.");
  }
  const installmentNumbers = new Set<string>();
  const installments = children(billing, "dup").map((value) => {
    const entry = node(value, "dup");
    const installmentNumber = text(entry, "nDup", false);
    if (installmentNumber && installmentNumbers.has(installmentNumber)) return fail("DUPLICATE_INSTALLMENT", "Há números de parcela repetidos no XML.");
    if (installmentNumber) installmentNumbers.add(installmentNumber);
    if (installmentNumber.length > 60) return fail("INVALID_INSTALLMENT", "Número de parcela excede o limite permitido.");
    const due = text(entry, "dVenc", false);
    if (!installmentNumber || !due) {
      warnings.push("Uma parcela está sem número ou vencimento. Complete e revise a condição de cobrança; nenhum prazo foi presumido.");
      requiresReview = true;
    }
    return { number: installmentNumber, dueOn: due ? civilDate(due, "vencimento") : null, amountCents: cents(text(entry, "vDup"), "valor da parcela", true) };
  });
  if (installments.length > 2000) return fail("XML_LIMIT", "O XML excede o limite de parcelas por documento.");
  if (!installments.length) {
    warnings.push("O XML não informa duplicatas. Defina a condição de cobrança e os vencimentos; não foi criada parcela automática.");
    requiresReview = true;
  } else {
    const installmentTotal = installments.reduce((sum, item) => sum + BigInt(item.amountCents), 0n);
    if (installmentTotal !== BigInt(totalCents) || (billingTotal !== null && installmentTotal !== BigInt(billingTotal))) {
      warnings.push("A soma das duplicatas difere do total da nota ou do líquido da fatura. Confirme pagamentos parciais, descontos e saldo de cobrança; nenhum saldo foi inferido.");
      requiresReview = true;
    }
  }
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const xmlSha256 = [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, "0")).join("");
  return { nfKey, number, series, issuedOn, totalCents, issuer, recipient, direction: options.direction, installments, authorization: { protocol: protocolNumber, authorizedAt, statusCode }, source: "imported_xml", warnings: [...new Set(warnings)], requiresReview, originalXml: xml, xmlSha256, verification: { signatureVerified: false, sefazConsulted: false, currentStatusVerified: false } };
}
