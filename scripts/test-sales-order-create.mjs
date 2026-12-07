import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const owner = "sales-order-owner", other = "sales-order-other", time = "2026-11-11T12:00:00.000Z";
const tests = [], test = (name, run) => tests.push({ name, run });
function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys = ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  let beforeBatch, lostResponse = false;
  const queryRows = [];
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      if (/^\s*(SELECT|WITH)\b/i.test(this.query)) queryRows.push(results.length);
      return { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS value").get().value) } };
    }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  const database = { prepare: query => new Statement(query), async batch(statements) {
    if (beforeBatch) { const hook = beforeBatch; beforeBatch = undefined; hook(); }
    sql.exec("BEGIN TRANSACTION");
    let result;
    try { result = statements.map(statement => statement.execute()); sql.exec("COMMIT"); }
    catch (error) { sql.exec("ROLLBACK"); throw error; }
    if (lostResponse) { lostResponse = false; throw new Error("Simulated lost response after commit"); }
    return result;
  } };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const testModule = { exports: {} }; modules.set(filename, testModule);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, `${resolved}.ts`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, testModule, testModule.exports);
    return testModule.exports;
  }
  const sales = load("lib/sales-store.ts"), money = load("lib/sales-money.ts");
  function product(id, reference, actor = owner) {
    sql.prepare("INSERT INTO products (id, owner_id, reference, name, fabric, sizes, notes, created_at, updated_at) VALUES (?, ?, ?, ?, 'Meia malha', 'P ao GG', 'Peça original', ?, ?)").run(id, actor, reference, `Camiseta ${reference}`, time, time);
  }
  function catalog(id = "catalog-one", actor = owner, items = [{ productId: "p1", colors: [{ color: "Preto", quantity: 12, notes: "Conferir etiqueta" }, { color: "Branco", quantity: 8 }] }, { productId: "p2", colors: [] }]) {
    sql.prepare("INSERT INTO catalogs (id, owner_id, name, client, notes, revision, created_at, updated_at) VALUES (?, ?, 'Seleção teste', 'Nome livre antigo', 'Catálogo original', 1, ?, ?)").run(id, actor, time, time);
    for (let position = 0; position < items.length; position++) {
      const item = items[position];
      sql.prepare("INSERT INTO catalog_items (catalog_id, product_id, position, added_at) VALUES (?, ?, ?, ?)").run(id, item.productId, position, time);
      for (let index = 0; index < item.colors.length; index++) {
        const color = item.colors[index];
        sql.prepare("INSERT INTO catalog_variations (catalog_id, product_id, color_key, color, quantity, notes, position) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, item.productId, color.color.toLocaleLowerCase("pt-BR"), color.color, color.quantity, color.notes || "", index);
      }
    }
    return id;
  }
  product("p1", "A1341"); product("p2", "0042"); product("foreign-product", "A1341", other);
  catalog(); catalog("foreign-catalog", other, [{ productId: "foreign-product", colors: [{ color: "Preto", quantity: 100 }] }]);
  const customer = (actor = owner, name = "Cliente PLN") => sales.createSalesCustomer(actor, { name, document: "001234", contactName: "Comprador", email: "comprador@example.test", paymentTerms: "30 dias", notes: "Contato demonstrativo" });
  async function proposal(overrides = {}, actor = owner) {
    const client = await customer(actor);
    const input = { requestId: crypto.randomUUID(), catalogId: actor === owner ? "catalog-one" : "foreign-catalog", catalogRevision: 1, customerId: client.id, title: "Proposta teste", ...overrides };
    return { doc: await sales.createSalesProposal(actor, input), input, client };
  }
  async function complete(doc) {
    const lines = await sales.getSalesLines(owner, doc.id);
    return sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: lines.items.map(line => ({ id: line.id, color: line.color || "Marinho", quantity: line.quantity ?? 5, unitPriceCents: line.reference === "0042" ? 200 : 100 })) });
  }
  async function approve(doc) {
    doc = await complete(doc);
    doc = await sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "negotiating" });
    return sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "approved" });
  }
  return { sql, sales, money, load, customer, catalog, product, proposal, complete, approve, queryRows, beforeBatch: fn => { beforeBatch = fn; }, loseResponse: () => { lostResponse = true; }, close: () => sql.close() };
}
const rejectsStatus = (run, status) => assert.rejects(run, error => error.status === status);


function orderInput(overrides = {}) {
  return { kind: "order", requestId: crypto.randomUUID(), customerName: "Cliente direto", title: "Pedido pronto",
    lines: [{ productId: "p1", expectedReference: "A1341", color: "Preto", quantity: 3, unitPriceCents: 3145 }], ...overrides };
}
const recordCount = (f, table) => f.sql.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;

