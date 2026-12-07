import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import ts from "typescript";

// Synthetic fixtures contain signature-shaped text, not valid signatures.
const source = await readFile(new URL("../lib/fiscal-xml.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace('from "fast-xml-parser"', `from ${JSON.stringify(import.meta.resolve("fast-xml-parser"))}`);
const { parseFiscalXml, FiscalXmlError, normalizeFiscalCnpj } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
function dv(value) {
  let total = 0, weight = 2;
  for (let i = value.length - 1; i >= 0; i--) {
    total += (value.charCodeAt(i) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const result = 11 - total % 11;
  return result >= 10 ? 0 : result;
}
function cnpj(seed) { const first = seed + dv(seed); return first + dv(first); }
const issuer = cnpj("112223330001");
const recipient = cnpj("445556660001");
function makeXml({ issuerId = issuer, recipientId = recipient, installments = '<dup><nDup>001</nDup><dVenc>2026-12-27</dVenc><vDup>100.00</vDup></dup>', total = "100.00", status = "100", model = "55", operation = "1", environment = "1" } = {}) {
  const head = `352611${issuerId}${model}001000000123112345678`;
  const key = head + dv(head);
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00"><ide><cUF>35</cUF><cNF>12345678</cNF><mod>${model}</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-11-27T09:00:00-03:00</dhEmi><tpNF>${operation}</tpNF><tpEmis>1</tpEmis><cDV>${key.at(-1)}</cDV><tpAmb>${environment}</tpAmb><finNFe>1</finNFe></ide><emit><CNPJ>${issuerId}</CNPJ><xNome>EMITENTE FICTÍCIO &amp; TESTE</xNome></emit><dest><CNPJ>${recipientId}</CNPJ><xNome>DESTINATÁRIO FICTÍCIO</xNome></dest><total><ICMSTot><vNF>${total}</vNF></ICMSTot></total><cobr>${installments}</cobr></infNFe><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI="#NFe${key}"><DigestValue>dGVzdA==</DigestValue></Reference></SignedInfo><SignatureValue>dGVzdA==</SignatureValue></Signature></NFe><protNFe versao="4.00"><infProt><tpAmb>${environment}</tpAmb><chNFe>${key}</chNFe><dhRecbto>2026-11-27T09:01:00-03:00</dhRecbto><nProt>135260000000001</nProt><digVal>dGVzdA==</digVal><cStat>${status}</cStat></infProt></protNFe></nfeProc>`;
}
const outgoing = { companyCnpj: issuer, direction: "receivable" };
const incoming = { companyCnpj: recipient, direction: "payable" };
let cases = 0;
async function test(name, fn) {
  try { await fn(); cases++; console.log(`OK ${name}`); }
  catch (error) { console.error(`FAIL ${name}: ${error.code || error.name}: ${error.message}`); process.exit(1); }
}
async function rejects(xml, code, options = outgoing) {
  await assert.rejects(parseFiscalXml(xml, options), error => error instanceof FiscalXmlError && error.code === code);
}
await test("saída e entrada pela perspectiva da empresa", async () => {
  const xml = makeXml();
  const a = await parseFiscalXml(xml, outgoing), b = await parseFiscalXml(xml, incoming);
  assert.equal(a.direction, "receivable"); assert.equal(b.direction, "payable");
  assert.equal(a.totalCents, 10000); assert.equal(a.installments[0].amountCents, 10000);
  assert.equal(a.issuer.name, "EMITENTE FICTÍCIO & TESTE");
  assert.equal(a.originalXml, xml); assert.equal(a.xmlSha256, createHash("sha256").update(xml).digest("hex"));
  assert.deepEqual(a.verification, { signatureVerified: false, sefazConsulted: false, currentStatusVerified: false });
  assert.equal(a.requiresReview, false);
});
await test("CNPJ e chave alfanuméricos são preservados", async () => {
  const alpha = cnpj("12ABC34501DE");
  assert.equal(normalizeFiscalCnpj("12.ABC.345/01DE-35"), alpha);
  const draft = await parseFiscalXml(makeXml({ issuerId: alpha }), { ...outgoing, companyCnpj: alpha });
  assert.equal(draft.issuer.cnpj, "12ABC34501DE35"); assert.equal(draft.nfKey.slice(6, 20), alpha);
});
await test("alias procNFe explícito", async () => {
  const parsed = await parseFiscalXml(makeXml().replaceAll("nfeProc", "procNFe"), outgoing);
  assert.equal(parsed.totalCents, 10000);
});
await test("protocolo de 17 caracteres preservado como string", async () => {
  const parsed = await parseFiscalXml(makeXml().replace("135260000000001", "13526000000000001"), outgoing);
  assert.equal(parsed.authorization.protocol, "13526000000000001");
});
await test("ausência de duplicatas fica pendente sem prazo inventado", async () => {
  const parsed = await parseFiscalXml(makeXml({ installments: "" }), outgoing);
  assert.deepEqual(parsed.installments, []); assert.equal(parsed.requiresReview, true);
});
await test("vencimento ausente preserva null", async () => {
  const parsed = await parseFiscalXml(makeXml({ installments: '<dup><nDup>001</nDup><vDup>100.00</vDup></dup>' }), outgoing);
  assert.equal(parsed.installments[0].dueOn, null); assert.equal(parsed.requiresReview, true);
});
await test("parcela parcial preserva valor e exige revisão", async () => {
  const parsed = await parseFiscalXml(makeXml({ installments: '<dup><nDup>001</nDup><dVenc>2026-12-27</dVenc><vDup>60.00</vDup></dup>' }), outgoing);
  assert.equal(parsed.installments[0].amountCents, 6000); assert.equal(parsed.requiresReview, true);
});
await test("empresa e direção incompatíveis são rejeitadas", () => rejects(makeXml(), "COMPANY_DIRECTION_MISMATCH", { companyCnpj: recipient, direction: "receivable" }));
await test("CNPJ inválido é rejeitado", () => rejects(makeXml(), "INVALID_CNPJ", { ...outgoing, companyCnpj: "11222333000180" }));
await test("DOCTYPE e entidades externas são rejeitados", () => rejects(makeXml().replace('<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>'), "UNSAFE_XML"));
await test("entidade desconhecida é rejeitada", () => rejects(makeXml().replace("&amp;", "&secret;"), "INVALID_ENTITY"));
await test("XML malformado é rejeitado", () => rejects(makeXml().replace("</dest>", "</emit>"), "MALFORMED_XML"));
await test("resumo não é NF-e completa", () => rejects('<resNFe xmlns="http://www.portalfiscal.inf.br/nfe"><chNFe>1</chNFe></resNFe>', "COMPLETE_INVOICE_REQUIRED"));
await test("evento não gera título", () => rejects('<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"/>', "COMPLETE_INVOICE_REQUIRED"));
await test("protocolo de cancelamento é rejeitado", () => rejects(makeXml({ status: "101" }), "NOT_AUTHORIZED"));
await test("modelo 65 é rejeitado", () => rejects(makeXml({ model: "65" }), "UNSUPPORTED_MODEL"));
await test("homologação não alimenta financeiro real", () => rejects(makeXml({ environment: "2" }), "HOMOLOGATION_INVOICE"));
await test("chave do protocolo divergente é rejeitada", () => rejects(makeXml().replace(/<chNFe>[^<]+<\/chNFe>/, '<chNFe>00000000000000000000000000000000000000000000</chNFe>'), "PROTOCOL_KEY_MISMATCH"));
await test("digest do protocolo divergente é rejeitado", () => rejects(makeXml().replace('<digVal>dGVzdA==</digVal>', '<digVal>YWJj</digVal>'), "PROTOCOL_DIGEST_MISMATCH"));
await test("valor exponencial, negativo e precisão excessiva são rejeitados", async () => {
  for (const total of ["1e2", "-100.00", "100.001", "0.00"]) await rejects(makeXml({ total }), "INVALID_MONEY");
});
await test("duplicata repetida é rejeitada", () => rejects(makeXml({ installments: '<dup><nDup>001</nDup><vDup>50.00</vDup></dup><dup><nDup>001</nDup><vDup>50.00</vDup></dup>' }), "DUPLICATE_INSTALLMENT"));
await test("data impossível é rejeitada", () => rejects(makeXml().replace("2026-12-27", "2026-02-30"), "INVALID_DATE"));
await test("campo fiscal duplicado é rejeitado", () => rejects(makeXml().replace("<vNF>100.00</vNF>", "<vNF>100.00</vNF><vNF>200.00</vNF>"), "DUPLICATE_ELEMENT"));
await test("namespace estrangeiro é rejeitado", () => rejects(makeXml().replace('xmlns="http://www.portalfiscal.inf.br/nfe"', 'xmlns="https://example.invalid/fake"'), "INVALID_NAMESPACE"));
await test("limite de XML é aplicado", () => rejects(" ".repeat(2 * 1024 * 1024) + makeXml(), "XML_LIMIT"));
console.log(JSON.stringify({ status: "passed", cases, signatureVerified: false, sefazConsulted: false }));
