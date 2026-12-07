import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createActivationFixture, loadActivationModules, SYNTHETIC_ACTIVATION_OWNER, syntheticOwnerScope } from "./test-fiscal-activation-crypto.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), owner = SYNTHETIC_ACTIVATION_OWNER, other = "another-synthetic-owner";
const tests = [], test = (name, run) => tests.push({ name, run });
async function fixture() {
  const synthetic = createActivationFixture(), sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  const companyId = randomUUID(), secondCompany = randomUUID(), otherCompany = randomUUID(), created = new Date().toISOString();
  for (const [id, actor, cnpj] of [[companyId, owner, "11222333000181"], [secondCompany, owner, "00123456000101"], [otherCompany, other, "11222333000181"]]) sql.prepare("INSERT INTO fiscal_companies(id,owner_id,cnpj,legal_name,trade_name,state,active,revision,write_token,created_at,updated_at) VALUES(?,?,?,'SYNTHETIC COMPANY','','SP',1,2,'seed',?,?)").run(id, actor, cnpj, created, created);
  let beforeWrite, loseAck = false, failWrite = false, privateReads = 0, cryptoImports = 0;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const writesActivation = /^(INSERT INTO|UPDATE) fiscal_connector_activations/.test(this.query);
      if (writesActivation && beforeWrite) { const fn = beforeWrite; beforeWrite = undefined; fn(); }
      if (writesActivation && failWrite) { failWrite = false; throw new Error("synthetic D1 failure"); }
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      const result = { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS n").get().n) } };
      if (writesActivation && loseAck) { loseAck = false; throw new Error("synthetic lost response after commit"); }
      return result;
    }
    async all() { return this.execute(); } async run() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
  }
  const environment = { DB: { prepare: query => new Statement(query) }, PLN_FISCAL_VAULT_KEY_V1: synthetic.vaultKey, PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1: synthetic.publicPem };
  Object.defineProperty(environment, "PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1", { enumerable: true, configurable: true, get() { privateReads++; return synthetic.privatePem; } });
  Object.defineProperty(environment, "BUCKET", { get() { throw new Error("Activation must not access the A1 vault"); } });
  const cryptoApi = { subtle: new Proxy(crypto.subtle, { get(target, property) { const method = target[property]; return typeof method === "function" ? (...args) => { if (property === "importKey") cryptoImports++; return method.apply(target, args); } : method; } }), getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto) };
  const loaded = loadActivationModules(environment, cryptoApi), store = loaded.load("lib/fiscal-activation-store.ts");
  const command = (patch = {}) => ({ action: "activate", companyId, expectedCompanyRevision: 2, expectedActivationRevision: 0, activation: synthetic.envelope, ...patch });
  return {
    ...synthetic, sql, environment, store, companyId, secondCompany, otherCompany, command,
    call: (patch = {}, actor = owner) => store.activateFiscalConnector(actor, command(patch)),
    get: (actor = owner, id = companyId) => store.getFiscalActivationWorkspace(actor, id),
    imports: () => ({ privateReads, cryptoImports }),
    beforeWrite: fn => { beforeWrite = fn; }, loseAck: () => { loseAck = true; }, failWrite: () => { failWrite = true; }, close: () => sql.close(),
  };
}
const rejectStatus = (run, status) => assert.rejects(run, error => error.status === status);

