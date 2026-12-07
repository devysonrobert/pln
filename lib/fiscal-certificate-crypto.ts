import type * as Forge from "node-forge";
// The package publishes declarations for its root, but not its modular entry points.
// @ts-expect-error node-forge modular entry has no separate declaration file.
import forgeCore from "node-forge/lib/forge.js";
import "node-forge/lib/pki.js";
import "node-forge/lib/sha512.js";
import { FISCAL_CERTIFICATE_LIMITS, type FiscalCertificateValidation } from "./fiscal-certificate-types";
import { normalizeFiscalCnpj } from "./fiscal-xml";

type Asn1 = Forge.asn1.Asn1;
type PbeApi = {
  getCipher(oid: string, parameters: Asn1, password: string): Forge.cipher.BlockCipher;
  generatePkcs12Key(password: string, salt: Forge.util.ByteBuffer, id: number, iterations: number, length: number, digest: Forge.md.MessageDigest): Forge.util.ByteBuffer;
};
const forge = forgeCore as typeof Forge & { pbe: PbeApi };
const parseDer = forge.asn1.fromDer as unknown as (value: string, options: {
  strict: boolean; parseAllBytes: boolean; decodeBitStrings: boolean; maxDepth: number;
}) => Asn1;

/** Limits are a local interoperability policy, not a statement of ICP-Brasil compliance. */
export const FISCAL_PKCS12_CRYPTO_LIMITS = {
  asn1Depth: 32, asn1Nodes: 4096, decodedBytes: 512 * 1024,
  safeContents: 8, bags: 24, certificates: 12,
  kdfIterations: 100_000, kdfWork: 200_000,
  saltBytes: 64, envelopeBytes: 192 * 1024,
} as const;

export class FiscalCertificateCryptoError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message); this.name = "FiscalCertificateCryptoError"; this.code = code;
  }
}
const fail = (code: string, message: string): never => { throw new FiscalCertificateCryptoError(code, message); };
const malformed = (): never => fail("PFX_INVALID", "O arquivo não possui uma estrutura PKCS#12 compatível e íntegra.");
const unsupported = (): never => fail("PFX_UNSUPPORTED", "O certificado utiliza uma estrutura ou algoritmo não suportado neste envio.");
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const U = 0, C = 128;
const OID = {
  data: "1.2.840.113549.1.7.1", encryptedData: "1.2.840.113549.1.7.6",
  keyBag: "1.2.840.113549.1.12.10.1.1", shroudedKeyBag: "1.2.840.113549.1.12.10.1.2",
  certBag: "1.2.840.113549.1.12.10.1.3", x509: "1.2.840.113549.1.9.22.1",
  pbes2: "1.2.840.113549.1.5.13", pbkdf2: "1.2.840.113549.1.5.12",
  tripleDes: "1.2.840.113549.1.12.1.3", rc2: "1.2.840.113549.1.12.1.6",
  rsa: "1.2.840.113549.1.1.1", san: "2.5.29.17", keyUsage: "2.5.29.15",
  basicConstraints: "2.5.29.19", cnpj: "2.16.76.1.3.3", ski: "2.5.29.14", aki: "2.5.29.35",
} as const;
const HASHES: Record<string, { name: "sha1" | "sha256" | "sha384" | "sha512"; web: string; bytes: number; weight: number }> = {
  "1.3.14.3.2.26": { name: "sha1", web: "SHA-1", bytes: 20, weight: 1 },
  "2.16.840.1.101.3.4.2.1": { name: "sha256", web: "SHA-256", bytes: 32, weight: 1 },
  "2.16.840.1.101.3.4.2.2": { name: "sha384", web: "SHA-384", bytes: 48, weight: 2 },
  "2.16.840.1.101.3.4.2.3": { name: "sha512", web: "SHA-512", bytes: 64, weight: 2 },
};
const PRFS: Record<string, string> = {
  "1.2.840.113549.2.7": "1.3.14.3.2.26", "1.2.840.113549.2.9": "2.16.840.1.101.3.4.2.1",
  "1.2.840.113549.2.10": "2.16.840.1.101.3.4.2.2", "1.2.840.113549.2.11": "2.16.840.1.101.3.4.2.3",
};
const AES_CBC_KEYS: Record<string, number> = { "2.16.840.1.101.3.4.1.2": 16, "2.16.840.1.101.3.4.1.22": 24, "2.16.840.1.101.3.4.1.42": 32 };
type Budget = { nodes: number; bytes: number; work: number; bags: number; keys: number };

function binary(bytes: Uint8Array): string {
  let output = "";
  for (let i = 0; i < bytes.length; i += 8192) output += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return output;
}
function bytes(value: string): Uint8Array<ArrayBuffer> { return Uint8Array.from(value, c => c.charCodeAt(0)); }
function owned(value: Uint8Array): Uint8Array<ArrayBuffer> { return Uint8Array.from(value); }
function hex(value: ArrayBuffer): string { return Array.from(new Uint8Array(value), n => n.toString(16).padStart(2, "0")).join(""); }

