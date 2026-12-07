import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Synthetic data only. No live certificate, Firebase project or SEFAZ request.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), native = createRequire(import.meta.url);
const tests = [], test = (name, run) => tests.push({ name, run });
const owner = "synthetic-sefaz-owner", other = "synthetic-sefaz-other", cnpj = "11222333000181";
const vaultKey = Buffer.alloc(32, 41).toString("base64"), bridgeKey = Buffer.alloc(32, 81).toString("base64");
const bridgeUrl = "https://southamerica-east1-pln-erp---sp.cloudfunctions.net/sefazHomologationStatus"; // Intercepted by fakeFetch; never requested over the network.
const password = " synthetic password never persisted in D1 ";
async function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  const companyId = crypto.randomUUID(), certId = crypto.randomUUID(), created = new Date().toISOString(), fingerprint = "a".repeat(64);
  let clock = Date.now(), fetchCount = 0, vaultReads = 0, fetchMode = "ok", beforeSecret, beforeResponse, gate, lostClaim = false, lostResult = false;
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { assert.ok(values.length < 100); return new Statement(this.query, values); }
    execute() {
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      const out = { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS n").get().n) } };
      if (this.query.startsWith("INSERT INTO fiscal_sefaz_checks") && lostClaim) { lostClaim = false; throw new Error("Synthetic lost claim response"); }
      if (this.query.startsWith("UPDATE fiscal_sefaz_checks SET state") && lostResult) { lostResult = false; throw new Error("Synthetic lost result response"); }
      return out;
    }
    async all() { return this.execute(); } async run() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
  }
  const database = { prepare: query => new Statement(query) };
  let encrypted;
  const environment = {
    DB: database, PLN_FISCAL_VAULT_KEY_V1: vaultKey, PLN_FISCAL_BRIDGE_KEY_V1: bridgeKey, PLN_FISCAL_BRIDGE_URL: bridgeUrl,
    BUCKET: { async get() { vaultReads++; if (beforeSecret) { const fn = beforeSecret; beforeSecret = undefined; fn(); } return { size: encrypted.byteLength, body: new Response(encrypted.slice()).body }; } },
  };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = name => {
      if (name === "cloudflare:workers") return { env: environment };
      if (!name.startsWith(".") && !name.startsWith("@/")) return native(name);
      const p = name.startsWith("@/") ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      return load([p, `${p}.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile()));
    };
    new vm.Script(`(function(require,module,exports,fetch,Date){\n${compiled}\n})`, { filename }).runInThisContext()(require, module, module.exports, fakeFetch, Clock);
    return module.exports;
  }
  const protocol = load("lib/fiscal-sefaz-protocol.ts"), cryptoModule = load("lib/fiscal-certificate-crypto.ts"), store = load("lib/fiscal-sefaz-store.ts");
  encrypted = await cryptoModule.encryptFiscalCertificate({ pfxBytes: new Uint8Array(64).fill(48), password }, { ownerId: owner, companyId, companyCnpj: cnpj, certificateId: certId }, vaultKey);
  const cipherHash = Buffer.from(await crypto.subtle.digest("SHA-256", encrypted)).toString("hex");
  const metadata = { certificateCnpj: cnpj, subject: "SYNTHETIC", issuer: "SYNTHETIC", serialNumber: "01", fingerprintSha256: fingerprint, validFrom: "2020-01-01T00:00:00.000Z", validTo: "2099-01-01T00:00:00.000Z", keyAlgorithm: "RSA", keyBits: 2048, keyPairVerified: true, chainTrust: "not_checked", revocationStatus: "not_checked", sefazConnected: false };
  sql.prepare("INSERT INTO fiscal_companies(id,owner_id,cnpj,legal_name,trade_name,state,active,revision,write_token,created_at,updated_at) VALUES(?,?,?,'SYNTHETIC COMPANY','','SP',1,2,'seed',?,?)").run(companyId, owner, cnpj, created, created);
  sql.prepare("INSERT INTO fiscal_certificates(id,owner_id,company_id,company_cnpj,status,metadata_json,object_key,pfx_sha256,cipher_sha256,key_version,expected_revision,storage_status,consent_version,consent_at,created_at,updated_at) VALUES(?,?,?,?,'active',?,'synthetic/encrypted','synthetic',?,'v1',1,'stored','a1-vault-v1',?,?,?)").run(certId, owner, companyId, cnpj, JSON.stringify(metadata), cipherHash, created, created, created);
  const input = (patch = {}) => ({ action: "test_status", companyId, expectedRevision: 2, expectedCertificateId: certId, requestId: crypto.randomUUID(), consentVersion: "sefaz-status-v1", consentAcknowledged: true, ...patch });
  const status = (cStat = "107") => ({ outcome: cStat === "107" ? "available" : "unavailable", code: `SEFAZ_${cStat}`, message: "Consulta sintética", cStat, xMotivo: "Servico em operacao", tpAmb: "2", cUF: "35", verAplic: "TEST-4", receivedAt: new Date(clock).toISOString(), sefazTimestamp: new Date(clock).toISOString(), durationMs: 12 });
  async function fakeFetch(url, options) {
    fetchCount++;
    assert.equal(url, bridgeUrl); assert.equal(options.method, "POST"); assert.equal(options.redirect, "manual"); assert.ok(options.signal);
    assert.ok(!options.body.includes(password)); assert.ok(!options.body.includes(vaultKey)); assert.ok(!options.body.includes(bridgeKey));
    const opened = await protocol.openSefazRequest(options.body, bridgeKey, clock);
    assert.equal(opened.secret.password, password); assert.equal(opened.envelope.context.companyCnpj, cnpj);
    if (gate) await gate;
    if (beforeResponse) { const fn = beforeResponse; beforeResponse = undefined; fn(); }
    if (fetchMode === "error") throw new Error("Sensitive upstream data must never escape");
    if (fetchMode === "redirect") return new Response("", { status: 302, headers: { location: "https://evil.test" } });
    if (fetchMode === "huge") return new Response("x".repeat(40000), { headers: { "content-type": "application/json" } });
    if (fetchMode === "html") return new Response("private upstream debug", { headers: { "content-type": "text/html" } });
    if (fetchMode === "wrong_binding") opened.envelope.context.certificateId = crypto.randomUUID();
    const response = await protocol.sealSefazResponse(opened.envelope, status(fetchMode === "unavailable" ? "108" : "107"), bridgeKey, clock);
    return Response.json(response);
  }
  return {
    sql, store, environment, input, companyId, certId, metadata, load,
    call: (patch = {}, actor = owner) => store.testFiscalSefazStatus(actor, input(patch)),
    get: (id) => store.getFiscalSefazWorkspace(owner, companyId, id),
    setMode: mode => { fetchMode = mode; }, advance: ms => { clock += ms; },
    beforeSecret: fn => { beforeSecret = fn; }, beforeResponse: fn => { beforeResponse = fn; },
    hold: () => { let release; gate = new Promise(resolve => { release = resolve; }); return () => { release(); gate = undefined; }; },
    corrupt: () => { encrypted[10] ^= 1; }, loseClaim: () => { lostClaim = true; }, loseResult: () => { lostResult = true; },
    counts: () => ({ fetchCount, vaultReads }), close: () => sql.close(),
  };
}
const rejectStatus = (run, status) => assert.rejects(run, error => error.status === status);
test("unactivated connector is explicit and never reads or releases the A1", async f => {
  delete f.environment.PLN_FISCAL_BRIDGE_URL;
  assert.equal((await f.get()).status, "awaiting_connector");
  await rejectStatus(() => f.call(), 503); assert.deepEqual(f.counts(), { fetchCount: 0, vaultReads: 0 });
  assert.equal(f.sql.prepare("SELECT count(*) n FROM fiscal_sefaz_checks").get().n, 0);
});
test("owner isolation and unsupported or archived companies precede secret access", async f => {
  await rejectStatus(() => f.call({}, other), 404);
  f.sql.prepare("UPDATE fiscal_companies SET state='SC'").run(); await rejectStatus(() => f.call(), 409);
  assert.equal((await f.get()).status, "unsupported_state");
  f.sql.prepare("UPDATE fiscal_companies SET state='SP',active=0").run(); await rejectStatus(() => f.call(), 409);
  assert.equal((await f.get()).status, "company_archived"); assert.equal(f.counts().vaultReads, 0);
});
test("consent, revision and certificate identity are mandatory", async f => {
  await rejectStatus(() => f.call({ consentAcknowledged: false }), 400);
  await rejectStatus(() => f.call({ consentVersion: "old" }), 400);
  await rejectStatus(() => f.call({ expectedRevision: 1 }), 409);
  await rejectStatus(() => f.call({ expectedCertificateId: crypto.randomUUID() }), 409);
  await rejectStatus(() => f.call({ endpoint: "https://evil.test" }), 400);
  assert.equal(f.counts().vaultReads, 0);
});
test("only the regional fixed Firebase function is permitted and vault key reuse is rejected", async f => {
  for (const url of ["http://localhost/", "https://evil.test/sefazHomologationStatus", `${bridgeUrl}?target=evil`, bridgeUrl.replace(".net/", ".net.evil/"), bridgeUrl.replace("/sefaz", "/other")]) {
    f.environment.PLN_FISCAL_BRIDGE_URL = url; assert.equal((await f.get()).connector.reason, "invalid_configuration"); await rejectStatus(() => f.call(), 503);
  }
  f.environment.PLN_FISCAL_BRIDGE_URL = bridgeUrl; f.environment.PLN_FISCAL_BRIDGE_KEY_V1 = vaultKey;
  assert.equal((await f.get()).connector.reason, "invalid_configuration"); assert.equal(f.counts().vaultReads, 0);
});
test("expired certificate never becomes ready or leaves the vault", async f => {
  f.sql.prepare("UPDATE fiscal_certificates SET metadata_json=?").run(JSON.stringify({ ...f.metadata, validTo: "2021-01-01T00:00:00.000Z" }));
  assert.equal((await f.get()).status, "certificate_invalid"); await rejectStatus(() => f.call(), 409); assert.equal(f.counts().vaultReads, 0);
});
test("encrypted vault to authenticated bridge returns 107 evidence, without enabling issuance", async f => {
  const result = await f.call(); assert.equal(result.status, "verified"); assert.equal(result.lastCheck.result.cStat, "107");
  assert.equal(result.lastCheck.isCurrent, true); assert.equal(result.authorizationEnabled, false); assert.equal(result.registrationStatus, "not_checked");
  assert.equal(result.certificate.sefazConnected, false); assert.equal(result.lastCheck.state, "completed");
  const database = JSON.stringify(f.sql.prepare("SELECT * FROM fiscal_sefaz_checks").all());
  for (const secret of [password, vaultKey, bridgeKey, "pfxBase64", "privateKeyPem", "ciphertext"]) assert.ok(!database.includes(secret));
  for (const field of ["connectorFingerprint", "payloadHash", "writeToken", "objectKey"]) assert.ok(!JSON.stringify(result).includes(field));
  assert.deepEqual(f.counts(), { fetchCount: 1, vaultReads: 1 });
});
test("same attempt is idempotent; changed intent conflicts and new attempts obey cooldown", async f => {
  const input = f.input(); await f.store.testFiscalSefazStatus(owner, input);
  await f.store.testFiscalSefazStatus(owner, input); assert.equal(f.counts().fetchCount, 1);
  await rejectStatus(() => f.store.testFiscalSefazStatus(owner, { ...input, expectedRevision: 3 }), 409);
  await rejectStatus(() => f.call(), 409); assert.equal(f.counts().fetchCount, 1);
  f.advance(180001); await f.call(); assert.equal(f.counts().fetchCount, 2);
});
test("concurrent attempts acquire only one company claim", async f => {
  const results = await Promise.allSettled([f.call(), f.call()]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected" && r.reason.status === 409).length, 1); assert.equal(f.counts().fetchCount, 1);
});
test("a second caller of the same in-flight request does not issue another query", async f => {
  const release = f.hold(), input = f.input(), pending = f.store.testFiscalSefazStatus(owner, input);
  while (!f.counts().fetchCount) await new Promise(resolve => setImmediate(resolve));
  const replay = await f.store.testFiscalSefazStatus(owner, input); assert.equal(replay.lastCheck.state, "processing"); assert.equal(f.counts().fetchCount, 1);
  release(); assert.equal((await pending).status, "verified");
});
test("lost D1 claim or completion acknowledgement is reconciled without a duplicate query", async f => {
  f.loseClaim(); f.loseResult(); const result = await f.call(); assert.equal(result.status, "verified"); assert.equal(f.counts().fetchCount, 1);
});
test("replacing or unlinking a certificate during preparation prevents dispatch", async f => {
  f.beforeSecret(() => f.sql.prepare("UPDATE fiscal_certificates SET status='unlinked'").run());
  const result = await f.call(); assert.equal(result.status, "certificate_missing"); assert.equal(result.lastCheck.isCurrent, false); assert.equal(f.counts().fetchCount, 0);
});
test("changing connector configuration during preparation prevents dispatch with the obsolete key", async f => {
  f.beforeSecret(() => { f.environment.PLN_FISCAL_BRIDGE_KEY_V1 = Buffer.alloc(32, 99).toString("base64"); });
  const result = await f.call(); assert.equal(result.lastCheck.result.code, "CONNECTOR_CHANGED"); assert.equal(result.lastCheck.isCurrent, false);
  assert.equal(f.counts().fetchCount, 0);
});
test("company changes after dispatch keep history but invalidate current-connection evidence", async f => {
  f.beforeResponse(() => f.sql.prepare("UPDATE fiscal_companies SET revision=revision+1").run());
  const result = await f.call(); assert.equal(result.status, "stale"); assert.equal(result.lastCheck.result.cStat, "107"); assert.equal(result.lastCheck.isCurrent, false);
});
test("integrity failure of R2 ciphertext prevents dispatch", async f => {
  f.corrupt(); const result = await f.call(); assert.equal(result.status, "failed"); assert.equal(result.lastCheck.result.code, "VAULT_INTEGRITY"); assert.equal(f.counts().fetchCount, 0);
});
test("unavailable SEFAZ is a bounded explicit result, not a successful connection", async f => {
  f.setMode("unavailable"); const result = await f.call(); assert.equal(result.status, "unavailable"); assert.equal(result.lastCheck.result.cStat, "108"); assert.equal(result.authorizationEnabled, false);
});
test("transport failure is indeterminate with no auto retry or raw upstream error", async f => {
  f.setMode("error"); const input = f.input(); const result = await f.store.testFiscalSefazStatus(owner, input);
  assert.equal(result.lastCheck.result.outcome, "indeterminate"); assert.equal(result.lastCheck.result.code, "CONNECTOR_TRANSPORT"); assert.ok(!JSON.stringify(result).includes("Sensitive upstream"));
  await f.store.testFiscalSefazStatus(owner, input); assert.equal(f.counts().fetchCount, 1);
});
for (const mode of ["redirect", "html", "huge", "wrong_binding"]) test(`${mode} response cannot establish connection`, async f => {
  f.setMode(mode); const result = await f.call(); assert.equal(result.status, "failed"); assert.notEqual(result.lastCheck.result.outcome, "available"); assert.equal(f.counts().fetchCount, 1);
  assert.equal(result.lastCheck.result.code, { redirect: "CONNECTOR_REDIRECT", html: "CONNECTOR_PROTOCOL", huge: "CONNECTOR_RESPONSE_UNVERIFIED", wrong_binding: "CONNECTOR_RESPONSE_UNVERIFIED" }[mode]);
  assert.ok(!JSON.stringify(result).includes("evil.test"));
});
test("orphaned processing is shown as indeterminate after its deadline, never re-dispatched", async f => {
  const result = await f.call(), input = f.input({ requestId: result.lastCheck.requestId });
  f.sql.prepare("UPDATE fiscal_sefaz_checks SET state='processing',result_json=NULL,completed_at=NULL").run(); f.advance(76000);
  const workspace = await f.get(input.requestId); assert.equal(workspace.attempt.state, "indeterminate"); assert.equal(workspace.attempt.result.code, "RESULT_NOT_RECORDED");
  await f.store.testFiscalSefazStatus(owner, input); assert.equal(f.counts().fetchCount, 1);
});

let failed = 0;
for (const { name, run } of tests) {
  const f = await fixture();
  try { await run(f); console.log(`OK ${name}`); } catch (error) { failed++; console.error(`FAIL ${name}`); console.error(error); } finally { f.close(); }
}
console.log(`${tests.length - failed}/${tests.length} fiscal SEFAZ store scenarios passed.`);
if (failed) process.exitCode = 1;
