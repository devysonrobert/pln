import assert from "node:assert/strict";
import { test, after } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash, createVerify, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import forge from "node-forge";

// Synthetic only: self-signed RSA key, in-memory store, stub SEFAZ. No network, no real A1.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = path.resolve(root, "../..");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "pln-manifest-test-"));
const bundle = path.join(temporary, "manifest.cjs");
await build({ stdin: { contents: [
  `export * from ${JSON.stringify(path.join(root, "src/manifest.ts"))};`,
  `export * from ${JSON.stringify(path.join(root, "src/dfe-store.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-cofre-relay.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-manifest-protocol.ts"))};`,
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
      create: (ref, v) => { changes.push([ref.path, structuredClone(v)]); }, set: (ref, v) => changes.push([ref.path, structuredClone(v)]),
      update: (ref, v) => changes.push([ref.path, { ...this.rows.get(ref.path), ...structuredClone(v) }]) };
      const r = await work(t); for (const [k, v] of changes) this.rows.set(k, v); return r; };
    const r = this.chain.then(run); this.chain = r.then(() => undefined, () => undefined); return r;
  }
}

const keys = forge.pki.rsa.generateKeyPair(2048), cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey; cert.serialNumber = "01"; cert.validity.notBefore = new Date("2020-01-01"); cert.validity.notAfter = new Date("2099-01-01");
cert.setSubject([{ name: "commonName", value: "EMPRESA QA:11222333000181" }]); cert.setIssuer([{ name: "commonName", value: "AC QA" }]); cert.sign(keys.privateKey, forge.md.sha256.create());
const privateKeyPem = forge.pki.privateKeyToPem(keys.privateKey), certificatePem = forge.pki.certificateToPem(cert);
const otherPem = forge.pki.certificateToPem((() => { const k = forge.pki.rsa.generateKeyPair(1024), c = forge.pki.createCertificate(); c.publicKey = k.publicKey; c.serialNumber = "02"; c.validity.notBefore = new Date("2020-01-01"); c.validity.notAfter = new Date("2099-01-01"); c.setSubject([{ name: "commonName", value: "AC QA" }]); c.setIssuer([{ name: "commonName", value: "AC QA" }]); c.sign(k.privateKey); return c; })());
const cnpj = "11222333000181", key1 = "35261277888999000181550010000009011123456789", key2 = "35261277888999000181550010000009021123456780";
const ctx = () => ({ siteId: code.SEFAZ_SITE_ID, ownerScope: "synthetic-owner", companyId: "synthetic-company", companyCnpj: cnpj, companyRevision: 1,
  certificateId: "synthetic-cert", certificateFingerprint: "a".repeat(64), environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: code.SEFAZ_CONNECTION_VERSION });
const ret = (tpAmb, events) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4"><retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote><tpAmb>${tpAmb}</tpAmb><verAplic>AN_1.0</verAplic><cOrgao>91</cOrgao><cStat>128</cStat><xMotivo>Lote de evento processado</xMotivo>${events.map(([k, s, m]) => `<retEvento versao="1.00"><infEvento><tpAmb>${tpAmb}</tpAmb><verAplic>AN_1.0</verAplic><cOrgao>91</cOrgao><cStat>${s}</cStat><xMotivo>${m}</xMotivo><chNFe>${k}</chNFe><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-08T16:00:00-03:00</dhRegEvento><nProt>891260000000001</nProt></infEvento></retEvento>`).join("")}</retEnvEvento></nfeResultMsg></soap:Body></soap:Envelope>`;

function fixture(responses) {
  let time = Date.UTC(2026, 11, 8, 19, 0, 0); const sent = [], targets = [], reports = [], master = randomBytes(32).toString("base64");
  const deps = { store: new code.FirestoreDfeStore(new Db()), now: () => time, report: c => reports.push(c),
    extract: async () => ({ validation: { certificateCnpj: cnpj, fingerprintSha256: "a".repeat(64), validFrom: "2020-01-01T00:00:00Z", validTo: "2099-01-01T00:00:00Z" }, privateKeyPem, certificateChainPem: otherPem + certificatePem }),
    transport: async (_m, body, env) => { sent.push(body); targets.push(env); const r = responses.shift(); if (r instanceof Error) throw r; return r; } };
  const request = async ({ environment = "production", list = [key1, key2], sealedFor = environment, extra = {} } = {}) => {
    const envelope = await code.sealManifestRequest(ctx(), sealedFor, randomUUID(), { pfxBase64: Buffer.alloc(32, 1).toString("base64"), password: "synthetic" }, master, time);
    const body = JSON.stringify({ operation: code.MANIFEST_OPERATION, environment, batchId: "1", keys: list, envelope, ...extra }), stamp = String(time);
    return { body, stamp, proof: await code.signCofreRelay(master, body, stamp) };
  };
  const call = async r => { const out = await code.processManifestRequest(r.body, r.stamp, r.proof, master, deps); assert.ok(await code.verifyCofreRelay(master, out.body, out.time, out.proof, time)); return JSON.parse(out.body); };
  return { sent, targets, reports, request, call, deps, master };
}