// Resource-only TLV scan: no value interpretation or allocation of an ASN.1 tree.
// DER definite lengths are required; BER chunked/indefinite exports must be re-exported.
function preflightTlv(value: string, budget: Budget): void {
  let position = 0, roots = 0;
  const stack = [{ end: value.length, depth: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (position === frame.end) { stack.pop(); continue; }
    if (position > frame.end || frame.end - position < 2) return malformed();
    const tag = value.charCodeAt(position++), initialLength = value.charCodeAt(position++);
    if (tag === 0) return malformed();
    if ((tag & 31) === 31) return unsupported();
    let length = initialLength;
    if (initialLength & 128) {
      const count = initialLength & 127;
      if (!count || count > 3 || position + count > frame.end || value.charCodeAt(position) === 0) return malformed();
      length = 0;
      for (let i = 0; i < count; i++) length = length * 256 + value.charCodeAt(position++);
      if (length < 128) return malformed();
    }
    const end = position + length, depth = frame.depth + 1;
    if (end > frame.end) return malformed();
    if (!frame.depth && ++roots > 1) return malformed();
    if (++budget.nodes > FISCAL_PKCS12_CRYPTO_LIMITS.asn1Nodes || depth > FISCAL_PKCS12_CRYPTO_LIMITS.asn1Depth) return fail("PFX_STRUCTURE_LIMIT", "O arquivo excede os limites de complexidade permitidos.");
    if (tag & 32) stack.push({ end, depth });
    else position = end;
  }
  if (roots !== 1) return malformed();
}
function readDer(value: string, budget: Budget): Asn1 {
  budget.bytes += value.length;
  if (!value.length || value.length > FISCAL_CERTIFICATE_LIMITS.fileBytes || budget.bytes > FISCAL_PKCS12_CRYPTO_LIMITS.decodedBytes) {
    return fail("PFX_STRUCTURE_LIMIT", "O arquivo excede os limites de complexidade permitidos.");
  }
  preflightTlv(value, budget);
  return parseDer(value, { strict: true, parseAllBytes: true, decodeBitStrings: false, maxDepth: FISCAL_PKCS12_CRYPTO_LIMITS.asn1Depth });
}
function children(node: Asn1 | undefined, type = 16, tagClass = U, min = 0, max = 64): Asn1[] {
  if (!node || node.tagClass !== tagClass || node.type !== type || !node.constructed || !Array.isArray(node.value) || node.value.length < min || node.value.length > max) return malformed();
  return node.value;
}
function primitive(node: Asn1 | undefined, type: number, tagClass = U): string {
  if (!node || node.tagClass !== tagClass || node.type !== type || node.constructed || typeof node.value !== "string") return malformed();
  return node.value;
}
function explicit(node: Asn1 | undefined, tag = 0): Asn1 { return children(node, tag, C, 1, 1)[0]; }
function oid(node: Asn1 | undefined): string {
  const raw = primitive(node, 6);
  if (!raw.length || raw.length > 64) return malformed();
  const value = forge.asn1.derToOid(raw);
  if (forge.asn1.oidToDer(value).getBytes() !== raw) return malformed();
  return value;
}
function integerBytes(node: Asn1 | undefined, maxBytes = 4): string {
  const value = primitive(node, 2);
  if (!value.length || value.length > maxBytes || (value.charCodeAt(0) & 128) || (value.length > 1 && value.charCodeAt(0) === 0 && !(value.charCodeAt(1) & 128))) return malformed();
  return value;
}
function integer(node: Asn1 | undefined, max = 0x7fffffff): number {
  const value = integerBytes(node);
  let result = 0;
  for (let i = 0; i < value.length; i++) result = result * 256 + value.charCodeAt(i);
  if (result > max) return malformed();
  return result;
}
function nullOrAbsent(node: Asn1 | undefined): void { if (node && primitive(node, 5) !== "") malformed(); }
function salt(node: Asn1 | undefined): string {
  const value = primitive(node, 4);
  if (value.length < 8 || value.length > FISCAL_PKCS12_CRYPTO_LIMITS.saltBytes) return fail("PFX_KDF_LIMIT", "Os parâmetros de proteção do arquivo estão fora dos limites suportados.");
  return value;
}
function chargeKdf(node: Asn1 | undefined, budget: Budget, blocks: number, defaultOne = false): number {
  const count = !node && defaultOne ? 1 : integer(node);
  if (count < 1 || count > FISCAL_PKCS12_CRYPTO_LIMITS.kdfIterations || budget.work + count * blocks > FISCAL_PKCS12_CRYPTO_LIMITS.kdfWork) {
    return fail("PFX_KDF_LIMIT", "O custo de proteção deste arquivo excede o limite de processamento permitido.");
  }
  budget.work += count * blocks;
  return count;
}
function checkEncryption(algorithm: Asn1, budget: Budget): { oid: string; parameters: Asn1; blockBytes: number } {
  const values = children(algorithm, 16, U, 2, 2);
  const id = oid(values[0]);
  if (id === OID.tripleDes || id === OID.rc2) {
    const params = children(values[1], 16, U, 2, 2);
    salt(params[0]);
    // PKCS#12 derives the key and IV separately; 3DES needs two SHA-1 key blocks.
    chargeKdf(params[1], budget, id === OID.tripleDes ? 3 : 2);
    return { oid: id, parameters: values[1], blockBytes: 8 };
  }
  if (id !== OID.pbes2) return unsupported();
  const params = children(values[1], 16, U, 2, 2);
  const kdf = children(params[0], 16, U, 2, 2), encryption = children(params[1], 16, U, 2, 2);
  if (oid(kdf[0]) !== OID.pbkdf2) return unsupported();
  const keyLength = AES_CBC_KEYS[oid(encryption[0])];
  if (!keyLength) return unsupported();
  if (primitive(encryption[1], 4).length !== 16) return malformed();
  const kdfParams = children(kdf[1], 16, U, 2, 4);
  salt(kdfParams[0]);
  let index = 2;
  if (kdfParams[index]?.type === 2 && kdfParams[index].tagClass === U) {
    if (integer(kdfParams[index++], 32) !== keyLength) return malformed();
  }
  let hash = HASHES["1.3.14.3.2.26"];
  if (kdfParams[index]) {
    const prf = children(kdfParams[index++], 16, U, 1, 2);
    hash = HASHES[PRFS[oid(prf[0])]];
    if (!hash) return unsupported();
    nullOrAbsent(prf[1]);
  }
  if (index !== kdfParams.length) return malformed();
  chargeKdf(kdfParams[1], budget, Math.ceil(keyLength / hash.bytes) * hash.weight);
  return { oid: id, parameters: values[1], blockBytes: 16 };
}
function decryptPbe(algorithm: Asn1, ciphertext: string, password: string, budget: Budget): string {
  const checked = checkEncryption(algorithm, budget);
  if (!ciphertext.length || ciphertext.length > FISCAL_CERTIFICATE_LIMITS.fileBytes || ciphertext.length % checked.blockBytes) return malformed();
  // No KDF is invoked before checkEncryption has charged the complete operation.
  // PKCS#12 legacy PBE uses BMP/UTF-16; PBES2/PBKDF2 consumes UTF-8 bytes.
  // Forge's PBKDF2 API takes a binary byte string, not a JavaScript Unicode string.
  const passwordInput = checked.oid === OID.pbes2 ? forge.util.encodeUtf8(password) : password;
  const cipher = forge.pbe.getCipher(checked.oid, checked.parameters, passwordInput);
  cipher.update(forge.util.createBuffer(ciphertext));
  if (!cipher.finish()) return fail("PFX_PASSWORD_OR_INTEGRITY", "Não foi possível validar a senha e a integridade do certificado.");
  return cipher.output.getBytes();
}

async function authenticatePfx(root: Asn1, password: string, budget: Budget): Promise<string> {
  const pfx = children(root, 16, U, 2, 3);
  if (integer(pfx[0]) !== 3) return unsupported();
  if (pfx.length !== 3) return fail("PFX_MAC_REQUIRED", "O arquivo precisa conter proteção de integridade por senha (MAC).");
  const authSafe = children(pfx[1], 16, U, 2, 2);
  if (oid(authSafe[0]) !== OID.data) return unsupported();
  const content = primitive(explicit(authSafe[1]), 4);
  const mac = children(pfx[2], 16, U, 2, 3), digestInfo = children(mac[0], 16, U, 2, 2);
  const digestAlgorithm = children(digestInfo[0], 16, U, 1, 2);
  const hash = HASHES[oid(digestAlgorithm[0])];
  if (!hash) return unsupported();
  nullOrAbsent(digestAlgorithm[1]);
  const digest = primitive(digestInfo[1], 4);
  if (digest.length !== hash.bytes) return malformed();
  const macSalt = salt(mac[1]), count = chargeKdf(mac[2], budget, hash.weight, true);
  const macKey = forge.pbe.generatePkcs12Key(password, forge.util.createBuffer(macSalt), 3, count, hash.bytes, forge.md[hash.name].create());
  const keyBytes = bytes(macKey.getBytes());
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: hash.web }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, bytes(digest), bytes(content));
    if (!valid) return fail("PFX_PASSWORD_OR_INTEGRITY", "Não foi possível validar a senha e a integridade do certificado.");
  } finally { keyBytes.fill(0); }
  return content;
}