test("Manual order saves confirmed with a free client, exact totals and no proposal or receivable", async f => {
  const financeTables = f.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'finance_%' OR name LIKE 'receivable%')").all().map(row => row.name);
  const before = financeTables.map(name => [name, recordCount(f, name)]);
  const doc = await f.sales.createSalesDocument(owner, orderInput({ discountBps: 500, shippingCents: 500, totalCents: 1 }));
  assert.equal(doc.kind, "order"); assert.equal(doc.status, "confirmed"); assert.match(doc.code, /^PD-/);
  assert.equal(doc.customerName, "Cliente direto"); assert.equal(doc.customerId, "");
  assert.equal(doc.sourceProposalId, null); assert.equal(doc.sourceCatalogId, null); assert.equal(doc.validUntil, "");
  assert.equal(doc.totals.subtotalCents, 9435); assert.equal(doc.totals.discountCents, 472); assert.equal(doc.totals.totalCents, 9463);
  assert.equal(recordCount(f, "sales_customers"), 0); assert.equal(recordCount(f, "sales_documents"), 1);
  assert.deepEqual(financeTables.map(name => [name, recordCount(f, name)]), before);
  assert.equal(doc.events.length, 1); assert.equal(doc.events[0].toStatus, "confirmed");
  const rows = await f.sales.getSalesLines(owner, doc.id);
  assert.equal(rows.items[0].reference, "A1341"); assert.equal(rows.items[0].unitPriceCents, 3145);
});

test("Concurrent retries and lost responses never duplicate a direct order", async f => {
  const input = orderInput();
  const [a, b] = await Promise.all([f.sales.createSalesDocument(owner, input), f.sales.createSalesDocument(owner, input)]);
  assert.equal(a.id, b.id); assert.equal(recordCount(f, "sales_documents"), 1);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, { ...input, title: "Changed" }), 409);
  const next = orderInput(); f.loseResponse();
  await assert.rejects(() => f.sales.createSalesDocument(owner, next), /lost response/);
  const recovered = await f.sales.createSalesDocument(owner, next);
  assert.equal(recovered.kind, "order"); assert.equal(recordCount(f, "sales_documents"), 2);
  assert.equal(recordCount(f, "sales_events"), 2);
});

test("Request identities distinguish orders from proposals and preserve legacy proposal retries", async f => {
  const input = orderInput(); const proposalInput = { ...input }; delete proposalInput.kind;
  const proposal = await f.sales.createSalesProposal(owner, proposalInput);
  assert.equal((await f.sales.createSalesDocument(owner, { ...proposalInput, kind: "proposal" })).id, proposal.id);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, input), 409);
  const next = orderInput(); const order = await f.sales.createSalesDocument(owner, next);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, { ...next, kind: "proposal" }), 409);
  assert.equal((await f.sales.createSalesDocument(owner, next)).id, order.id);
  const legacy = await f.proposal();
  assert.equal((await f.sales.createSalesDocument(owner, legacy.input)).id, legacy.doc.id);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, next), 400);
});

test("Incomplete, unsafe and invalid orders produce no partial writes", async f => {
  const line = orderInput().lines[0];
  for (const patch of [{ color: "" }, { quantity: null }, { unitPriceCents: null }, { quantity: 0 }, { quantity: -1 }, { unitPriceCents: -1 }, { unitPriceCents: 31.45 }, { quantity: Number.MAX_SAFE_INTEGER, unitPriceCents: 2 }]) {
    await rejectsStatus(() => f.sales.createSalesDocument(owner, orderInput({ lines: [{ ...line, ...patch }] })), 400);
  }
  for (const kind of ["invoice", null, 3]) await rejectsStatus(() => f.sales.createSalesDocument(owner, orderInput({ kind })), 400);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, orderInput({ lines: [] })), 400);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, orderInput({ customerName: " " })), 400);
  await rejectsStatus(() => f.sales.createSalesDocument(owner, orderInput({ lines: undefined, catalogId: "catalog-one", catalogRevision: 1 })), 400);
  assert.equal(recordCount(f, "sales_documents"), 0); assert.equal(recordCount(f, "sales_lines"), 0); assert.equal(recordCount(f, "sales_requests"), 0);
  const zero = await f.sales.createSalesDocument(owner, orderInput({ lines: [{ ...line, unitPriceCents: 0 }] }));
  assert.equal(zero.totals.totalCents, 0, "An explicitly free unit price is valid, not a missing price");
});

