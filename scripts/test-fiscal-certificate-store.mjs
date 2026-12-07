import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url), owner = "synthetic-vault-owner", other = "synthetic-vault-other";
const companyId = "company-synthetic", companyCnpj = "11222333000181", secret = Buffer.alloc(32, 71).toString("base64"), password = " senha sintética com espaços ";
const tests = [], test = (name, run) => tests.push({ name, run });
function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  for (const [id, actor] of [[companyId, owner], ["company-other", other]]) sql.prepare("INSERT INTO fiscal_companies(id,owner_id,cnpj,legal_name,trade_name,state,active,revision,write_token,created_at,updated_at) VALUES(?,?,?,'Empresa sintética','','SP',1,1,'seed','2026-11-27','2026-11-27')").run(id, actor, companyCnpj);
  let beforeActivation, lostStage = false, lostActivation = false, putMode = "ok", deleteFails = false, pendingPut, validations = 0;
  const objects = new Map(), encryptedInputs = [];
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { assert.ok(values.length <= 100); return new Statement(this.query, values); }
    execute() { return { results: sql.prepare(this.query).all(...this.values).map(r => ({ ...r })), success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS n").get().n) } }; }
    async all() { return this.execute(); } async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; } async run() { return this.execute(); }
  }
  const database = { prepare: query => new Statement(query), async batch(statements) {
    const activation = statements.some(s => s.query.includes("UPDATE fiscal_companies"));
    if (activation && beforeActivation) { const hook = beforeActivation; beforeActivation = undefined; hook(); }
    sql.exec("BEGIN"); let out; try { out = statements.map(s => s.execute()); sql.exec("COMMIT"); } catch (error) { sql.exec("ROLLBACK"); throw error; }
    if ((!activation && lostStage) || (activation && lostActivation)) { lostStage = false; lostActivation = false; throw new Error("Synthetic response lost after commit"); } return out;
  } };
  const bucket = {
    async put(key, value, options) { const entry = { data: new Uint8Array(value), customMetadata: options?.customMetadata || {} }; if (objects.has(key)) return null; if (putMode === "pending") { pendingPut = { key, entry }; putMode = "ok"; throw new Error("Synthetic delayed write"); } objects.set(key, entry); if (putMode === "lost") { putMode = "ok"; throw new Error("Synthetic lost PUT response"); } return { key }; },
    async get(key) { const entry = objects.get(key); return entry ? { customMetadata: entry.customMetadata, arrayBuffer: async () => entry.data.slice().buffer } : null; },
    async delete(key) { if (deleteFails) throw new Error("Synthetic delete failure"); objects.delete(key); },
  };
  class FiscalCertificateCryptoError extends Error { constructor(message) { super(message); this.code = "SYNTHETIC_INVALID"; } }
  const cryptoMock = {
    FiscalCertificateCryptoError,
    async validateFiscalPkcs12(bytes, pwd, expectedCnpj) { validations++; if (pwd !== password || bytes[0] !== 48) throw new FiscalCertificateCryptoError("Arquivo ou senha não conferem."); return { certificateCnpj: expectedCnpj, subject: "Titular sintético", issuer: "Emissor sintético", serialNumber: "0100", fingerprintSha256: "a".repeat(64), validFrom: "2020-01-01T00:00:00.000Z", validTo: "2099-01-01T00:00:00.000Z", keyAlgorithm: "RSA", keyBits: 2048, keyPairVerified: true, chainTrust: "not_checked", revocationStatus: "not_checked", sefazConnected: false }; },
    async encryptFiscalCertificate(payload, context, master) { encryptedInputs.push({ context }); const key = await crypto.subtle.importKey("raw", Buffer.from(master, "base64"), "AES-GCM", false, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12)); const body = new TextEncoder().encode(JSON.stringify({ pfx: Buffer.from(payload.pfxBytes).toString("base64"), password: payload.password })); return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify(context)) }, key, body)); },
    async fiscalCertificateRequestDigest(payload, master) { const key = await crypto.subtle.importKey("raw", Buffer.from(master, "base64"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))).toString("hex"); },
  };
  const environment = { DB: database, BUCKET: bucket, PLN_FISCAL_VAULT_KEY_V1: secret }, modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const req = name => { if (name === "cloudflare:workers") return { env: environment }; if (name.endsWith("fiscal-certificate-crypto")) return cryptoMock; if (!name.startsWith(".") && !name.startsWith("@/")) return requireNative(name); const p = name.startsWith("@/") ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name); return load([p, `${p}.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile())); };
    new vm.Script(`(function(require,module,exports){\n${compiled}\n})`, { filename }).runInThisContext()(req, module, module.exports); return module.exports;
  }
  const store = load("lib/fiscal-certificate-store.ts"), fiscal = load("lib/fiscal-store.ts"), types = load("lib/fiscal-certificate-types.ts");
  const input = overrides => ({ companyId, expectedRevision: 1, requestId: crypto.randomUUID(), file: new File([new Uint8Array([48, 1, 2, 3])], "synthetic.pfx"), password, consentVersion: types.FISCAL_CERTIFICATE_CONSENT_VERSION, consentAcknowledged: true, ...overrides });
  const upload = (overrides = {}, actor = owner) => store.uploadFiscalCertificate(actor, input(overrides));
  const unlink = (saved, overrides = {}) => store.unlinkFiscalCertificate(owner, { action: "unlink_certificate", requestId: crypto.randomUUID(), companyId, certificateId: saved.certificate.id, expectedRevision: saved.company.revision, ...overrides });
  return { sql, store, fiscal, input, upload, unlink, objects, environment, encryptedInputs, load, get validations() { return validations; }, beforeActivation: hook => { beforeActivation = hook; }, loseStage: () => { lostStage = true; }, loseActivation: () => { lostActivation = true; }, putLost: () => { putMode = "lost"; }, putPending: () => { putMode = "pending"; }, finishPut: () => { objects.set(pendingPut.key, pendingPut.entry); pendingPut = undefined; }, failDelete: value => { deleteFails = value; }, close: () => sql.close() };
}
const rejects = (run, status) => assert.rejects(run, error => error.status === status);
test("upload stores only ciphertext/metadata and never claims SEFAZ connection", async f => {
  const saved = await f.upload(); assert.equal(saved.company.revision, 2); assert.equal(saved.company.readiness, "certificate_stored"); assert.equal(saved.company.connection.status, "not_configured"); assert.equal(saved.certificate.sefazConnected, false);
  assert.equal(saved.certificate.validationScope, "local_checks_only"); assert.equal(f.objects.size, 1);
  const storedText = JSON.stringify(f.sql.prepare("SELECT * FROM fiscal_certificates").all()) + JSON.stringify(f.sql.prepare("SELECT * FROM fiscal_certificate_requests").all()) + JSON.stringify(f.sql.prepare("SELECT * FROM fiscal_company_events").all()); assert.ok(!storedText.includes(password)); assert.ok(!storedText.includes(secret));
  const response = JSON.stringify(saved); for (const name of ["objectKey", "cipherSha256", "payloadHash", "writeToken", "password", "privateKey"]) assert.ok(!response.includes(name));
  assert.ok(!Buffer.from([...f.objects.values()][0].data).toString().includes(password)); assert.equal(f.encryptedInputs[0].context.companyCnpj, companyCnpj);
});
test("owner and archived-company checks precede expensive certificate validation", async f => {
  await rejects(() => f.upload({}, other), 404); f.sql.prepare("UPDATE fiscal_companies SET active=0 WHERE id=?").run(companyId); await rejects(() => f.upload(), 409); assert.equal(f.validations, 0);
});
test("missing vault, oversize upload, consent and password bounds reject", async f => {
  const key = f.environment.PLN_FISCAL_VAULT_KEY_V1; delete f.environment.PLN_FISCAL_VAULT_KEY_V1;
  assert.equal((await f.store.getFiscalCertificateWorkspace(owner, companyId)).vaultAvailable, false); await rejects(() => f.upload(), 503); f.environment.PLN_FISCAL_VAULT_KEY_V1 = key;
  await rejects(() => f.upload({ consentAcknowledged: false }), 400); await rejects(() => f.upload({ consentVersion: "old" }), 400); await rejects(() => f.upload({ password: "x".repeat(257) }), 400);
  await rejects(() => f.upload({ file: new File([new Uint8Array(128 * 1024 + 1)], "large.pfx") }), 413); assert.equal(f.objects.size, 0);
});
test("wrong password never persists plaintext, certificate or request", async f => {
  await rejects(() => f.upload({ password: password.trim() }), 400); assert.equal(f.validations, 1); assert.equal(f.objects.size, 0); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_certificates").get().n, 0); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_certificate_requests").get().n, 0);
});
test("idempotent retry bypasses validation throttle and records consent once", async f => {
  const input = f.input(), first = await f.store.uploadFiscalCertificate(owner, input);
  for (let i = 0; i < 7; i++) assert.equal((await f.store.uploadFiscalCertificate(owner, input)).certificate.id, first.certificate.id);
  assert.equal(f.validations, 1); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events WHERE action='link_certificate'").get().n, 1);
  const details = JSON.parse(f.sql.prepare("SELECT details_json FROM fiscal_company_events").get().details_json); assert.equal(details.consentActor, owner); assert.ok(details.consentAt); assert.equal(details.consentVersion, input.consentVersion);
  await rejects(() => f.store.uploadFiscalCertificate(owner, { ...input, password: "different" }), 409);
});
test("validation rate limit is per owner/company and does not prevent unlink", async f => {
  const saved = await f.upload(); for (let i = 0; i < 4; i++) await rejects(() => f.upload({ expectedRevision: 2, password: "wrong" }), 400);
  await rejects(() => f.upload({ expectedRevision: 2 }), 429); assert.equal(f.validations, 5); assert.equal((await f.unlink(saved)).certificate, null);
  assert.equal((await f.upload({ companyId: "company-other" }, other)).company.connection.certificateConfigured, true);
});
test("replacement preserves history and deletes only the authoritatively replaced object", async f => {
  const old = await f.upload(), next = await f.upload({ expectedRevision: old.company.revision }); assert.notEqual(old.certificate.id, next.certificate.id); assert.equal(next.company.revision, 3); assert.equal(f.objects.size, 1);
  const workspace = await f.store.getFiscalCertificateWorkspace(owner, companyId); assert.equal(workspace.history.length, 2); assert.equal(workspace.history.find(r => r.id === old.certificate.id).status, "replaced");
});
test("CAS race never replaces the active certificate and rolls back audit", async f => {
  const old = await f.upload(); f.beforeActivation(() => f.sql.prepare("UPDATE fiscal_companies SET revision=revision+1 WHERE id=?").run(companyId));
  await rejects(() => f.upload({ expectedRevision: 2 }), 409); const workspace = await f.store.getFiscalCertificateWorkspace(owner, companyId); assert.equal(workspace.certificate.id, old.certificate.id); assert.equal(f.objects.size, 1); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events").get().n, 1);
});
test("lost D1 stage or activation responses reconcile exact committed identity", async f => {
  f.loseStage(); const first = await f.upload(); assert.equal(first.company.revision, 2); f.loseActivation(); const second = await f.upload({ expectedRevision: 2 }); assert.equal(second.company.revision, 3); assert.equal(f.objects.size, 1);
});
test("lost R2 response preserves and recognizes the committed ciphertext", async f => {
  f.putLost(); const saved = await f.upload(); assert.equal(saved.company.revision, 2); assert.equal(f.objects.size, 1); assert.equal(saved.certificate.status, "active");
});
test("delayed R2 write stays tracked and same request resumes without revalidation", async f => {
  f.putPending(); const input = f.input(); await rejects(() => f.store.uploadFiscalCertificate(owner, input), 409);
  assert.equal(f.sql.prepare("SELECT status FROM fiscal_certificates").get().status, "pending"); assert.equal((await f.store.getFiscalCertificateWorkspace(owner, companyId)).certificate, null);
  f.finishPut(); const saved = await f.store.uploadFiscalCertificate(owner, input); assert.equal(saved.certificate.status, "active"); assert.equal(f.validations, 1); assert.equal(f.objects.size, 1);
});
test("a new upload supersedes an unwritten attempt and safely cleans a late old object", async f => {
  const oldInput = f.input(); f.putPending(); await rejects(() => f.store.uploadFiscalCertificate(owner, oldInput), 409);
  const saved = await f.upload(); assert.equal(saved.company.revision, 2); assert.equal(f.objects.size, 1);
  const oldAttempt = await f.store.getFiscalCertificateWorkspace(owner, companyId, oldInput.requestId); assert.equal(oldAttempt.attempt.status, "failed"); assert.equal(oldAttempt.attempt.isCurrent, false);
  const oldRow = f.sql.prepare("SELECT status,storage_status FROM fiscal_certificates WHERE id=?").get(oldAttempt.attempt.certificateId); assert.equal(oldRow.status, "failed"); assert.equal(oldRow.storage_status, "pending");
  f.finishPut(); assert.equal(f.objects.size, 2); await rejects(() => f.store.uploadFiscalCertificate(owner, oldInput), 409);
  assert.equal(f.objects.size, 1); assert.equal((await f.store.getFiscalCertificateWorkspace(owner, companyId)).certificate.id, saved.certificate.id); assert.equal(f.sql.prepare("SELECT storage_status FROM fiscal_certificates WHERE id=?").get(oldAttempt.attempt.certificateId).storage_status, "deleted");
});
test("completed old upload never reports success for another certificate", async f => {
  const original = f.input(), old = await f.store.uploadFiscalCertificate(owner, original), next = await f.upload({ expectedRevision: 2 });
  await rejects(() => f.store.uploadFiscalCertificate(owner, original), 409);
  const attempt = await f.store.getFiscalCertificateWorkspace(owner, companyId, original.requestId); assert.equal(attempt.attempt.status, "completed"); assert.equal(attempt.attempt.certificateId, old.certificate.id); assert.equal(attempt.attempt.isCurrent, false); assert.equal(attempt.certificate.id, next.certificate.id);
});
test("failed concurrent attempt cannot pass an empty activation gate as success", async f => {
  f.beforeActivation(() => { f.sql.prepare("UPDATE fiscal_certificate_requests SET state='failed' WHERE owner_id=?").run(owner); f.sql.prepare("UPDATE fiscal_certificates SET status='failed' WHERE owner_id=?").run(owner); });
  await rejects(() => f.upload(), 409); assert.equal((await f.store.getFiscalCertificateWorkspace(owner, companyId)).certificate, null); assert.equal(f.sql.prepare("SELECT revision FROM fiscal_companies WHERE id=?").get(companyId).revision, 1);
});
test("unlink works without master key, preserves history and retries deferred deletion", async f => {
  const saved = await f.upload(), requestId = crypto.randomUUID(); delete f.environment.PLN_FISCAL_VAULT_KEY_V1; f.failDelete(true); f.loseActivation();
  const result = await f.unlink(saved, { requestId }); assert.equal(result.certificate, null); assert.equal(result.company.connection.certificateConfigured, false); assert.equal(f.objects.size, 1);
  assert.equal(f.sql.prepare("SELECT storage_status FROM fiscal_certificates").get().storage_status, "delete_pending"); f.failDelete(false);
  assert.equal((await f.unlink(saved, { requestId })).certificate, null); assert.equal(f.objects.size, 0); const history = await f.store.getFiscalCertificateWorkspace(owner, companyId); assert.equal(history.history[0].status, "unlinked"); assert.equal(history.history[0].revocationStatus, "not_checked");
  assert.equal((await f.store.getFiscalCertificateWorkspace(owner, companyId, requestId)).attempt.isCurrent, true);
});
test("completed unlink never reports success after a new certificate is linked", async f => {
  const original = await f.upload(), requestId = crypto.randomUUID(), unlinked = await f.unlink(original, { requestId });
  const next = await f.upload({ expectedRevision: unlinked.company.revision });
  await rejects(() => f.unlink(original, { requestId }), 409);
  const workspace = await f.store.getFiscalCertificateWorkspace(owner, companyId, requestId);
  assert.equal(workspace.attempt.status, "completed"); assert.equal(workspace.attempt.isCurrent, false); assert.equal(workspace.certificate.id, next.certificate.id);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events WHERE action='unlink_certificate'").get().n, 1);
});
test("an empty unlink gate cannot report success or disable the active certificate", async f => {
  const saved = await f.upload(), requestId = crypto.randomUUID(), certificateId = saved.certificate.id, expectedRevision = saved.company.revision;
  const payloadHash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({ action: "unlink", owner, companyId, certificateId, expectedRevision })))).toString("hex");
  f.beforeActivation(() => f.sql.prepare("INSERT INTO fiscal_certificate_requests(owner_id,request_id,action,company_id,certificate_id,payload_hash,write_token,state,valid,created_at,updated_at) VALUES(?,?,'unlink',?,?,?,'synthetic-concurrent-token','failed',1,'2026-11-27','2026-11-27')").run(owner, requestId, companyId, certificateId, payloadHash));
  await rejects(() => f.unlink(saved, { requestId }), 409);
  const workspace = await f.store.getFiscalCertificateWorkspace(owner, companyId, requestId);
  assert.equal(workspace.certificate.id, certificateId); assert.equal(workspace.companyRevision, expectedRevision); assert.equal(workspace.attempt.status, "failed");
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events WHERE action='unlink_certificate'").get().n, 0);
});
test("route authenticates before multipart parsing and never returns file contents", async f => {
  const route = f.load("app/api/fiscal/certificates/route.ts"); const response = await route.POST(new Request("https://example.test/api/fiscal/certificates", { method: "POST", body: "not multipart" })); assert.equal(response.status, 401);
  const response2 = await route.GET(new Request("https://example.test/api/fiscal/certificates?companyId=" + companyId, { headers: { "oai-authenticated-user-id": other } })); assert.equal(response2.status, 404);
});

let passed = 0;
for (const { name, run } of tests) { const f = fixture(); try { await run(f); passed++; console.log(`OK ${name}`); } catch (error) { console.error(`FAIL ${name}`); console.error(error); process.exitCode = 1; break; } finally { f.close(); } }
console.log(`${passed}/${tests.length} certificate store tests passed`);