test("lote de ciência: XML assinado com o certificado folha, digest e assinatura conferem", async () => {
  const f = fixture([ret("1", [[key1, "135", "Evento registrado e vinculado a NF-e"], [key2, "573", "Rejeicao: Duplicidade de evento"]])]);
  const out = await f.call(await f.request());
  assert.equal(out.outcome, "completed"); assert.equal(out.status, "128"); assert.deepEqual(f.targets, ["production"]);
  assert.deepEqual(out.events.map(e => [e.key, e.status, e.state]), [[key1, "135", "registered"], [key2, "573", "registered"]]);
  const soap = f.sent[0];
  assert.match(soap, /<nfeDadosMsg xmlns="http:\/\/www.portalfiscal.inf.br\/nfe\/wsdl\/NFeRecepcaoEvento4"><envEvento xmlns="http:\/\/www.portalfiscal.inf.br\/nfe" versao="1.00"><idLote>1<\/idLote><evento versao="1.00">/);
  const events = [...soap.matchAll(/<evento versao="1.00">([\s\S]*?)<\/evento>/g)].map(m => m[1]);
  assert.equal(events.length, 2);
  for (const [index, event] of events.entries()) {
    const info = /<infEvento Id="(ID210210\d{44}01)">([\s\S]*?)<\/infEvento>/.exec(event);
    assert.ok(info); assert.equal(info[1], "ID210210" + [key1, key2][index] + "01"); assert.equal(info[1].length, 54);
    assert.match(info[2], new RegExp(`^<cOrgao>91</cOrgao><tpAmb>1</tpAmb><CNPJ>${cnpj}</CNPJ><chNFe>\\d{44}</chNFe><dhEvento>2026-12-08T16:00:00-03:00</dhEvento><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Ciencia da Operacao</descEvento></detEvento>$`));
    const canonical = `<infEvento xmlns="http://www.portalfiscal.inf.br/nfe" Id="${info[1]}">${info[2]}</infEvento>`;
    const digest = /<DigestValue>([^<]+)<\/DigestValue>/.exec(event)[1];
    assert.equal(digest, createHash("sha1").update(canonical).digest("base64"));
    const signedInfo = /<SignedInfo>([\s\S]*?)<\/SignedInfo>/.exec(event)[1], value = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(event)[1];
    assert.ok(createVerify("RSA-SHA1").update(`<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">${signedInfo}</SignedInfo>`).verify(certificatePem, value, "base64"));
    assert.equal(/<X509Certificate>([^<]+)<\/X509Certificate>/.exec(event)[1], certificatePem.replace(/-----[^-]+-----|\s/g, ""), "certificado folha, não o da AC");
  }
});
test("chave por ambiente: envelope de homologação não abre como produção", async () => {
  const f = fixture([]), r = await f.request({ sealedFor: "homologation" });
  await assert.rejects(code.processManifestRequest(r.body, r.stamp, r.proof, f.master, f.deps), e => e.status === 401); assert.equal(f.sent.length, 0);
});
test("corpo inválido (chave repetida, mais de 20, campo extra) é recusado antes do A1", async () => {
  const f = fixture([]);
  for (const r of [await f.request({ list: [key1, key1] }), await f.request({ list: Array.from({ length: 21 }, (_, i) => "3526127788899900018155001" + String(i).padStart(19, "0")) }), await f.request({ extra: { x: 1 } })])
    await assert.rejects(code.processManifestRequest(r.body, r.stamp, r.proof, f.master, f.deps), e => e.status === 400);
  assert.equal(f.sent.length, 0);
});
test("rejeição por evento fica rejected; retorno de outro ambiente vira erro com código no log", async () => {
  const f = fixture([ret("1", [[key1, "596", "Rejeicao: Evento apresentado apos o prazo"]]), ret("2", [[key1, "135", "ok"]])]);
  const first = await f.call(await f.request({ list: [key1] }));
  assert.deepEqual(first.events.map(e => e.state), ["rejected"]);
  const second = await f.call(await f.request({ list: [key1] }));
  assert.equal(second.outcome, "transport_error"); assert.deepEqual(f.reports, ["manifest_response:ENVIRONMENT_MISMATCH"]);
});
