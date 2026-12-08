import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build } from "esbuild";

// Cofre DF-e de ponta a ponta com dados fictícios: rota do ERP -> D1 (sqlite em memória) -> ponte real (código do serviço)
// -> SEFAZ simulada. Sem rede, sem A1 real, sem Firestore real.
const root = fileURLToPath(new URL("../", import.meta.url)), native = createRequire(import.meta.url);
const origin = "https://erp.example.invalid", bridgeUrl = "https://bridge.example.invalid/status", owner = "qa-owner", companyId = "qa-company", cnpj = "11222333000181";
const CONSENT = "cofre-dfe-homologacao-v1", PRODUCTION_CONSENT = "cofre-dfe-producao-v1";

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "pln-dfe-erp-"));
const bundle = path.join(temporary, "bridge.cjs");
await build({ stdin: { contents: [
  `export * from ${JSON.stringify(path.join(root, "services/sefaz-bridge/src/dfe.ts"))};`,
  `export * from ${JSON.stringify(path.join(root, "services/sefaz-bridge/src/dfe-store.ts"))};`,
].join("\n"), resolveDir: root, loader: "ts" }, bundle: true, platform: "node", target: "node22", format: "cjs", outfile: bundle, logLevel: "silent" });
const bridge = native(bundle);
fs.rmSync(temporary, { recursive: true, force: true });

