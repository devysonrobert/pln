import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url);
const owner = "fiscal-synthetic-owner", other = "fiscal-synthetic-other", tests = [];
const test = (name, run) => tests.push({ name, run });
function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  let beforeBatch, loseResponse = false;
  const metrics = { maxBindings: 0, maxBatch: 0 };
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { assert.ok(values.length <= 100, "D1 bound parameter limit"); metrics.maxBindings = Math.max(metrics.maxBindings, values.length); return new Statement(this.query, values); }
    execute() { return { results: sql.prepare(this.query).all(...this.values).map(r => ({ ...r })), success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS count").get().count) } }; }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  const database = { prepare: q => new Statement(q), async batch(statements) {
    metrics.maxBatch = Math.max(metrics.maxBatch, statements.length);
    if (beforeBatch) { const hook = beforeBatch; beforeBatch = undefined; hook(); }
    sql.exec("BEGIN TRANSACTION"); let result;
    try { result = statements.map(s => s.execute()); sql.exec("COMMIT"); }
    catch (error) { sql.exec("ROLLBACK"); throw error; }
    if (loseResponse) { loseResponse = false; throw new Error("Synthetic lost response after commit"); }
    return result;
  } };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const localRequire = name => {
      if (name === "cloudflare:workers") return { env: { DB: database } };
      if (!name.startsWith(".") && !name.startsWith("@/")) return requireNative(name);
      const p = name.startsWith("@/") ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      return load([p, `${p}.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${compiled}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports); return module.exports;
  }
  const finance = load("lib/finance-store.ts"), fiscal = load("lib/fiscal-store.ts");
  const fiscalCommand = (input, actor = owner) => fiscal.executeFiscalCommand(actor, { requestId: crypto.randomUUID(), ...input });
  const company = (input = {}, actor = owner) => fiscalCommand({ action: "create_company", cnpj: issuer, legalName: "Empresa Fictícia SA", tradeName: "Fictícia", state: "SP", ...input }, actor).then(r => r.company);
  const command = (input, actor = owner) => finance.executeFinanceCommand(actor, { requestId: crypto.randomUUID(), ...input });
  const create = (input = {}, actor = owner) => command({ action: "create_title", direction: "receivable", counterpartyName: "Cliente Fictício SA", dueOn: "2026-12-15", amountCents: 10001, ...input }, actor).then(r => r.title);
  const settle = (title, amountCents, input = {}) => command({ action: "settle_title", id: title.id, expectedRevision: title.revision, amountCents, settledOn: "2026-11-27", ...input }).then(r => r.title);
  const importXml = (input = {}, actor = owner) => command({ action: "import_xml", xml: makeXml(), direction: "receivable", companyCnpj: issuer, ...input }, actor).then(r => r.document);
  return { sql, finance, fiscal, fiscalCommand, company, command, create, settle, importXml, metrics, beforeBatch: fn => { beforeBatch = fn; }, loseResponse: () => { loseResponse = true; }, close: () => sql.close() };
}
const rejectsStatus = (fn, status) => assert.rejects(fn, error => error.status === status);
function dv(value) { let total = 0, weight = 2; for (let i = value.length - 1; i >= 0; i--) { total += (value.charCodeAt(i) - 48) * weight; weight = weight === 9 ? 2 : weight + 1; } const d = 11 - total % 11; return d >= 10 ? 0 : d; }
function makeCnpj(seed) { const first = seed + dv(seed); return first + dv(first); }
const issuer = makeCnpj("112223330001"), recipient = makeCnpj("445556660001");
// Synthetic fixture has signature-shaped text, deliberately not a verified fiscal signature.
function makeXml({ installments = '<dup><nDup>001</nDup><dVenc>2026-12-27</dVenc><vDup>100.01</vDup></dup>', total = "100.01", status = "100" } = {}) {
  const head = `352611${issuer}55001000000123112345678`, key = head + dv(head);
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00"><ide><cUF>35</cUF><cNF>12345678</cNF><mod>55</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-11-27T09:00:00-03:00</dhEmi><tpNF>1</tpNF><tpEmis>1</tpEmis><cDV>${key.at(-1)}</cDV><tpAmb>1</tpAmb><finNFe>1</finNFe></ide><emit><CNPJ>${issuer}</CNPJ><xNome>EMITENTE FICTÍCIO</xNome></emit><dest><CNPJ>${recipient}</CNPJ><xNome>DESTINATÁRIO FICTÍCIO</xNome></dest><total><ICMSTot><vNF>${total}</vNF></ICMSTot></total><cobr>${installments}</cobr></infNFe><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI="#NFe${key}"><DigestValue>dGVzdA==</DigestValue></Reference></SignedInfo><SignatureValue>dGVzdA==</SignatureValue></Signature></NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${key}</chNFe><dhRecbto>2026-11-27T09:01:00-03:00</dhRecbto><nProt>135260000000001</nProt><digVal>dGVzdA==</digVal><cStat>${status}</cStat></infProt></protNFe></nfeProc>`;
}

test("multiple companies use validated identities and truthful connection readiness", async f => {
  const a = await f.company(), b = await f.company({ cnpj: recipient, legalName: "Outra Empresa Fictícia", tradeName: "", state: "SC" });
  const list = await f.fiscal.listFiscalCompanies(owner); assert.equal(list.total, 2); assert.notEqual(a.id, b.id); assert.equal(a.cnpj, issuer);
  assert.equal((await f.fiscal.listFiscalCompanies(owner, { q: "FICTICIA" })).total, 2);
  assert.equal(a.readiness, "not_configured"); assert.deepEqual(a.connection, { status: "not_configured", provider: null, certificateConfigured: false, lastSyncAt: null });
  const fiscalColumns = f.sql.prepare("PRAGMA table_info(fiscal_companies)").all().map(c => c.name);
  assert.ok(fiscalColumns.every(column => !/password|pfx|secret|certificate/i.test(column)));
});
test("CNPJ checksum, alphanumeric identity and Brazilian UF are enforced", async f => {
  for (const cnpj of ["11111111111111", issuer.slice(0, -1) + (issuer.at(-1) === "0" ? "1" : "0"), "abc", ""]) await rejectsStatus(() => f.company({ cnpj }), 400);
  await rejectsStatus(() => f.company({ state: "ZZ" }), 400); await rejectsStatus(() => f.company({ legalName: "" }), 400);
  const alpha = makeCnpj("12ABC34501DE"), saved = await f.company({ cnpj: alpha.toLowerCase(), state: "sp" }); assert.equal(saved.cnpj, alpha); assert.equal(saved.state, "SP");
  assert.equal((await f.fiscal.listFiscalCompanies(owner)).total, 1);
});
test("company owner isolation covers reads, writes, archive and duplicate identities", async f => {
  const own = await f.company(), foreign = await f.company({}, other); assert.notEqual(own.id, foreign.id);
  assert.equal((await f.fiscal.listFiscalCompanies(other)).total, 1);
  await rejectsStatus(() => f.fiscal.getFiscalCompany(other, own.id), 404);
  for (const action of ["update_company", "archive_company"]) await rejectsStatus(() => f.fiscalCommand({ action, id: own.id, expectedRevision: 1, ...(action === "update_company" ? { legalName: "Tentativa" } : {}) }, other), 404);
  await rejectsStatus(() => f.fiscalCommand({ action: "create_company", cnpj: recipient, legalName: "Não deve criar", state: "SP", ownerId: owner }, other), 400);
});
test("secret material and unsupported connector operations are rejected", async f => {
  for (const field of ["pfx", "password", "certificate", "apiKey", "readiness", "connection"]) await rejectsStatus(() => f.company({ [field]: "never-store-this" }), 400);
  await rejectsStatus(() => f.fiscalCommand({ action: "sync_company", id: "anything" }), 400);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_companies").get().n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_requests").get().n, 0);
});
test("concurrent create retry returns one company and rejects changed request contents", async f => {
  const input = { requestId: crypto.randomUUID() }, both = await Promise.all([f.company(input), f.company(input)]); assert.equal(both[0].id, both[1].id);
  await rejectsStatus(() => f.company({ ...input, legalName: "Outro conteúdo" }), 409);
  await rejectsStatus(() => f.company(), 409); assert.equal((await f.fiscal.listFiscalCompanies(owner)).total, 1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events").get().n, 1);
});
test("lost response and update retry do not duplicate revisions or events", async f => {
  f.loseResponse(); const company = await f.company();
  const input = { action: "update_company", requestId: crypto.randomUUID(), id: company.id, expectedRevision: 1, legalName: "Razão social revisada" };
  f.loseResponse(); const updated = (await f.fiscalCommand(input)).company; assert.equal(updated.revision, 2);
  assert.equal((await f.fiscalCommand(input)).company.revision, 2); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events").get().n, 2);
});
test("CAS conflict atomically rolls back request, company patch and audit event", async f => {
  const company = await f.company(), requestId = crypto.randomUUID();
  f.beforeBatch(() => f.sql.prepare("UPDATE fiscal_companies SET revision=revision+1,legal_name='Atualização concorrente' WHERE id=?").run(company.id));
  await rejectsStatus(() => f.fiscalCommand({ action: "update_company", requestId, id: company.id, expectedRevision: 1, legalName: "Tentativa antiga" }), 409);
  const saved = await f.fiscal.getFiscalCompany(owner, company.id); assert.equal(saved.legalName, "Atualização concorrente"); assert.equal(saved.revision, 2);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_requests WHERE request_id=?").get(requestId).n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_company_events").get().n, 1);
});
test("archive and reactivate preserve identity and prevent duplicate archived CNPJ", async f => {
  const company = await f.company();
  const archived = (await f.fiscalCommand({ action: "archive_company", id: company.id, expectedRevision: 1 })).company; assert.equal(archived.active, false);
  assert.equal((await f.fiscal.listFiscalCompanies(owner)).total, 0); assert.equal((await f.fiscal.listFiscalCompanies(owner, { includeArchived: true })).total, 1);
  await rejectsStatus(() => f.company(), 409);
  const restored = (await f.fiscalCommand({ action: "update_company", id: company.id, expectedRevision: 2, active: true })).company;
  assert.equal(restored.cnpj, issuer); assert.equal(restored.revision, 3); assert.equal(restored.active, true);
  await rejectsStatus(() => f.fiscalCommand({ action: "update_company", id: company.id, expectedRevision: 3, cnpj: recipient }), 400);
});
test("same invoice has independent seller AR and buyer AP for one owner", async f => {
  await f.company(); await f.company({ cnpj: recipient });
  const seller = await f.importXml(), buyer = await f.importXml({ companyCnpj: recipient, direction: "payable" });
  assert.equal(seller.nfKey, buyer.nfKey); assert.notEqual(seller.id, buyer.id); assert.equal(seller.status, "draft"); assert.equal(buyer.status, "draft");
  assert.equal(seller.autoCreatedTitles, false); assert.equal(buyer.autoCreatedTitles, false); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 0);
  const confirmedSeller = (await f.command({ action: "confirm_document", id: seller.id, expectedRevision: 1, installments: seller.installments })).document; assert.equal(confirmedSeller.titleCount, 1);
  const confirmed = (await f.command({ action: "confirm_document", id: buyer.id, expectedRevision: 1, installments: buyer.installments })).document; assert.equal(confirmed.titleCount, 1);
  const sellerTitles = await f.finance.getFinanceSection(owner, "titles", { companyCnpj: issuer }), buyerTitles = await f.finance.getFinanceSection(owner, "titles", { companyCnpj: recipient });
  assert.equal(sellerTitles.total, 1); assert.equal(buyerTitles.total, 1); assert.equal(sellerTitles.items[0].direction, "receivable"); assert.equal(buyerTitles.items[0].direction, "payable");
  assert.equal((await f.importXml()).id, seller.id); assert.equal((await f.importXml({ companyCnpj: recipient, direction: "payable" })).id, buyer.id);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 2);
});
test("document dedup checks content within company and preserves other company/owner scopes", async f => {
  const first = await f.importXml(), incoming = await f.importXml({ companyCnpj: recipient, direction: "payable" });
  await rejectsStatus(() => f.importXml({ xml: makeXml({ total: "100.02" }) }), 409);
  await rejectsStatus(() => f.importXml({ xml: makeXml({ total: "100.02" }), companyCnpj: recipient, direction: "payable" }), 409);
  await rejectsStatus(() => f.importXml({ companyCnpj: recipient, direction: "receivable" }), 400);
  const foreign = await f.importXml({}, other); assert.notEqual(first.id, foreign.id);
  const docs = await f.finance.getFinanceSection(owner, "documents", { companyCnpj: recipient }); assert.equal(docs.total, 1); assert.equal(docs.items[0].id, incoming.id);
  const otherDocs = await f.finance.getFinanceSection(other, "documents", { companyCnpj: issuer }); assert.equal(otherDocs.total, 1); assert.equal(otherDocs.items[0].id, foreign.id);
});
test("company filter applies to monthly summary and leaves manual unassigned entries separate", async f => {
  await f.create({ companyCnpj: issuer, amountCents: 100 }); await f.create({ companyCnpj: recipient, amountCents: 200 }); await f.create({ amountCents: 900 }); await f.create({ companyCnpj: issuer, amountCents: 3000 }, other);
  const a = await f.finance.getFinanceSection(owner, "summary", { companyCnpj: issuer, month: "2026-12" }), b = await f.finance.getFinanceSection(owner, "summary", { companyCnpj: recipient });
  assert.equal(a.titleCount, 1); assert.equal(a.openCents, 100); assert.equal(b.openCents, 200); assert.equal((await f.finance.getFinanceSection(owner, "summary", {})).openCents, 1200);
  await rejectsStatus(() => f.finance.getFinanceSection(owner, "documents", { companyCnpj: "bad" }), 400);
});
test("direct document/title lookup respects an explicitly selected company and direction", async f => {
  const doc = await f.importXml(), title = await f.create({ companyCnpj: issuer });
  for (const [section, id] of [["documents", doc.id], ["titles", title.id]]) {
    await rejectsStatus(() => f.finance.getFinanceSection(owner, section, { id, companyCnpj: recipient }), 404);
    await rejectsStatus(() => f.finance.getFinanceSection(owner, section, { id, direction: "payable" }), 404);
    const saved = await f.finance.getFinanceSection(owner, section, { id, companyCnpj: issuer, direction: "receivable" }); assert.equal((saved.document || saved.title).id, id);
  }
});
test("archiving a company never edits or deletes its fiscal and financial history", async f => {
  const company = await f.company(), doc = await f.importXml();
  await f.command({ action: "confirm_document", id: doc.id, expectedRevision: 1, installments: doc.installments });
  const before = f.sql.prepare("SELECT * FROM finance_titles WHERE document_id=?").all(doc.id);
  await f.fiscalCommand({ action: "archive_company", id: company.id, expectedRevision: 1 });
  assert.deepEqual(f.sql.prepare("SELECT * FROM finance_titles WHERE document_id=?").all(doc.id), before);
  assert.equal((await f.finance.getFinanceSection(owner, "documents", { companyCnpj: issuer })).total, 1);
  assert.equal((await f.finance.getFinanceSection(owner, "summary", { companyCnpj: issuer })).openCents, 10001);
});

let passed = 0;
for (const { name, run } of tests) { const f = fixture(); try { await run(f); passed++; console.log(`OK ${name}`); } catch (error) { console.error(`FAIL ${name}`); console.error(error); process.exitCode = 1; break; } finally { f.close(); } }
console.log(`${passed}/${tests.length} fiscal store tests passed`);