function rsaAlgorithm(node: Asn1): void {
  const algorithm = children(node, 16, U, 1, 2);
  if (oid(algorithm[0]) !== OID.rsa) return fail("PFX_RSA_REQUIRED", "Este envio aceita somente certificados RSA de 2.048 a 4.096 bits.");
  nullOrAbsent(algorithm[1]);
}
function rsaComponents(modulus: Asn1, exponent: Asn1): void {
  const n = integerBytes(modulus, 513), e = integer(exponent, 0x7fffffff);
  const nBytes = n.charCodeAt(0) === 0 ? n.slice(1) : n;
  const bits = (nBytes.length - 1) * 8 + (32 - Math.clz32(nBytes.charCodeAt(0)));
  if (bits < 2048 || bits > 4096 || e < 3 || !(e % 2)) return fail("PFX_RSA_REQUIRED", "Este envio aceita somente certificados RSA de 2.048 a 4.096 bits.");
}
function readPrivateKey(info: Asn1, budget: Budget): Forge.pki.rsa.PrivateKey {
  const values = children(info, 16, U, 3, 4);
  if (integer(values[0]) !== 0) return unsupported();
  rsaAlgorithm(values[1]);
  if (values[3]) children(values[3], 0, C);
  const rsa = children(readDer(primitive(values[2], 4), budget), 16, U, 9, 9);
  if (integer(rsa[0]) !== 0) return unsupported();
  rsaComponents(rsa[1], rsa[2]);
  for (let i = 3; i < rsa.length; i++) if (!integerBytes(rsa[i], 513).split("").some(c => c.charCodeAt(0) !== 0)) return malformed();
  return forge.pki.privateKeyFromAsn1(info);
}
type LocalCertificate = {
  subject: { attributes: Forge.pki.CertificateField[] }; issuer: { attributes: Forge.pki.CertificateField[] };
  serialNumber: string; validity: { notBefore: Date; notAfter: Date }; publicKey: Forge.pki.rsa.PublicKey;
};
type CertificateRecord = { certificate: LocalCertificate; der: string; subjectDer: string; issuerDer: string; extensions: Map<string, Asn1> };
function distinguishedName(node: Asn1): { attributes: Forge.pki.CertificateField[] } {
  const attributes: Forge.pki.CertificateField[] = [];
  for (const rdn of children(node, 16, U, 0, 32)) {
    for (const attribute of children(rdn, 17, U, 1, 16)) {
      const fields = children(attribute, 16, U, 2, 2), id = oid(fields[0]);
      const string = fields[1];
      if (![12, 19, 20, 22, 30].includes(string.type)) return unsupported();
      let value = primitive(string, string.type);
      if (string.type === 12) value = decoder.decode(bytes(value));
      if (string.type === 19 && !/^[A-Za-z0-9 '()+,\-./:=?]*$/.test(value)) return malformed();
      if (string.type === 22 && /[^\u0000-\u007f]/.test(value)) return malformed();
      if (string.type === 30 && /[\ud800-\udfff]/.test(value)) return malformed();
      attributes.push({ type: id, value });
    }
  }
  return { attributes };
}
function certificateTime(node: Asn1): Date {
  if (node.type !== 23 && node.type !== 24) return malformed();
  const text = primitive(node, node.type);
  const pattern = node.type === 23 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/ : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/;
  const match = pattern.exec(text);
  if (!match) return malformed();
  const parts = match.slice(1).map(Number);
  if (node.type === 23) parts[0] += parts[0] >= 50 ? 1900 : 2000;
  const [year, month, day, hour, minute, second] = parts;
  if (year < 1950 || year > 9999) return malformed();
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return malformed();
  return date;
}
function readCertificate(der: string, budget: Budget): CertificateRecord {
  const root = readDer(der, budget), certificate = children(root, 16, U, 3, 3);
  const tbs = children(certificate[0], 16, U, 7, 10);
  if (integer(explicit(tbs[0])) !== 2) return unsupported();
  const serial = integerBytes(tbs[1], 20);
  if (!serial.split("").some(c => c.charCodeAt(0) !== 0)) return malformed();
  const signatureAlgorithm = children(certificate[1], 16, U, 1, 2);
  oid(signatureAlgorithm[0]);
  if (forge.asn1.toDer(certificate[1]).getBytes() !== forge.asn1.toDer(tbs[2]).getBytes()) return malformed();
  const signature = primitive(certificate[2], 3);
  if (signature.length < 2 || signature.length > 1025 || signature.charCodeAt(0) !== 0) return malformed();
  const validity = children(tbs[4], 16, U, 2, 2);
  const notBefore = certificateTime(validity[0]), notAfter = certificateTime(validity[1]);
  const spki = children(tbs[6], 16, U, 2, 2);
  rsaAlgorithm(spki[0]);
  const bitString = primitive(spki[1], 3);
  if (bitString.charCodeAt(0) !== 0) return malformed();
  const publicKeyNode = readDer(bitString.slice(1), budget);
  const publicKey = children(publicKeyNode, 16, U, 2, 2);
  rsaComponents(publicKey[0], publicKey[1]);
  const extensions = new Map<string, Asn1>();
  const optional = tbs.slice(7);
  if (optional.some((n, index) => n.tagClass !== C || ![1, 2, 3].includes(n.type) || (index && optional[index - 1].type >= n.type))) return malformed();
  const groups = optional.filter(n => n.type === 3);
  if (groups.length !== 1) return malformed();
  for (const ext of children(explicit(groups[0], 3), 16, U, 1, 32)) {
    const values = children(ext, 16, U, 2, 3), id = oid(values[0]);
    if (extensions.has(id)) return malformed();
    if (values.length === 3) {
      const critical = primitive(values[1], 1);
      if (critical !== "\x00" && critical !== "\xff") return malformed();
    }
    extensions.set(id, readDer(primitive(values.at(-1), 4), budget));
  }
  // Do not use certificateFromAsn1 here: it re-parses extension octets with
  // speculative BIT STRING recursion outside our cumulative resource budget.
  return { certificate: {
    subject: distinguishedName(tbs[5]), issuer: distinguishedName(tbs[3]),
    serialNumber: forge.util.bytesToHex(serial), validity: { notBefore, notAfter },
    publicKey: forge.pki.publicKeyFromAsn1(publicKeyNode),
  }, der, subjectDer: forge.asn1.toDer(tbs[5]).getBytes(), issuerDer: forge.asn1.toDer(tbs[3]).getBytes(), extensions };
}
function isCa(record: CertificateRecord): boolean {
  const extension = record.extensions.get(OID.basicConstraints);
  if (!extension) return fail("PFX_CERTIFICATE_USAGE", "O certificado não informa as restrições básicas exigidas neste envio.");
  const values = children(extension, 16, U, 0, 2);
  if (!values.length) return false;
  const value = primitive(values[0], 1);
  if (value !== "\x00" && value !== "\xff") return malformed();
  if (values[1]) integer(values[1]);
  return value === "\xff";
}
function certificateCnpj(record: CertificateRecord): string {
  const san = record.extensions.get(OID.san);
  if (!san) return fail("PFX_CNPJ_MISSING", "O certificado não contém o CNPJ no campo de identificação suportado.");
  const found: string[] = [];
  for (const name of children(san, 16, U, 1, 64)) {
    if (name.tagClass !== C || name.type !== 0) continue;
    const otherName = children(name, 0, C, 2, 2);
    if (oid(otherName[0]) !== OID.cnpj) continue;
    const value = explicit(otherName[1]);
    if (value.tagClass !== U || ![4, 12, 19, 22].includes(value.type)) return malformed();
    const raw = primitive(value, value.type);
    if (!/^[A-Z0-9]{12}[0-9]{2}$/.test(raw)) return fail("PFX_CNPJ_INVALID", "O CNPJ contido no certificado não é válido.");
    found.push(raw);
  }
  if (found.length !== 1) return fail("PFX_CNPJ_MISSING", "O certificado precisa identificar exatamente um CNPJ no campo suportado.");
  try { return normalizeFiscalCnpj(found[0]); } catch { return fail("PFX_CNPJ_INVALID", "O CNPJ contido no certificado não é válido."); }
}
function checkSignatureUsage(record: CertificateRecord): void {
  const value = primitive(record.extensions.get(OID.keyUsage), 3);
  const unused = value.charCodeAt(0), last = value.charCodeAt(value.length - 1);
  if (value.length < 2 || value.length > 3 || unused > 7 || (last & ((1 << unused) - 1))) return malformed();
  if (!(value.charCodeAt(1) & 128)) return fail("PFX_CERTIFICATE_USAGE", "O certificado não permite assinatura digital.");
}
function displayName(attributes: Forge.pki.CertificateField[]): string {
  const field = attributes.find(a => a.type === "2.5.4.3");
  return typeof field?.value === "string" ? field.value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 320) : "";
}
function checkInput(pfxBytes: Uint8Array, password: string): void {
  if (!(pfxBytes instanceof Uint8Array) || pfxBytes.length < 32 || pfxBytes.length > FISCAL_CERTIFICATE_LIMITS.fileBytes) return fail("PFX_FILE_LIMIT", "Envie um arquivo PFX/P12 de até 128 KiB.");
  if (typeof password !== "string" || password.length > FISCAL_CERTIFICATE_LIMITS.passwordCharacters || password.includes("\u0000")) return fail("PFX_PASSWORD_LIMIT", "A senha deve ter até 256 caracteres, sem caracteres nulos.");
}

type ParsedFiscalPkcs12 = { validation: FiscalCertificateValidation; privateKey: Forge.pki.rsa.PrivateKey; selected: CertificateRecord; certificates: CertificateRecord[] };

/** One bounded parse shared by local validation and the private Node TLS bridge. */
async function parseFiscalPkcs12(pfxBytes: Uint8Array, password: string, expectedCnpj: string, now: Date): Promise<ParsedFiscalPkcs12> {
  try {
    checkInput(pfxBytes, password);
    let expected: string;
    try { expected = normalizeFiscalCnpj(expectedCnpj); } catch { return fail("PFX_COMPANY_CNPJ", "O CNPJ da empresa selecionada é inválido."); }
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return fail("PFX_CLOCK_INVALID", "Não foi possível verificar a vigência do certificado.");
    const budget: Budget = { nodes: 0, bytes: 0, work: 0, bags: 0, keys: 0 };
    const authSafe = await authenticatePfx(readDer(binary(pfxBytes), budget), password, budget);
    const contents = children(readDer(authSafe, budget), 16, U, 1, FISCAL_PKCS12_CRYPTO_LIMITS.safeContents);
    const certificates: CertificateRecord[] = [];
    let privateKey: Forge.pki.rsa.PrivateKey | undefined;
    for (const content of contents) {
      const info = children(content, 16, U, 2, 2), type = oid(info[0]);
      const body = explicit(info[1]);
      let safeDer: string;
      if (type === OID.data) safeDer = primitive(body, 4);
      else if (type === OID.encryptedData) {
        const encryptedData = children(body, 16, U, 2, 2);
        if (integer(encryptedData[0]) !== 0) return unsupported();
        const encryptedInfo = children(encryptedData[1], 16, U, 3, 3);
        if (oid(encryptedInfo[0]) !== OID.data) return unsupported();
        safeDer = decryptPbe(encryptedInfo[1], primitive(encryptedInfo[2], 0, C), password, budget);
      } else return unsupported();
      for (const bag of children(readDer(safeDer, budget), 16, U, 1, FISCAL_PKCS12_CRYPTO_LIMITS.bags)) {
        if (++budget.bags > FISCAL_PKCS12_CRYPTO_LIMITS.bags) return fail("PFX_STRUCTURE_LIMIT", "O arquivo contém objetos além do limite permitido.");
        const values = children(bag, 16, U, 2, 3), bagType = oid(values[0]);
        const bagValue = explicit(values[1]);
        if (values[2]) children(values[2], 17, U);
        if (bagType === OID.keyBag || bagType === OID.shroudedKeyBag) {
          if (++budget.keys !== 1) return fail("PFX_AMBIGUOUS_KEY", "Envie um arquivo com uma única chave privada da empresa.");
          let keyInfo = bagValue;
          if (bagType === OID.shroudedKeyBag) {
            const encrypted = children(bagValue, 16, U, 2, 2);
            keyInfo = readDer(decryptPbe(encrypted[0], primitive(encrypted[1], 4), password, budget), budget);
          }
          privateKey = readPrivateKey(keyInfo, budget);
        } else if (bagType === OID.certBag) {
          if (certificates.length >= FISCAL_PKCS12_CRYPTO_LIMITS.certificates) return fail("PFX_STRUCTURE_LIMIT", "O arquivo contém certificados além do limite permitido.");
          const certBag = children(bagValue, 16, U, 2, 2);
          if (oid(certBag[0]) !== OID.x509) return unsupported();
          certificates.push(readCertificate(primitive(explicit(certBag[1]), 4), budget));
        } else return unsupported();
      }
    }
    if (!privateKey) return fail("PFX_PRIVATE_KEY_MISSING", "O arquivo precisa incluir a chave privada do certificado.");
    const matches = certificates.filter(record => {
      const pub = record.certificate.publicKey as Forge.pki.rsa.PublicKey;
      return privateKey!.n.equals(pub.n) && privateKey!.e.equals(pub.e);
    });
    if (matches.length !== 1) return fail("PFX_KEY_PAIR_MISMATCH", "Não foi encontrado um único certificado correspondente à chave privada.");
    const selected = matches[0], certificate = selected.certificate;
    if (isCa(selected)) return fail("PFX_CA_CERTIFICATE", "Envie o certificado da empresa, não um certificado de autoridade certificadora.");
    if (certificates.some(record => record !== selected && !isCa(record))) return fail("PFX_AMBIGUOUS_CERTIFICATE", "O arquivo contém mais de um certificado de titular. Exporte apenas o certificado da empresa e sua cadeia.");
    checkSignatureUsage(selected);
    const cnpj = certificateCnpj(selected);
    if (cnpj !== expected) return fail("PFX_CNPJ_MISMATCH", "O CNPJ do certificado não corresponde à empresa selecionada.");
    const from = certificate.validity.notBefore, to = certificate.validity.notAfter;
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to) return malformed();
    if (now < from) return fail("PFX_NOT_YET_VALID", "O certificado ainda não está dentro do período de validade.");
    if (now >= to) return fail("PFX_EXPIRED", "O certificado está vencido. Envie um certificado vigente.");
    const privateDer = bytes(forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(privateKey))).getBytes());
    try {
      const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
      const signingKey = await crypto.subtle.importKey("pkcs8", privateDer, algorithm, false, ["sign"]);
      const publicDer = bytes(forge.asn1.toDer(forge.pki.publicKeyToAsn1(certificate.publicKey)).getBytes());
      const verificationKey = await crypto.subtle.importKey("spki", publicDer, algorithm, false, ["verify"]);
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const signature = await crypto.subtle.sign(algorithm, signingKey, challenge);
      if (!await crypto.subtle.verify(algorithm, verificationKey, signature, challenge)) return fail("PFX_KEY_PAIR_MISMATCH", "Não foi possível comprovar a correspondência entre certificado e chave privada.");
    } finally { privateDer.fill(0); }
    const validation: FiscalCertificateValidation = {
      certificateCnpj: cnpj, subject: displayName(certificate.subject.attributes), issuer: displayName(certificate.issuer.attributes),
      serialNumber: certificate.serialNumber.toUpperCase(), fingerprintSha256: hex(await crypto.subtle.digest("SHA-256", bytes(selected.der))),
      validFrom: from.toISOString(), validTo: to.toISOString(), keyAlgorithm: "RSA", keyBits: privateKey.n.bitLength(), keyPairVerified: true,
      chainTrust: "not_checked", revocationStatus: "not_checked", sefazConnected: false,
    };
    return { validation, privateKey, selected, certificates };
  } catch (error) {
    if (error instanceof FiscalCertificateCryptoError) throw error;
    return malformed(); // Do not return library messages, ASN.1 captures, file contents or passwords.
  }
}