test("company ownership is checked before reading private keys or importing crypto", async f => {
  await rejectStatus(() => f.get(other), 404);
  await rejectStatus(() => f.call({}, other), 404);
  await rejectStatus(() => f.store.getFiscalActivationPublicRecipient(other, f.companyId), 404);
  assert.deepEqual(f.imports(), { privateReads: 0, cryptoImports: 0 });
});
test("active state, SP and company revisions guard writes before any cryptography", async f => {
  await rejectStatus(() => f.call({ expectedCompanyRevision: 1 }), 409);
  f.sql.prepare("UPDATE fiscal_companies SET active=0 WHERE id=?").run(f.companyId); await rejectStatus(() => f.call(), 409);
  f.sql.prepare("UPDATE fiscal_companies SET active=1,state='SC' WHERE id=?").run(f.companyId); await rejectStatus(() => f.call(), 409);
  assert.deepEqual(f.imports(), { privateReads: 0, cryptoImports: 0 });
});
test("public metadata and package recipient expose no credentials", async f => {
  const result = await f.get(); assert.equal(result.available, true); assert.equal(result.configured, false); assert.equal(result.source, "none"); assert.equal(result.revision, 0);
  const recipient = await f.store.getFiscalActivationPublicRecipient(owner, f.companyId);
  assert.equal(recipient.ownerScope, syntheticOwnerScope(owner)); assert.equal(recipient.publicKeyPem, f.publicPem);
  for (const secret of [f.privatePem, f.vaultKey, f.key, "PRIVATE KEY", "ciphertext", "bridgeKeyBase64"]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(!JSON.stringify(recipient).includes("PRIVATE KEY"));
});
test("activation persists ciphertext only and another owned company uses the same owner configuration", async f => {
  const result = await f.call(); assert.equal(result.configured, true); assert.equal(result.source, "encrypted_file"); assert.equal(result.revision, 1);
  assert.equal((await f.get(owner, f.secondCompany)).configured, true);
  const persisted = JSON.stringify(f.sql.prepare("SELECT * FROM fiscal_connector_activations").all());
  for (const secret of [f.privatePem, f.publicPem, f.key, f.vaultKey, "bridgeKeyBase64", "PRIVATE KEY"]) assert.ok(!persisted.includes(secret));
  assert.ok(persisted.includes("ciphertext")); assert.equal(f.sql.prepare("SELECT count(*) n FROM fiscal_sefaz_checks").get().n, 0);
});
test("worker/module restart opens the persisted envelope using the durable environment recipient", async f => {
  await f.call();
  const fresh = loadActivationModules(f.environment).load("lib/fiscal-activation-store.ts");
  const config = await fresh.resolveFiscalActivationConnector(owner);
  assert.equal(config.ready, true); assert.equal(config.key, f.key); assert.equal(config.url, f.envelope.expectedUrl);
  assert.equal((await fresh.resolveFiscalActivationConnector(other)).ready, false);
});
test("a second owner cannot import the first owner's encrypted activation even with an owned company", async f => {
  await rejectStatus(() => f.call({ companyId: f.otherCompany }, other), 400);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM fiscal_connector_activations").get().n, 0);
  const scoped = f.reseal("7", f.key, syntheticOwnerScope(other));
  assert.equal((await f.call({ companyId: f.otherCompany, activation: scoped }, other)).configured, true);
  assert.equal((await f.get()).configured, false);
});
test("concurrent imports use atomic owner/revision CAS and cannot overwrite each other", async f => {
  const results = await Promise.allSettled([f.call(), f.call({ activation: f.reseal() })]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected" && result.reason.status === 409).length, 1);
  assert.equal(f.sql.prepare("SELECT revision FROM fiscal_connector_activations").get().revision, 1);
});
test("stale revision and older Google secret version cannot replace newer activation", async f => {
  await f.call(); await rejectStatus(() => f.call(), 409);
  await f.call({ expectedActivationRevision: 1, activation: f.reseal("8") });
  await rejectStatus(() => f.call({ expectedActivationRevision: 2, activation: f.reseal("7") }), 409);
  const current = await f.get(); assert.equal(current.revision, 2);
});
test("reimporting identical current envelope is idempotent with the current revision", async f => {
  await f.call(); const result = await f.call({ expectedActivationRevision: 1 }); assert.equal(result.revision, 1);
});
test("company changes during preparation are included in the atomic SQL write condition", async f => {
  f.beforeWrite(() => f.sql.prepare("UPDATE fiscal_companies SET revision=revision+1 WHERE id=?").run(f.companyId));
  await rejectStatus(() => f.call(), 409); assert.equal(f.sql.prepare("SELECT count(*) n FROM fiscal_connector_activations").get().n, 0);
});
test("archival during replacement preserves the prior activation", async f => {
  await f.call(); f.beforeWrite(() => f.sql.prepare("UPDATE fiscal_companies SET active=0 WHERE id=?").run(f.companyId));
  await rejectStatus(() => f.call({ expectedActivationRevision: 1, activation: f.reseal("8") }), 409);
  assert.equal(f.sql.prepare("SELECT revision FROM fiscal_connector_activations").get().revision, 1);
});
test("lost D1 acknowledgment is reconciled by token, while a failed write remains failed", async f => {
  f.loseAck(); assert.equal((await f.call()).revision, 1);
  f.failWrite(); await rejectStatus(() => f.call({ expectedActivationRevision: 1, activation: f.reseal("8") }), 503);
  assert.equal((await f.get()).revision, 1);
});
test("explicit environment pair has precedence and incomplete/invalid pairs never fall back", async f => {
  await f.call(); f.environment.PLN_FISCAL_BRIDGE_URL = f.envelope.expectedUrl;
  let metadata = await f.get(); assert.equal(metadata.source, "environment"); assert.equal(metadata.configured, false); assert.equal(metadata.available, false);
  assert.equal((await f.store.resolveFiscalActivationConnector(owner)).key, "");
  f.environment.PLN_FISCAL_BRIDGE_KEY_V1 = f.key;
  metadata = await f.get(); assert.equal(metadata.configured, true); assert.equal(metadata.available, false);
  await rejectStatus(() => f.call({ expectedActivationRevision: 1 }), 409);
  await rejectStatus(() => f.store.getFiscalActivationPublicRecipient(owner, f.companyId), 409);
  f.environment.PLN_FISCAL_BRIDGE_KEY_V1 = f.vaultKey; assert.equal((await f.get()).configured, false);
  f.environment.PLN_FISCAL_BRIDGE_KEY_V1 = f.key; f.environment.PLN_FISCAL_BRIDGE_URL = f.envelope.expectedUrl.replace("pln-erp---sp", "another-project"); assert.equal((await f.get()).configured, false);
});
test("corrupt stored ciphertext or metadata does not expose errors, keys or configured status", async f => {
  await f.call(); f.sql.prepare("UPDATE fiscal_connector_activations SET envelope_sha256=?").run("0".repeat(64));
  const result = await f.get(); assert.equal(result.configured, false); assert.equal(result.available, true);
  assert.equal((await f.store.resolveFiscalActivationConnector(owner)).key, "");
  assert.ok(!JSON.stringify(result).includes(f.key));
});
test("old preparation files and vault key reuse are rejected without changing D1", async f => {
  await rejectStatus(() => f.call({ activation: { ...f.envelope, schema: "pln-fiscal-bootstrap-v1" } }), 400);
  await rejectStatus(() => f.call({ activation: f.reseal("7", f.vaultKey) }), 400);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM fiscal_connector_activations").get().n, 0);
});

let failures = 0;
for (const { name, run } of tests) {
  const f = await fixture();
  try { await run(f); console.log(`OK ${name}`); } catch (error) { failures++; console.error(`FAIL ${name}`); console.error(error); } finally { f.close(); }
}
console.log(`${tests.length - failures}/${tests.length} activation persistence scenarios passed (synthetic keys only).`);
if (failures) process.exitCode = 1;
