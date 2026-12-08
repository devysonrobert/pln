import assert from "node:assert/strict";
import { test, after } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Synthetic only: in-memory store, stub certificate and stub SEFAZ transport. No network, no real A1.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = path.resolve(root, "../..");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "pln-dfe-test-"));
const bundle = path.join(temporary, "dfe.cjs");
await build({ stdin: { contents: [
  `export * from ${JSON.stringify(path.join(root, "src/dfe.ts"))};`,
  `export * from ${JSON.stringify(path.join(root, "src/dfe-store.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-cofre-relay.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-sefaz-types.ts"))};`,
].join("\n"), resolveDir: root, loader: "ts" }, bundle: true, platform: "node", target: "node22", format: "cjs", outfile: bundle, logLevel: "silent" });
const code = createRequire(import.meta.url)(bundle);
after(async () => { await fs.rm(temporary, { recursive: true, force: true }); });

class Db {
  rows = new Map(); chain = Promise.resolve();
  doc(name) { return { path: name }; }
  runTransaction(work) {
    const run = async () => { const changes = []; const t = {
      get: async ref => ({ exists: this.rows.has(ref.path), data: () => structuredClone(this.rows.get(ref.path)) }),
      create: (ref, v) => { assert(!this.rows.has(ref.path)); changes.push([ref.path, structuredClone(v)]); },
      set: (ref, v) => changes.push([ref.path, structuredClone(v)]),
      update: (ref, v) => changes.push([ref.path, { ...this.rows.get(ref.path), ...structuredClone(v) }]) };
      const r = await work(t); for (const [k, v] of changes) this.rows.set(k, v); return r; };
    const r = this.chain.then(run); this.chain = r.then(() => undefined, () => undefined); return r;
  }
}
const cnpj = "11222333000181";
const ctx = () => ({ siteId: code.SEFAZ_SITE_ID, ownerScope: "synthetic-owner", companyId: "synthetic-company", companyCnpj: cnpj, companyRevision: 1,
  certificateId: "synthetic-cert", certificateFingerprint: "a".repeat(64), environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: code.SEFAZ_CONNECTION_VERSION });