/** Local structural/possession checks only. This does NOT validate ICP trust, revocation, or SEFAZ access. */
export async function validateFiscalPkcs12(pfxBytes: Uint8Array, password: string, expectedCnpj: string, now = new Date()): Promise<FiscalCertificateValidation> {
  return (await parseFiscalPkcs12(pfxBytes, password, expectedCnpj, now)).validation;
}

export interface FiscalTlsMaterial {
  validation: FiscalCertificateValidation;
  privateKeyPem: string;
  certificateChainPem: string;
}

/** Key identifiers are read only for TLS ordering; upload validation is unchanged. */
function chainKeyIdentifier(record: CertificateRecord, authority: boolean): string | undefined {
  const extension = record.extensions.get(authority ? OID.aki : OID.ski);
  if (!extension) return undefined;
  let value: string | undefined;
  if (!authority) value = primitive(extension, 4);
  else {
    const parts = children(extension, 16, U, 0, 3);
    if (parts.some((part, index) => part.tagClass !== C || ![0, 1, 2].includes(part.type) || (index > 0 && parts[index - 1].type >= part.type))) return fail("PFX_CHAIN_INVALID", "Não foi possível interpretar os identificadores da cadeia do certificado.");
    const key = parts.find(part => part.type === 0);
    if (key) value = primitive(key, 0, C);
  }
  if (value !== undefined && (value.length < 1 || value.length > 64)) return fail("PFX_CHAIN_INVALID", "Os identificadores da cadeia estão fora do formato suportado.");
  return value;
}

