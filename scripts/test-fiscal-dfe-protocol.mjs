import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import ts from "typescript";

// Synthetic responses shaped after NT 2014.002 (retDistDFeInt); fictitious CNPJs and keys, no real data.
const source = await readFile(new URL("../lib/fiscal-dfe-protocol.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace('from "fast-xml-parser"', `from ${JSON.stringify(import.meta.resolve("fast-xml-parser"))}`);
const m = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const gunzip = async b64 => gunzipSync(Buffer.from(b64, "base64")).toString("utf8");
const zip = xml => gzipSync(Buffer.from(xml)).toString("base64");
const key = "35261277888999000181550010000009011123456789";
const resNFe = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${key}</chNFe><CNPJ>77888999000181</CNPJ><xNome>TECELAGEM FICTICIA</xNome><IE>111111111111</IE><dhEmi>2026-12-03T09:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>4800.00</vNF><digVal>dGVzdA==</digVal><dhRecbto>2026-12-03T09:01:00-03:00</dhRecbto><nProt>135260000000009</nProt><cSitNFe>1</cSitNFe></resNFe>`;
const envelope = (ret) => `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">${ret}</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;
let n = 0; const test = async (name, fn) => { await fn(); n++; console.log("OK " + name); };

await test("monta distNSU 1.01 em homologação com NSU de 15 dígitos", () => {
  const xml = m.buildDistNsuRequest({ environment: "homologation", authorUf: "35", cnpj: "11222333000181", lastNsu: "12" });
  assert.match(xml, /<distDFeInt xmlns="http:\/\/www.portalfiscal.inf.br\/nfe" versao="1.01"><tpAmb>2<\/tpAmb><cUFAutor>35<\/cUFAutor><CNPJ>11222333000181<\/CNPJ><distNSU><ultNSU>000000000000012<\/ultNSU><\/distNSU><\/distDFeInt>/);
  assert.match(m.buildDistNsuRequest({ environment: "production", authorUf: "35", cnpj: "12ABC34501DE35", lastNsu: "0" }), /<tpAmb>1<\/tpAmb>/);
  assert.throws(() => m.buildDistNsuRequest({ environment: "homologation", authorUf: "35", cnpj: "123", lastNsu: "0" }), e => e.code === "DFE_CNPJ");
  assert.throws(() => m.buildDistNsuRequest({ environment: "homologation", authorUf: "35", cnpj: "11222333000181", lastNsu: "1".repeat(16) }), e => e.code === "DFE_NSU");
});
await test("lote 138: descompacta docZip e resume resNFe em centavos", async () => {
  const r = await m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><verAplic>1.0</verAplic><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><dhResp>2026-12-08T15:00:00-03:00</dhResp><ultNSU>000000000000101</ultNSU><maxNSU>000000000000101</maxNSU><loteDistDFeInt><docZip NSU="000000000000101" schema="resNFe_v1.01.xsd">${zip(resNFe)}</docZip></loteDistDFeInt>`), gunzip);
  assert.equal(r.state, "stored"); assert.equal(r.environment, "homologation"); assert.equal(r.documents.length, 1);
  const s = m.summarizeNote(r.documents[0]);
  assert.deepEqual({ ...s }, { key, issuerCnpj: "77888999000181", issuerName: "TECELAGEM FICTICIA", issuedAt: "2026-12-03T09:00:00-03:00", operationType: "1", totalCents: 480000, protocol: "135260000000009", situation: "1", complete: false });
  assert.equal(m.nextAllowedAt(r, 1000), 1000 + 3600000); // ultNSU = maxNSU → espera de 1 hora
});
await test("137 vazio e 656 consumo indevido impõem espera de 1 hora", async () => {
  const empty = await m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><cStat>137</cStat><xMotivo>Nenhum documento localizado</xMotivo><ultNSU>000000000000101</ultNSU><maxNSU>000000000000101</maxNSU>`), gunzip);
  assert.equal(empty.state, "empty"); assert.equal(m.nextAllowedAt(empty, 0), 3600000);
  const blocked = await m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><cStat>656</cStat><xMotivo>Rejeicao: Consumo Indevido</xMotivo><ultNSU>000000000000101</ultNSU>`), gunzip);
  assert.equal(blocked.state, "rate_limited"); assert.equal(m.nextAllowedAt(blocked, 0), 3600000);
  const more = { state: "stored", lastNsu: "000000000000050", maxNsu: "000000000000120" };
  assert.equal(m.nextAllowedAt(more, 5), 5);
});
await test("respostas incoerentes ou fora do formato são recusadas", async () => {
  await assert.rejects(m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>x</xMotivo><ultNSU>1</ultNSU><maxNSU>1</maxNSU>`), gunzip), e => e.code === "DFE_STRUCTURE");
  await assert.rejects(m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>x</xMotivo><ultNSU>2</ultNSU><maxNSU>2</maxNSU><loteDistDFeInt><docZip NSU="000000000000002" schema="outro_v1.00.xsd">${zip("<a/>")}</docZip></loteDistDFeInt>`), gunzip), e => e.code === "DFE_SCHEMA");
  await assert.rejects(m.parseDistResponse(envelope(`<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>x</xMotivo><ultNSU>3</ultNSU><maxNSU>3</maxNSU><loteDistDFeInt><docZip NSU="000000000000003" schema="resNFe_v1.01.xsd">${zip(resNFe)}</docZip><docZip NSU="000000000000002" schema="resNFe_v1.01.xsd">${zip(resNFe)}</docZip></loteDistDFeInt>`), gunzip), e => e.code === "DFE_STRUCTURE");
  await assert.rejects(m.parseDistResponse("<x", gunzip), e => e.code === "DFE_MALFORMED");
  const doc = { nsu: "000000000000001", schema: "procNFe", schemaVersion: "4.00", xml: resNFe };
  assert.throws(() => m.summarizeNote(doc), e => e.code === "DFE_SCHEMA");
});
console.log(`${n} cenários do protocolo DF-e OK`);