const resNFe = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>35261277888999000181550010000009011123456789</chNFe><CNPJ>77888999000181</CNPJ><xNome>TECELAGEM FICTICIA</xNome><dhEmi>2026-12-03T09:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>4800.00</vNF><nProt>135260000000009</nProt><cSitNFe>1</cSitNFe></resNFe>`;
const soap = ret => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">${ret}</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;
const stored = soap(`<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000101</ultNSU><maxNSU>000000000000300</maxNSU><loteDistDFeInt><docZip NSU="000000000000101" schema="resNFe_v1.01.xsd">${gzipSync(resNFe).toString("base64")}</docZip></loteDistDFeInt>`);
const empty = soap(`<tpAmb>2</tpAmb><cStat>137</cStat><xMotivo>Nenhum documento localizado</xMotivo><ultNSU>000000000000300</ultNSU><maxNSU>000000000000300</maxNSU>`);

function fixture(responses = [stored]) {
  let time = Date.now(); const sent = [], targets = [], master = randomBytes(32).toString("base64"), db = new Db();
  const deps = { store: new code.FirestoreDfeStore(db), now: () => time,
    extract: async () => ({ validation: { certificateCnpj: cnpj, fingerprintSha256: "a".repeat(64), validFrom: "2020-01-01T00:00:00Z", validTo: "2099-01-01T00:00:00Z" }, privateKeyPem: "SYNTHETIC", certificateChainPem: "SYNTHETIC" }),
    reports: [], report: code => deps.reports.push(code),
    transport: async (_material, body, environment) => { sent.push(body); targets.push(environment); const r = responses.shift(); if (r instanceof Error) throw r; return r; } };
  const request = async ({ id = randomUUID(), lastNsu = "000000000000100", context = ctx(), key = master, environment, sealedFor } = {}) => {
    const envelope = await code.sealDfeRequest(context, sealedFor ?? environment ?? "homologation", id, { pfxBase64: Buffer.alloc(32, 1).toString("base64"), password: "synthetic" }, key, time);
    const body = JSON.stringify(environment ? { operation: code.DFE_OPERATION, environment, lastNsu, envelope } : { operation: code.DFE_OPERATION, lastNsu, envelope }), stamp = String(time);
    return { body, stamp, proof: await code.signCofreRelay(key, body, stamp), id };
  };
  const call = async r => { const out = await code.processDfeRequest(r.body, r.stamp, r.proof, master, deps); assert.ok(await code.verifyCofreRelay(master, out.body, out.time, out.proof, time)); return JSON.parse(out.body); };
  return { db, sent, targets, request, call, master, deps, advance: ms => { time += ms; }, now: () => time };
}

test("lote 138: uma chamada mTLS, documento descompactado, resposta assinada", async () => {
  const f = fixture(), out = await f.call(await f.request());
  assert.equal(out.outcome, "completed"); assert.equal(out.status, "138"); assert.equal(out.documents.length, 1);
  assert.match(out.documents[0].xml, /<chNFe>35261277888999000181550010000009011123456789<\/chNFe>/);
  assert.equal(out.nextAllowedAt, f.now()); // ultNSU < maxNSU: pode continuar
  assert.equal(f.sent.length, 1); assert.match(f.sent[0], /<tpAmb>2<\/tpAmb><cUFAutor>35<\/cUFAutor><CNPJ>11222333000181<\/CNPJ><distNSU><ultNSU>000000000000100<\/ultNSU>/);
  assert.ok(![...f.db.rows.values()].some(v => JSON.stringify(v).includes("resNFe") || JSON.stringify(v).includes("synthetic")), "store keeps no XML or secret");
});
test("137 trava o CNPJ por 1 hora; nova consulta antes disso não chega à SEFAZ", async () => {
  const f = fixture([empty, stored]);
  const first = await f.call(await f.request({ lastNsu: "000000000000300" }));
  assert.equal(first.state, "empty"); assert.equal(first.nextAllowedAt, f.now() + 3600000);
  f.advance(59 * 60 * 1000);
  const early = await f.call(await f.request({ lastNsu: "000000000000300" }));
  assert.equal(early.outcome, "cooldown"); assert.equal(f.sent.length, 1);
  f.advance(2 * 60 * 1000);
  assert.equal((await f.call(await f.request({ lastNsu: "000000000000300" }))).outcome, "completed"); assert.equal(f.sent.length, 2);
});
test("mesmo requestId não é retransmitido; resposta incerta trava por 1 hora", async () => {
  const f = fixture([new Error("synthetic timeout")]);
  const r = await f.request();
  const failed = await f.call(r);
  assert.equal(failed.outcome, "transport_error"); assert.equal(failed.nextAllowedAt, f.now() + 3600000);
  f.advance(10);
  const again = await f.request({ id: r.id });
  assert.equal((await f.call(again)).outcome, "duplicate"); assert.equal(f.sent.length, 1);
});
test("prova HMAC errada, corpo extra, outra chave ou produção são recusados antes de qualquer reserva", async () => {
  const f = fixture(), r = await f.request();
  await assert.rejects(code.processDfeRequest(r.body, r.stamp, (await f.request()).proof, f.master, f.deps), e => e.status === 401);
  const extra = JSON.stringify({ ...JSON.parse(r.body), url: "https://evil.invalid" }), stamp = String(f.now());
  await assert.rejects(code.processDfeRequest(extra, stamp, await code.signCofreRelay(f.master, extra, stamp), f.master, f.deps), e => e.status === 400);
  const other = await f.request({ key: randomBytes(32).toString("base64") });
  await assert.rejects(code.processDfeRequest(other.body, other.stamp, await code.signCofreRelay(f.master, other.body, other.stamp), f.master, f.deps), e => e.status === 401);
  // The shared protocol refuses to even seal a production context in this version.
  await assert.rejects(f.request({ context: { ...ctx(), environment: "production" } }));
  assert.equal(f.sent.length, 0); assert.equal(f.db.rows.size, 0);
});

const prodStored = stored.replace("<tpAmb>2</tpAmb>", "<tpAmb>1</tpAmb>");
test("produção: tpAmb 1, endpoint de produção e janela separada da homologação", async () => {
  const f = fixture([prodStored]), out = await f.call(await f.request({ environment: "production" }));
  assert.equal(out.environment, "production"); assert.equal(out.outcome, "completed"); assert.equal(out.documents.length, 1);
  assert.deepEqual(f.targets, ["production"]); assert.match(f.sent[0], /<tpAmb>1<\/tpAmb>/);
});
test("envelope selado para homologação não abre como produção (chave por ambiente)", async () => {
  const f = fixture([prodStored]), r = await f.request({ environment: "production", sealedFor: "homologation" });
  await assert.rejects(code.processDfeRequest(r.body, r.stamp, r.proof, f.master, f.deps), e => e.status === 401);
  assert.equal(f.sent.length, 0);
});
test("produção recebendo resposta de homologação vira erro sem documentos, com código no log", async () => {
  const f = fixture([stored]), out = await f.call(await f.request({ environment: "production" }));
  assert.equal(out.outcome, "transport_error"); assert.equal(out.documents.length, 0);
  assert.deepEqual(f.deps.reports, ["response:ENVIRONMENT_MISMATCH"]);
});
test("falha de TLS registra só o código do Node, sem mensagem", async () => {
  const error = Object.assign(new Error("unable to verify the first certificate"), { code: "BRIDGE_TLS_ERROR", detail: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
  const f = fixture([error]), out = await f.call(await f.request());
  assert.equal(out.outcome, "transport_error");
  assert.deepEqual(f.deps.reports, ["transport:BRIDGE_TLS_ERROR:UNABLE_TO_VERIFY_LEAF_SIGNATURE"]);
});
test("ambiente desconhecido no corpo é recusado", async () => {
  const f = fixture(), r = await f.request({ environment: "producao" });
  await assert.rejects(code.processDfeRequest(r.body, r.stamp, r.proof, f.master, f.deps), e => e.status === 400);
});