/**
 * Orders already inspected records. DN/AKI/SKI linkage is NOT signature, trust,
 * path-length, policy, expiry-of-CA or revocation validation. Native TLS and
 * the remote verifier retain their respective authentication responsibilities.
 * A missing terminal CA is allowed (including a leaf-only PFX). Unrelated CAs,
 * ambiguous alternatives and loops are rejected instead of guessed or appended.
 */
function tlsCertificateChain(parsed: ParsedFiscalPkcs12): CertificateRecord[] {
  const caRecords = Array.from(new Map(parsed.certificates.filter(record => record !== parsed.selected).map(record => [record.der, record])).values());
  const identifiers = new Map<CertificateRecord, { ski?: string; aki?: string }>();
  for (const record of [parsed.selected, ...caRecords]) identifiers.set(record, { ski: chainKeyIdentifier(record, false), aki: chainKeyIdentifier(record, true) });
  const path = [parsed.selected], visited = new Set(path), remaining = new Set(caRecords);
  let current = parsed.selected;
  while (path.length <= FISCAL_PKCS12_CRYPTO_LIMITS.certificates) {
    let candidates = caRecords.filter(record => record.subjectDer === current.issuerDer);
    const authorityKey = identifiers.get(current)!.aki;
    if (authorityKey !== undefined) {
      const exact = candidates.filter(record => identifiers.get(record)!.ski === authorityKey);
      // A present matching key identifier is more specific than a name-only
      // candidate. Explicitly conflicting SKIs can never act as the issuer.
      candidates = exact.length ? exact : candidates.filter(record => identifiers.get(record)!.ski === undefined);
    }
    if (candidates.length > 1) return fail("PFX_CHAIN_AMBIGUOUS", "A cadeia possui mais de um emissor possível. Exporte o certificado com uma única cadeia completa.");
    const parent = candidates[0];
    if (!parent || parent === current) {
      if (remaining.size) return fail("PFX_CHAIN_INVALID", "A cadeia contém autoridades que não puderam ser vinculadas ao certificado. Exporte novamente a cadeia da empresa.");
      return path;
    }
    if (visited.has(parent)) return fail("PFX_CHAIN_INVALID", "A cadeia do certificado contém um vínculo circular e não pode ser usada na conexão.");
    path.push(parent); visited.add(parent); remaining.delete(parent); current = parent;
  }
  return fail("PFX_CHAIN_INVALID", "A cadeia do certificado excede o limite permitido.");
}