class Firestore {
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

const noteKey = "35261277888999000181550010000009011123456789";
const resNFe = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${noteKey}</chNFe><CNPJ>77888999000181</CNPJ><xNome>TECELAGEM FICTICIA</xNome><IE>111111111111</IE><dhEmi>2026-12-03T09:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>4800.00</vNF><digVal>dGVzdA==</digVal><dhRecbto>2026-12-03T09:01:00-03:00</dhRecbto><nProt>135260000000009</nProt><cSitNFe>1</cSitNFe></resNFe>`;
const soap = ret => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">${ret}</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;
const batch = soap(`<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000001</ultNSU><maxNSU>000000000000001</maxNSU><loteDistDFeInt><docZip NSU="000000000000001" schema="resNFe_v1.01.xsd">${gzipSync(resNFe).toString("base64")}</docZip></loteDistDFeInt>`);
const empty = soap(`<tpAmb>2</tpAmb><cStat>137</cStat><xMotivo>Nenhum documento localizado</xMotivo><ultNSU>000000000000001</ultNSU><maxNSU>000000000000001</maxNSU>`);

function fixture({ sefaz = [batch], bridgeFetch } = {}) {
  const sql = new DatabaseSync(":memory:");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() { const s = sql.prepare(this.query); if (/^\s*(INSERT|UPDATE|DELETE)/i.test(this.query)) { const r = s.run(...this.values); return { results: [], success: true, meta: { changes: Number(r.changes) } }; } return { results: s.all(...this.values).map(r => ({ ...r })), success: true, meta: {} }; }
    async all() { return this.execute(); } async first() { return this.execute().results[0] ?? null; } async run() { return this.execute(); }
  }
  const DB = { prepare: q => new Statement(q), async batch(list) { sql.exec("BEGIN"); try { const r = list.map(s => s.execute()); sql.exec("COMMIT"); return r; } catch (e) { sql.exec("ROLLBACK"); throw e; } } };
  const objects = new Map(), cipher = Buffer.from("mock object; no PKCS12"), master = randomBytes(32).toString("base64");
  objects.set("qa/object", cipher);
  const BUCKET = {
    async get(name) { const v = objects.get(name); return v ? { size: v.length, arrayBuffer: async () => Uint8Array.from(v).buffer } : null; },
    async put(name, data) { objects.set(name, Buffer.from(data)); return { etag: "local" }; },
  };
  const opts = { opened: 0, sefazCalls: 0, bridgeCalls: 0 };
  const company = { id: companyId, cnpj, active: true, state: "SP", revision: 1 };
  const certificate = { id: "qa-a1", companyCnpj: cnpj, status: "active", validityStatus: "within_dates", fingerprintSha256: "a".repeat(64) };
  let time = Date.now();
  const deps = { store: new bridge.FirestoreDfeStore(new Firestore()), now: () => time,
    extract: async () => ({ validation: { certificateCnpj: cnpj, fingerprintSha256: "a".repeat(64), validFrom: "2020-01-01T00:00:00Z", validTo: "2099-01-01T00:00:00Z" }, privateKeyPem: "SYNTHETIC", certificateChainPem: "SYNTHETIC" }),
    transport: async () => { opts.sefazCalls++; const r = sefaz.shift(); if (r instanceof Error) throw r; return r; } };
  async function fakeFetch(url, init) {
    opts.bridgeCalls++;
    if (bridgeFetch) return bridgeFetch(url, init);
    assert.equal(url, bridgeUrl + "/cofre-dfe"); assert.equal(init.redirect, "manual");
    const out = await bridge.processDfeRequest(init.body, init.headers["X-PLN-Time"], init.headers["X-PLN-Proof"], master, deps);
    return new Response(out.body, { status: 200, headers: { "content-type": "application/json", "x-pln-time": out.time, "x-pln-proof": out.proof } });
  }
  const replacements = {
    "cloudflare:workers": { env: { DB, BUCKET, PLN_FISCAL_VAULT_KEY_V1: "local-only" } },
    "./fiscal-activation-types": { FISCAL_ACTIVATION_EXPECTED_URL: bridgeUrl },
    "./fiscal-activation-store": { resolveFiscalActivationConnector: async () => ({ ready: true, url: bridgeUrl, key: master }) },
    "./fiscal-sefaz-store": {
      getFiscalSefazWorkspace: async (who, selected) => { if (who !== owner || selected !== companyId) throw new auth.CatalogError("Empresa indisponível.", 404); return { company, certificate }; },
      exactActiveCertificate: async () => ({ objectKey: "qa/object", cipherSha256: createHash("sha256").update(cipher).digest("hex") }),
      readBounded: async stream => new Uint8Array(await new Response(stream).arrayBuffer()) },
    "./fiscal-certificate-crypto": { FISCAL_PKCS12_CRYPTO_LIMITS: { envelopeBytes: 8192 }, decryptFiscalCertificate: async () => { opts.opened++; return { pfxBytes: new Uint8Array(32).fill(1), password: "synthetic" }; } },
  };
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const mod = { exports: {} }; modules.set(filename, mod);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const req = specifier => {
      if (Object.hasOwn(replacements, specifier)) return replacements[specifier];
      if (specifier.startsWith("@/")) return load(path.join(root, specifier.slice(2) + ".ts"));
      if (specifier.startsWith(".")) return load(path.resolve(path.dirname(filename), specifier + ".ts"));
      return native(specifier);
    };
    new vm.Script("(function(require,module,exports,fetch){" + source + "\n})", { filename }).runInThisContext()(req, mod, mod.exports, fakeFetch);
    return mod.exports;
  }
  const auth = load(path.join(root, "lib/catalog-auth.ts"));
  const routes = load(path.join(root, "app/api/fiscal/cofre/dfe/route.ts"));
  async function http(method = "GET", body, who = owner, site = origin, query = "") {
    const headers = { origin: site, "content-type": "application/json" }; if (who) headers["oai-authenticated-user-id"] = who;
    const r = await routes[method](new Request(origin + "/api/fiscal/cofre/dfe" + (method === "GET" ? "?companyId=" + companyId + query : ""), { method, headers, body: body ? JSON.stringify(body) : undefined }));
    return { status: r.status, data: await r.json() };
  }
  const run = (requestId = randomUUID()) => http("POST", { companyId, requestId, consent: CONSENT });
  const runProduction = (requestId = randomUUID()) => http("POST", { companyId, requestId, consent: PRODUCTION_CONSENT, environment: "production" });
  return { http, run, runProduction, sql, objects, opts, advance: ms => { time += ms; } };
}

test("login, origem e consentimento precedem o A1 e a ponte", async () => {
  const f = fixture();
  assert.equal((await f.http("GET", null, "")).status, 401);
  assert.equal((await f.http("GET", null, "outro")).status, 404);
  assert.equal((await f.http("POST", { companyId, requestId: randomUUID(), consent: CONSENT }, owner, "https://outro.example.invalid")).status, 403);
  assert.equal((await f.http("POST", { companyId, requestId: randomUUID(), consent: "" })).status, 400);
  assert.equal((await f.http("POST", { companyId, requestId: "x", consent: CONSENT })).status, 400);
  assert.equal(f.opts.opened, 0); assert.equal(f.opts.bridgeCalls, 0);
});

test("estado inicial é explícito: zero documentos e consulta liberada, sem valores inventados", async () => {
  const { data } = await fixture().http();
  assert.equal(data.status.ready, true); assert.equal(data.status.lastNsu, "000000000000000"); assert.equal(data.status.documents, 0); assert.deepEqual(data.documents, []);
});

test("lote 138 guarda o XML no R2, os fatos no D1 e avança o NSU; repetir o requestId não chama a SEFAZ de novo", async () => {
  const f = fixture(), requestId = randomUUID();
  const first = await f.run(requestId);
  assert.equal(first.status, 200); assert.equal(first.data.state, "completed"); assert.equal(first.data.status, "138"); assert.equal(first.data.stored, 1);
  const xmlKey = [...f.objects.keys()].find(k => k.startsWith("fiscal/cofre/dfe/homologation/"));
  assert.ok(xmlKey?.endsWith("/qa-company/000000000000001.xml")); assert.match(f.objects.get(xmlKey).toString(), /TECELAGEM FICTICIA/);
  const { data } = await f.http();
  assert.equal(data.status.lastNsu, "000000000000001"); assert.equal(data.status.documents, 1); assert.equal(data.status.complete, 0);
  assert.equal(data.documents[0].key, noteKey); assert.equal(data.documents[0].totalCents, 480000); assert.equal(data.documents[0].complete, false); assert.equal(data.documents[0].situation, "1");
  // ultNSU == maxNSU: a NT exige aguardar 1 hora
  assert.equal(data.status.block, "WAIT"); assert.ok(data.status.nextAllowedAt > Date.now() + 59 * 60 * 1000);
  const again = await f.run(requestId);
  assert.equal(again.data.state, "completed"); assert.equal(f.opts.sefazCalls, 1); assert.equal(f.opts.opened, 1);
});

test("durante a espera de 1 hora o ERP recusa antes de abrir o A1", async () => {
  const f = fixture({ sefaz: [batch, empty] });
  await f.run();
  const blocked = await f.run();
  assert.equal(blocked.status, 409); assert.equal(f.opts.sefazCalls, 1); assert.equal(f.opts.opened, 1);
});

test("ponte sem resposta confiável: tentativa fica 'unconfirmed', NSU não avança e nada é gravado", async () => {
  const f = fixture({ bridgeFetch: async () => new Response("{}", { status: 200, headers: { "content-type": "application/json", "x-pln-time": "1", "x-pln-proof": "forjada" } }) });
  const out = await f.run();
  assert.equal(out.data.state, "unconfirmed"); assert.equal(f.opts.bridgeCalls, 1);
  const { data } = await f.http();
  assert.equal(data.status.lastNsu, "000000000000000"); assert.equal(data.status.documents, 0);
  assert.equal([...f.objects.keys()].filter(k => k.startsWith("fiscal/cofre/dfe/")).length, 0);
});

test("ponte recusa (401) vira 'not_sent'; falha de transporte fica incerta, trava 1 hora e não grava documentos", async () => {
  const refused = fixture({ bridgeFetch: async () => new Response(null, { status: 401 }) });
  assert.equal((await refused.run()).data.state, "not_sent");
  const failing = fixture({ sefaz: [new Error("timeout sintético")] });
  const out = await failing.run();
  assert.equal(out.data.state, "unconfirmed"); assert.equal(out.data.outcome, "transport_error");
  const after = (await failing.http()).data.status;
  assert.equal(after.documents, 0); assert.equal(after.lastNsu, "000000000000000"); assert.equal(after.block, "WAIT");
});

// Produção: NF-e completa (procNFe) de fornecedor para a empresa vai também para o Cofre de Notas (entrada).
const procKey = "35261277888999000181550010000009021123456780";
const procNFe = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${procKey}" versao="4.00"><ide><cUF>35</cUF><mod>55</mod><serie>1</serie><nNF>902</nNF><dhEmi>2026-12-05T09:00:00-03:00</dhEmi><tpNF>1</tpNF><tpAmb>1</tpAmb></ide><emit><CNPJ>77888999000181</CNPJ><xNome>TECELAGEM FICTICIA</xNome></emit><dest><CNPJ>${cnpj}</CNPJ><xNome>EMPRESA QA</xNome></dest><total><ICMSTot><vNF>1250.40</vNF></ICMSTot></total></infNFe></NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${procKey}</chNFe><dhRecbto>2026-12-05T09:01:00-03:00</dhRecbto><nProt>135260000000902</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
const productionBatch = soap(`<tpAmb>1</tpAmb><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000002</ultNSU><maxNSU>000000000000002</maxNSU><loteDistDFeInt><docZip NSU="000000000000001" schema="resNFe_v1.01.xsd">${gzipSync(resNFe).toString("base64")}</docZip><docZip NSU="000000000000002" schema="procNFe_v4.00.xsd">${gzipSync(procNFe).toString("base64")}</docZip></loteDistDFeInt>`);

test("produção: consentimento próprio, posição separada e NF-e completa copiada para o Cofre", async () => {
  const f = fixture({ sefaz: [productionBatch] });
  assert.equal((await f.http("POST", { companyId, requestId: randomUUID(), consent: CONSENT, environment: "production" })).status, 400, "consentimento de homologação não vale para produção");
  assert.equal(f.opts.bridgeCalls, 0);
  const out = await f.runProduction();
  assert.equal(out.status, 200); assert.equal(out.data.state, "completed"); assert.equal(out.data.stored, 2); assert.equal(out.data.vaultStored, 1);
  assert.equal(out.data.lastNsu, "000000000000002"); assert.equal(out.data.maxNsu, "000000000000002");
  assert.ok([...f.objects.keys()].some(k => k.startsWith("fiscal/cofre/dfe/production/")));
  const vault = f.sql.prepare("SELECT doc_key, flow, total_cents, source, environment FROM fiscal_vault_documents").all();
  assert.equal(vault.length, 1); assert.equal(vault[0].doc_key, procKey); assert.equal(vault[0].flow, "entrada"); assert.equal(vault[0].total_cents, 125040); assert.equal(vault[0].source, "dfe");
  const production = (await f.http("GET", null, owner, origin, "&environment=production")).data;
  assert.equal(production.status.environment, "production"); assert.equal(production.status.documents, 2); assert.equal(production.status.complete, 1);
  const homologation = (await f.http()).data;
  assert.equal(homologation.status.documents, 0); assert.equal(homologation.status.lastNsu, "000000000000000"); assert.equal(homologation.status.ready, true);
  assert.equal((await f.http("GET", null, owner, origin, "&environment=prod")).status, 400);
});