test("Direct orders isolate owners, products and request namespaces", async f => {
  const input = orderInput();
  await rejectsStatus(() => f.sales.createSalesDocument(other, input), 404);
  const doc = await f.sales.createSalesDocument(owner, input);
  await rejectsStatus(() => f.sales.getSalesDocument(other, doc.id), 404);
  const foreign = await f.sales.createSalesDocument(other, { ...input, lines: [{ ...input.lines[0], productId: "foreign-product" }] });
  assert.notEqual(foreign.id, doc.id);
  assert.equal((await f.sales.listSalesDocuments(owner, { kind: "order" })).total, 1);
  assert.equal((await f.sales.listSalesDocuments(other, { kind: "order" })).total, 1);
});

test("Product races roll back orders and snapshots survive later master edits", async f => {
  const input = orderInput();
  f.beforeBatch(() => f.sql.prepare("UPDATE products SET name = 'Concurrent edit' WHERE id = 'p1'").run());
  await rejectsStatus(() => f.sales.createSalesDocument(owner, input), 409);
  assert.equal(recordCount(f, "sales_documents"), 0); assert.equal(recordCount(f, "sales_requests"), 0);
  const doc = await f.sales.createSalesDocument(owner, input);
  f.sql.prepare("UPDATE products SET name = 'Later edit' WHERE id = 'p1'").run();
  assert.equal((await f.sales.getSalesLines(owner, doc.id)).items[0].name, "Concurrent edit");
  f.sql.prepare("DELETE FROM products WHERE id = 'p1'").run();
  assert.equal((await f.sales.createSalesDocument(owner, input)).id, doc.id);
});

test("Existing order edit policy and commercial statuses remain enforced", async f => {
  let doc = await f.sales.createSalesDocument(owner, orderInput());
  const row = (await f.sales.getSalesLines(owner, doc.id)).items[0];
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, lines: [{ id: row.id, quantity: 8 }] }), 409);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, customerName: "Changed" }), 409);
  doc = await f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, deliveryOn: "2027-01-10" });
  assert.equal(doc.deliveryOn, "2027-01-10"); assert.equal(doc.totals.totalCents, 9435);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, deliveryOn: "2027-02-10" }), 409);
  doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "canceled" });
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, deliveryOn: "2027-03-10" }), 409);
});

test("Order CSV template and Brazilian values feed the same validated direct-order contract", async f => {
  const parser = f.load("lib/sales-proposal-import.ts");
  const header = parser.proposalCsvTemplate("order");
  assert.match(header, /^\uFEFFCliente;Título do pedido;/);
  const parsed = parser.parseProposalCsv(header + "Cliente planilha;Pedido novembro;0042;Marinho;1.200;31,45;Conferir\r\n");
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.rows[0].reference, "0042");
  const product = { id: "p2", reference: "0042", colors: "Marinho", updatedAt: time };
  const row = parsed.rows[0], validation = parser.validateProposalRow(row, product, "order");
  assert.deepEqual(validation.errors, []); assert.equal(validation.quantity, 1200); assert.equal(validation.unitPriceCents, 3145);
  const doc = await f.sales.createSalesDocument(owner, orderInput({ customerName: parsed.metadata.customerName, title: parsed.metadata.title, lines: [{ productId: "p2", expectedReference: "0042", color: row.color, quantity: validation.quantity, unitPriceCents: validation.unitPriceCents }] }));
  assert.equal(doc.totals.totalCents, 3774000); assert.equal(doc.customerName, "Cliente planilha");
  const incomplete = { ...row, color: "", quantityText: "", unitPriceText: "" };
  assert.equal(parser.validateProposalRow(incomplete, product, "order").errors.length, 3);
  assert.equal(parser.validateProposalRow(incomplete, product).errors.length, 0);
  const mixed = parser.parseProposalCsv(header + "Loja A;Pedido;0042;Marinho;1;10;\nLoja B;Pedido;0042;Preto;1;10;\n");
  assert.ok(mixed.errors.some(error => error.includes("único cliente")));
});

let failed = 0;
for (const entry of tests) {
  const f = fixture();
  try { await entry.run(f); process.stdout.write(`PASS ${entry.name}\n`); }
  catch (error) { failed++; process.stderr.write(`FAIL ${entry.name}\n${error.stack || error}\n`); }
  finally { f.close(); }
}
process.stdout.write(`\n${tests.length - failed}/${tests.length} direct-order tests passed.\n`);
if (failed) process.exitCode = 1;