/**
 * Private bridge use only. NEVER serialize this return value into an API response,
 * log it, or persist it. PEM conversion uses the already bounded DER records;
 * no second certificate/extension parse and no claim of chain trust are made.
 * The matching leaf is first, followed by ordered intermediates and any supplied
 * terminal CA. Bag order is never used as the TLS chain order.
 */
export async function extractFiscalTlsMaterial(pfxBytes: Uint8Array, password: string, expectedCnpj: string, now = new Date()): Promise<FiscalTlsMaterial> {
  const parsed = await parseFiscalPkcs12(pfxBytes, password, expectedCnpj, now);
  try {
    return {
      validation: parsed.validation,
      privateKeyPem: forge.pki.privateKeyToPem(parsed.privateKey),
      certificateChainPem: tlsCertificateChain(parsed)
        .map(record => forge.pem.encode({ type: "CERTIFICATE", body: record.der })).join(""),
    };
  } catch (error) {
    if (error instanceof FiscalCertificateCryptoError) throw error;
    return fail("PFX_TLS_EXPORT_FAILED", "Não foi possível preparar o certificado para a conexão fiscal.");
  }
}

export interface FiscalCertificateVaultContext { ownerId: string; companyId: string; companyCnpj: string; certificateId: string }
export interface FiscalCertificateSecret { pfxBytes: Uint8Array; password: string }
const ENVELOPE_ALGORITHM = "A256GCM-DEK", KEY_VERSION = "v1";

