import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url);
const owner = "finance-synthetic-owner", other = "finance-synthetic-other", tests = [];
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
  const finance = load("lib/finance-store.ts");
  const command = (input, actor = owner) => finance.executeFinanceCommand(actor, { requestId: crypto.randomUUID(), ...input });
  const create = (input = {}, actor = owner) => command({ action: "create_title", direction: "receivable", counterpartyName: "Cliente Fictício SA", dueOn: "2026-12-15", amountCents: 10001, ...input }, actor).then(r => r.title);
  const settle = (title, amountCents, input = {}) => command({ action: "settle_title", id: title.id, expectedRevision: title.revision, amountCents, settledOn: "2026-11-27", ...input }).then(r => r.title);
  const importXml = (input = {}, actor = owner) => command({ action: "import_xml", xml: makeXml(), direction: "receivable", companyCnpj: issuer, ...input }, actor).then(r => r.document);
  return { sql, finance, command, create, settle, importXml, metrics, beforeBatch: fn => { beforeBatch = fn; }, loseResponse: () => { loseResponse = true; }, close: () => sql.close() };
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

test("manual AP/AR uses exact cents, group fallback and separate owner scopes", async f => {
  const a = await f.create(), b = await f.create({ direction: "payable", economicGroup: "Grupo Fictício" }); await f.create({}, other);
  assert.equal(a.economicGroup, a.counterpartyName); assert.equal(a.balanceCents, 10001); assert.equal(b.economicGroup, "Grupo Fictício");
  assert.equal((await f.finance.getFinanceSection(owner, "titles", {})).total, 2);
  assert.equal((await f.finance.getFinanceSection(owner, "titles", { direction: "payable" })).items[0].id, b.id);
  await rejectsStatus(() => f.finance.getFinanceTitle(other, a.id), 404);
  await rejectsStatus(() => f.command({ action: "settle_title", id: a.id, expectedRevision: 1, amountCents: 1, settledOn: "2026-11-27" }, other), 404);
  for (const table of ["receivables_titles", "receivables_snapshots", "portfolio_rows", "sales_documents"]) assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
});
test("invalid money, dates, fields and directions never enter the ledger", async f => {
  for (const amountCents of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "100"]) await rejectsStatus(() => f.create({ amountCents }), 400);
  for (const dueOn of ["2026-02-30", "2026-2-01", "", "1999-01-01"]) await rejectsStatus(() => f.create({ dueOn }), 400);
  await rejectsStatus(() => f.create({ direction: "other" }), 400); await rejectsStatus(() => f.create({ counterpartyName: "" }), 400);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 0);
});
test("partial then full settlement preserves amount=paid+balance and revision events", async f => {
  let title = await f.create(); title = await f.settle(title, 3333); assert.equal(title.status, "partial"); assert.equal(title.balanceCents, 6668);
  title = await f.settle(title, 6668); assert.equal(title.status, "settled"); assert.equal(title.settledCents, 10001); assert.equal(title.balanceCents, 0); assert.equal(title.revision, 3);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_events WHERE entity_id=?").get(title.id).n, 3);
  await rejectsStatus(() => f.settle(title, 1), 409);
});
test("overpayment and zero settlement fail without event or balance changes", async f => {
  const title = await f.create(); await rejectsStatus(() => f.settle(title, 10002), 400); await rejectsStatus(() => f.settle(title, 0), 400);
  await rejectsStatus(() => f.settle(title, 1, { settledOn: "2100-12-31" }), 400);
  assert.equal((await f.finance.getFinanceTitle(owner, title.id)).revision, 1); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_events").get().n, 1);
});
test("create retry and changed payload enforce one request identity", async f => {
  const input = { requestId: crypto.randomUUID(), amountCents: 1122 };
  const both = await Promise.all([f.create(input), f.create(input)]); assert.equal(both[0].id, both[1].id);
  await rejectsStatus(() => f.create({ ...input, amountCents: 1123 }), 409); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 1);
});
test("parallel same-request settlement applies once even after stale pre-read", async f => {
  const title = await f.create(), input = { requestId: crypto.randomUUID() };
  const both = await Promise.all([f.settle(title, 1000, input), f.settle(title, 1000, input)]);
  assert.equal(both[0].balanceCents, 9001); assert.equal(both[1].balanceCents, 9001); assert.equal(both[1].revision, 2);
  assert.equal((await f.settle(title, 1000, input)).revision, 2);
  await rejectsStatus(() => f.settle(title, 1001, input), 409);
});
test("lost response after atomic commit is recovered without duplicate payment", async f => {
  const title = await f.create(), input = { requestId: crypto.randomUUID() }; f.loseResponse();
  const saved = await f.settle(title, 5000, input); assert.equal(saved.balanceCents, 5001);
  assert.equal((await f.settle(title, 5000, input)).revision, 2); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_events").get().n, 2);
});
test("CAS race rolls back payment, request and event as one transaction", async f => {
  const title = await f.create(), requestId = crypto.randomUUID();
  f.beforeBatch(() => f.sql.prepare("UPDATE finance_titles SET revision=revision+1 WHERE id=?").run(title.id));
  await rejectsStatus(() => f.settle(title, 1, { requestId }), 409);
  assert.equal((await f.finance.getFinanceTitle(owner, title.id)).balanceCents, 10001); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_requests WHERE request_id=?").get(requestId).n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_events").get().n, 1);
});
test("cancel preserves paid history and residual balance, excludes residual from open", async f => {
  const title = await f.settle(await f.create(), 3000);
  const canceled = (await f.command({ action: "cancel_title", id: title.id, expectedRevision: title.revision, reason: "Cancelamento sintético" })).title;
  assert.equal(canceled.status, "canceled"); assert.equal(canceled.settledCents, 3000); assert.equal(canceled.balanceCents, 7001);
  const sums = await f.finance.getFinanceSection(owner, "summary", {}); assert.equal(sums.openCents, 0); assert.equal(sums.settledCents, 3000); assert.equal(sums.canceledCents, 7001);
  await rejectsStatus(() => f.settle(canceled, 1), 409); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 1);
});
test("outbound XML waits for financial confirmation and creates AR only once afterward", async f => {
  const doc = await f.importXml(); assert.equal(doc.status, "draft"); assert.equal(doc.autoCreatedTitles, false); assert.equal(doc.titleCount, 0);
  assert.deepEqual(doc.verification, { signatureVerified: false, sefazConsulted: false, currentStatusVerified: false }); assert.ok(!("originalXml" in doc)); assert.ok(!("draftJson" in doc));
  assert.equal((await f.finance.getFinanceSection(owner, "titles", {})).total, 0); assert.equal((await f.importXml()).titleCount, 0);
  const input = { action: "confirm_document", requestId: crypto.randomUUID(), id: doc.id, expectedRevision: 1, installments: doc.installments };
  const confirmed = (await f.command(input)).document; assert.equal(confirmed.status, "confirmed"); assert.equal(confirmed.titleCount, 1); assert.equal(confirmed.autoCreatedTitles, false);
  assert.equal((await f.command(input)).document.titleCount, 1);
  const titles = await f.finance.getFinanceSection(owner, "titles", {}); assert.equal(titles.items[0].documentId, doc.id); assert.equal(titles.items[0].amountCents, 10001);
  assert.equal((await f.importXml()).id, doc.id); assert.equal((await f.importXml()).status, "confirmed"); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 1);
  f.sql.prepare("UPDATE finance_documents SET auto_created_titles=1 WHERE id=?").run(doc.id); // Historical v20 document must remain unchanged.
  assert.equal((await f.importXml()).autoCreatedTitles, true); assert.equal((await f.importXml()).status, "confirmed");
});
test("remessa/transfer style XML with normal purpose and duplicates never auto-posts AR", async f => {
  const xml = makeXml().replace("<cUF>", "<natOp>REMESSA PARA DEMONSTRACAO</natOp><cUF>").replace("</dest>", '</dest><det nItem="1"><prod><CFOP>5912</CFOP></prod></det>');
  const doc = await f.importXml({ xml }); assert.equal(doc.status, "draft"); assert.equal(doc.autoCreatedTitles, false); assert.equal(doc.titleCount, 0); assert.equal(doc.installments.length, 1);
  assert.equal((await f.finance.getFinanceSection(owner, "summary", {})).openCents, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_events WHERE entity_type='title'").get().n, 0);
});
test("incoming XML remains a draft until explicit coherent installment review", async f => {
  const doc = await f.importXml({ direction: "payable", companyCnpj: recipient }); assert.equal(doc.status, "draft"); assert.equal(doc.titleCount, 0);
  const input = { action: "confirm_document", requestId: crypto.randomUUID(), id: doc.id, expectedRevision: 1, installments: [{ number: "001", dueOn: "2026-12-15", amountCents: 5000 }, { number: "002", dueOn: "2027-01-15", amountCents: 5001 }], economicGroup: "Grupo do Fornecedor" };
  const confirmed = (await f.command(input)).document; assert.equal(confirmed.status, "confirmed"); assert.equal(confirmed.titleCount, 2); assert.equal(confirmed.autoCreatedTitles, false);
  assert.equal((await f.command(input)).document.titleCount, 2);
  const titles = await f.finance.getFinanceSection(owner, "titles", { direction: "payable" }); assert.equal(titles.items.reduce((s, r) => s + r.amountCents, 0), 10001); assert.ok(titles.items.every(t => t.economicGroup === "Grupo do Fornecedor"));
});
test("missing installments and amount mismatch stay drafts without invented balance", async f => {
  const doc = await f.importXml({ xml: makeXml({ installments: "" }) }); assert.equal(doc.status, "draft"); assert.deepEqual(doc.installments, []); assert.equal(doc.titleCount, 0);
  const base = { action: "confirm_document", id: doc.id, expectedRevision: 1 };
  for (const installments of [[], [{ number: "1", dueOn: "2026-12-27", amountCents: 10000 }], [{ number: "1", dueOn: null, amountCents: 10001 }], [{ number: "1", dueOn: "2026-12-27", amountCents: 5000 }, { number: "1", dueOn: "2026-12-27", amountCents: 5001 }]]) await rejectsStatus(() => f.command({ ...base, installments }), 400);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 0); assert.equal((await f.finance.getFinanceDocument(owner, doc.id)).revision, 1);
  const otherDoc = await f.importXml({ xml: makeXml({ installments: '<dup><nDup>001</nDup><dVenc>2026-12-27</dVenc><vDup>50.00</vDup></dup>' }) }, other); assert.equal(otherDoc.status, "draft"); assert.equal(otherDoc.installments[0].amountCents, 5000);
});
test("XML rejection, direction mismatch and changed NF content preserve originals", async f => {
  await rejectsStatus(() => f.importXml({ companyCnpj: recipient }), 400); await rejectsStatus(() => f.importXml({ xml: makeXml({ status: "101" }) }), 400);
  const doc = await f.importXml(); await rejectsStatus(() => f.importXml({ xml: makeXml({ total: "100.02" }) }), 409);
  assert.equal((await f.finance.getFinanceDocument(owner, doc.id)).totalCents, 10001); await rejectsStatus(() => f.finance.getFinanceDocument(other, doc.id), 404);
  await rejectsStatus(() => f.command({ action: "confirm_document", id: doc.id, expectedRevision: 1, installments: doc.installments }, other), 404);
});
test("document CAS race rolls back all proposed installments", async f => {
  const doc = await f.importXml({ direction: "payable", companyCnpj: recipient }), requestId = crypto.randomUUID();
  f.beforeBatch(() => f.sql.prepare("UPDATE finance_documents SET revision=revision+1 WHERE id=?").run(doc.id));
  await rejectsStatus(() => f.command({ action: "confirm_document", requestId, id: doc.id, expectedRevision: 1, installments: doc.installments }), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 0); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_requests WHERE request_id=?").get(requestId).n, 0);
});
test("invoice difference requires explicit acknowledgement and a recorded reason", async f => {
  const doc = await f.importXml({ direction: "payable", companyCnpj: recipient });
  const base = { action: "confirm_document", id: doc.id, expectedRevision: 1, installments: [{ number: "001", dueOn: "2026-12-27", amountCents: 5000 }] };
  await rejectsStatus(() => f.command({ ...base, notes: "Condição negociada" }), 400);
  await rejectsStatus(() => f.command({ ...base, acknowledgeDifference: true }), 400);
  await rejectsStatus(() => f.command({ ...base, acknowledgeDifference: true, notes: "   " }), 400);
  await rejectsStatus(() => f.command({ ...base, acknowledgeDifference: true, notes: "Não permite excesso", installments: [{ number: "001", dueOn: "2026-12-27", amountCents: 10002 }] }), 400);
  assert.equal((await f.finance.getFinanceDocument(owner, doc.id)).status, "draft"); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM finance_titles").get().n, 0);
});
test("acknowledged difference schedules only actual installments and never fabricates payment", async f => {
  const doc = await f.importXml({ direction: "payable", companyCnpj: recipient });
  const input = { action: "confirm_document", requestId: crypto.randomUUID(), id: doc.id, expectedRevision: 1, installments: [{ number: "001", dueOn: "2026-12-27", amountCents: 5000 }], acknowledgeDifference: true, notes: "Demais valores fora deste controle; conferir documento de origem." };
  const saved = (await f.command(input)).document; assert.equal(saved.totalCents, 10001); assert.equal(saved.scheduledCents, 5000); assert.equal(saved.unscheduledCents, 5001); assert.equal(saved.titleCount, 1);
  assert.equal((await f.command(input)).document.titleCount, 1);
  const summary = await f.finance.getFinanceSection(owner, "summary", {}); assert.equal(summary.openCents, 5000); assert.equal(summary.settledCents, 0);
  const event = JSON.parse(f.sql.prepare("SELECT details_json FROM finance_events WHERE entity_id=? AND revision=2").get(doc.id).details_json);
  assert.equal(event.unscheduledCents, 5001); assert.equal(event.acknowledgeDifference, true); assert.equal(event.notes, input.notes);
  assert.equal(JSON.parse(f.sql.prepare("SELECT draft_json FROM finance_documents WHERE id=?").get(doc.id).draft_json).financialReview.unscheduledCents, 5001);
});
test("100 installments use bounded parameters and atomic bulk creation", async f => {
  const doc = await f.importXml({ xml: makeXml({ installments: "", total: "100.00" }), direction: "payable", companyCnpj: recipient });
  const installments = Array.from({ length: 100 }, (_, i) => ({ number: String(i + 1), dueOn: "2026-12-27", amountCents: 100 }));
  const result = await f.command({ action: "confirm_document", id: doc.id, expectedRevision: 1, installments }); assert.equal(result.document.titleCount, 100); assert.ok(f.metrics.maxBatch <= 6); assert.ok(f.metrics.maxBindings <= 25);
});
test("oversize XML and 101 installments reject before writing titles", async f => {
  await rejectsStatus(() => f.importXml({ xml: " ".repeat(1_048_577) + "<a/>" }), 413);
  const doc = await f.importXml({ xml: makeXml({ installments: "" }) });
  await rejectsStatus(() => f.command({ action: "confirm_document", id: doc.id, expectedRevision: 1, installments: Array.from({ length: 101 }, (_, i) => ({ number: String(i), dueOn: "2026-12-27", amountCents: 1 })) }), 400);
});
test("monthly summary uses due date, literal search and bounded pagination", async f => {
  await f.create({ amountCents: 100, dueOn: "2026-12-10", counterpartyName: "Árvore de " + "referencia".repeat(9) });
  await f.create({ amountCents: 200, dueOn: "2026-12-27" }); await f.create({ amountCents: 300, dueOn: "2027-01-10" });
  const summary = await f.finance.getFinanceSection(owner, "summary", { month: "2026-12", asOfDate: "2026-12-15" }); assert.equal(summary.openCents, 300); assert.equal(summary.overdueCents, 100); assert.equal(summary.titleCount, 2);
  const search = await f.finance.getFinanceSection(owner, "titles", { q: "arvore " + "referencia".repeat(9) }); assert.equal(search.total, 1);
  const first = await f.finance.getFinanceSection(owner, "titles", { page: 1, pageSize: 1 }), second = await f.finance.getFinanceSection(owner, "titles", { page: 2, pageSize: 1 }); assert.equal(first.total, 3); assert.notEqual(first.items[0].id, second.items[0].id);
  await rejectsStatus(() => f.finance.getFinanceSection(owner, "titles", { pageSize: 101 }), 400);
});
test("database guards reject invalid direct cents and cross-owner document linkage", async f => {
  const title = await f.create(), doc = await f.importXml({}, other);
  assert.throws(() => f.sql.prepare("UPDATE finance_titles SET amount_cents=1.5 WHERE id=?").run(title.id), /constraint/i);
  assert.throws(() => f.sql.prepare("UPDATE finance_titles SET document_id=? WHERE id=?").run(doc.id, title.id), /constraint/i);
  assert.throws(() => f.sql.prepare("UPDATE finance_titles SET balance_cents=-1 WHERE id=?").run(title.id), /constraint/i);
});

let passed = 0;
for (const { name, run } of tests) { const f = fixture(); try { await run(f); passed++; console.log(`OK ${name}`); } catch (error) { console.error(`FAIL ${name}`); console.error(error); process.exitCode = 1; break; } finally { f.close(); } }
console.log(`${passed}/${tests.length} finance store tests passed`);