function base64(value: Uint8Array): string { return btoa(binary(value)); }
function unbase64(value: unknown, maximum: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || !value.length || value.length > 4 * Math.ceil(maximum / 3) || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
  let decoded: Uint8Array<ArrayBuffer>;
  try { decoded = bytes(atob(value)); } catch { return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado."); }
  if (decoded.length > maximum || base64(decoded) !== value) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
  return decoded;
}
function contextAad(context: FiscalCertificateVaultContext, purpose: "key" | "payload"): Uint8Array<ArrayBuffer> {
  if (!context || [context.ownerId, context.companyId, context.certificateId].some(v => typeof v !== "string" || !v.length || v.length > 256 || /[\u0000-\u001f\u007f]/.test(v))) return fail("VAULT_CONTEXT_INVALID", "Não foi possível identificar o contexto do certificado.");
  let cnpj: string;
  try { cnpj = normalizeFiscalCnpj(context.companyCnpj); } catch { return fail("VAULT_CONTEXT_INVALID", "Não foi possível identificar o contexto do certificado."); }
  return encoder.encode(JSON.stringify(["PLN-FISCAL-VAULT", 1, KEY_VERSION, ENVELOPE_ALGORITHM, purpose, context.ownerId, context.companyId, cnpj, context.certificateId]));
}
async function rootKey(masterKey: string): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = unbase64(masterKey, 32); } catch { return fail("VAULT_UNAVAILABLE", "O armazenamento seguro de certificados não está disponível."); }
  if (raw.length !== 32) return fail("VAULT_UNAVAILABLE", "O armazenamento seguro de certificados não está disponível.");
  try { return await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]); } finally { raw.fill(0); }
}
async function wrappingKey(masterKey: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("PLN-FISCAL-VAULT-v1"), info: encoder.encode("certificate-key-wrapping") }, await rootKey(masterKey), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
function aes(iv: Uint8Array<ArrayBuffer>, additionalData: Uint8Array<ArrayBuffer>): AesGcmParams { return { name: "AES-GCM", iv, additionalData, tagLength: 128 }; }

/** Private server-side envelope. A separate random DEK is generated for every write. */
export async function encryptFiscalCertificate(secret: FiscalCertificateSecret, context: FiscalCertificateVaultContext, masterKey: string): Promise<Uint8Array> {
  let plain: Uint8Array<ArrayBuffer> | undefined, dek: Uint8Array<ArrayBuffer> | undefined;
  try {
    checkInput(secret.pfxBytes, secret.password);
    const keyAad = contextAad(context, "key"), payloadAad = contextAad(context, "payload"), kek = await wrappingKey(masterKey);
    const passwordBytes = encoder.encode(secret.password);
    plain = new Uint8Array(4 + passwordBytes.length + secret.pfxBytes.length);
    new DataView(plain.buffer).setUint32(0, passwordBytes.length);
    plain.set(passwordBytes, 4); plain.set(secret.pfxBytes, 4 + passwordBytes.length); passwordBytes.fill(0);
    dek = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey("raw", dek, "AES-GCM", false, ["encrypt"]);
    const wrappedKeyIv = crypto.getRandomValues(new Uint8Array(12)), payloadIv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedKey = new Uint8Array(await crypto.subtle.encrypt(aes(wrappedKeyIv, keyAad), kek, dek));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt(aes(payloadIv, payloadAad), key, plain));
    return encoder.encode(JSON.stringify({ version: 1, keyVersion: KEY_VERSION, algorithm: ENVELOPE_ALGORITHM, wrappedKeyIv: base64(wrappedKeyIv), wrappedKey: base64(wrappedKey), payloadIv: base64(payloadIv), ciphertext: base64(ciphertext) }));
  } catch (error) {
    if (error instanceof FiscalCertificateCryptoError) throw error;
    return fail("VAULT_ENCRYPTION_FAILED", "Não foi possível proteger o certificado. Nenhum conteúdo deve ser salvo.");
  } finally { plain?.fill(0); dek?.fill(0); }
}

/** Internal use only: never expose this operation as a download endpoint. */
export async function decryptFiscalCertificate(envelope: Uint8Array, context: FiscalCertificateVaultContext, masterKey: string): Promise<FiscalCertificateSecret> {
  let plain: Uint8Array<ArrayBuffer> | undefined, dek: Uint8Array<ArrayBuffer> | undefined;
  try {
    const keyAad = contextAad(context, "key"), payloadAad = contextAad(context, "payload"), kek = await wrappingKey(masterKey);
    if (!(envelope instanceof Uint8Array) || envelope.length > FISCAL_PKCS12_CRYPTO_LIMITS.envelopeBytes) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    const decoded: unknown = JSON.parse(decoder.decode(envelope));
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    const value = decoded as Record<string, unknown>;
    const fields = ["version", "keyVersion", "algorithm", "wrappedKeyIv", "wrappedKey", "payloadIv", "ciphertext"];
    if (Object.keys(value).length !== fields.length || fields.some(f => !(f in value)) || value.version !== 1 || value.keyVersion !== KEY_VERSION || value.algorithm !== ENVELOPE_ALGORITHM) return fail("VAULT_ENVELOPE_INVALID", "A versão do conteúdo protegido não é compatível.");
    const wrappedKeyIv = unbase64(value.wrappedKeyIv, 12), wrappedKey = unbase64(value.wrappedKey, 48), payloadIv = unbase64(value.payloadIv, 12);
    const ciphertext = unbase64(value.ciphertext, FISCAL_CERTIFICATE_LIMITS.fileBytes + 1024 + 20);
    if (wrappedKeyIv.length !== 12 || payloadIv.length !== 12 || wrappedKey.length !== 48 || ciphertext.length < 52) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    dek = new Uint8Array(await crypto.subtle.decrypt(aes(wrappedKeyIv, keyAad), kek, wrappedKey));
    if (dek.length !== 32) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    const key = await crypto.subtle.importKey("raw", dek, "AES-GCM", false, ["decrypt"]);
    plain = new Uint8Array(await crypto.subtle.decrypt(aes(payloadIv, payloadAad), key, ciphertext));
    if (plain.length < 36) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    const passwordLength = new DataView(plain.buffer).getUint32(0);
    if (passwordLength > 1024 || 4 + passwordLength + 32 > plain.length) return fail("VAULT_ENVELOPE_INVALID", "O conteúdo protegido não pôde ser validado.");
    const password = decoder.decode(plain.subarray(4, 4 + passwordLength)), pfxBytes = owned(plain.subarray(4 + passwordLength));
    checkInput(pfxBytes, password);
    return { password, pfxBytes };
  } catch (error) {
    if (error instanceof FiscalCertificateCryptoError) throw error;
    return fail("VAULT_DECRYPTION_FAILED", "Não foi possível autenticar e abrir o conteúdo protegido.");
  } finally { plain?.fill(0); dek?.fill(0); }
}

/** Keyed, domain-separated idempotency fingerprint; does not expose a password hash. */
export async function fiscalCertificateRequestDigest(payload: string, masterKey: string): Promise<string> {
  try {
    if (typeof payload !== "string" || payload.length > FISCAL_CERTIFICATE_LIMITS.multipartBytes) return fail("VAULT_DIGEST_LIMIT", "O pedido excede o limite permitido.");
    const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("PLN-FISCAL-VAULT-v1"), info: encoder.encode("certificate-request-digest") }, await rootKey(masterKey), { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  } catch (error) {
    if (error instanceof FiscalCertificateCryptoError) throw error;
    return fail("VAULT_DIGEST_FAILED", "Não foi possível conferir a integridade do pedido.");
  }
}
