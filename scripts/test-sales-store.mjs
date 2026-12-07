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
const owner = "sales-test-owner", other = "sales-test-other", time = "2026-11-11T12:00:00.000Z";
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
    const module = { exports: {} }; modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, `${resolved}.ts`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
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

test("Additive schema preserves acervo/catalog data and creates explicit snapshot pendencies", async f => {
  const before = f.sql.prepare("SELECT * FROM products ORDER BY id").all();
  const { doc } = await f.proposal();
  assert.equal(doc.kind, "proposal"); assert.equal(doc.status, "draft"); assert.match(doc.code, /^PR-/);
  assert.equal(doc.totals.lineCount, 3); assert.equal(doc.totals.referenceCount, 2); assert.equal(doc.totals.knownQuantity, 20);
  assert.equal(doc.totals.missingQuantityCount, 1); assert.equal(doc.totals.missingPriceCount, 3); assert.equal(doc.totals.missingColorCount, 1);
  assert.equal(doc.totals.totalCents, null); assert.equal(doc.paymentTerms, "30 dias");
  assert.deepEqual(f.sql.prepare("SELECT * FROM products ORDER BY id").all(), before);
  assert.equal(f.sql.prepare("SELECT revision FROM catalogs WHERE id = 'catalog-one'").get().revision, 1);
  const lines = await f.sales.getSalesLines(owner, doc.id);
  assert.equal(lines.items[2].reference, "0042"); assert.equal(lines.items[2].quantity, null); assert.equal(lines.items[2].color, "");
  assert.equal(doc.events.length, 1); assert.equal(doc.events[0].revision, 1);
});

test("Customer CRUD uses archive and revision; snapshots survive master edits and deletions", async f => {
  const { doc, client } = await f.proposal();
  const changed = await f.sales.updateSalesCustomer(owner, client.id, { expectedRevision: client.revision, name: "Nome novo", archived: true });
  assert.equal(changed.archived, true); assert.equal(changed.revision, 2);
  assert.equal((await f.sales.listSalesCustomers(owner)).total, 0);
  assert.equal((await f.sales.listSalesCustomers(owner, { archived: "true" })).total, 1);
  await rejectsStatus(() => f.sales.updateSalesCustomer(owner, client.id, { expectedRevision: 1, phone: "Outro" }), 409);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, { requestId: crypto.randomUUID(), catalogId: "catalog-one", catalogRevision: 1, customerId: client.id, title: "Nova" }), 409);
  f.sql.prepare("UPDATE products SET reference = 'ALTERADA', name = 'Outro nome', fabric = 'Outro tecido', notes = 'Outro texto' WHERE id = 'p1'").run();
  f.sql.prepare("DELETE FROM catalogs WHERE id = 'catalog-one'").run();
  f.sql.prepare("DELETE FROM products WHERE id = 'p1'").run();
  const saved = await f.sales.getSalesDocument(owner, doc.id), lines = await f.sales.getSalesLines(owner, doc.id);
  assert.equal(saved.customerName, "Cliente PLN"); assert.equal(saved.customerSnapshot.name, "Cliente PLN");
  assert.equal(lines.items[0].reference, "A1341"); assert.equal(lines.items[0].fabric, "Meia malha");
  assert.equal(lines.items[0].notes, "Conferir etiqueta"); assert.equal(saved.totals.lineCount, 3);
});

test("Every customer/document/line/source operation is owner isolated", async f => {
  const own = await f.proposal(), foreign = await f.proposal({}, other);
  assert.equal((await f.sales.listSalesDocuments(owner)).total, 1); assert.equal((await f.sales.listSalesDocuments(other)).items[0].id, foreign.doc.id);
  await rejectsStatus(() => f.sales.getSalesCustomer(other, own.client.id), 404);
  await rejectsStatus(() => f.sales.updateSalesCustomer(other, own.client.id, { expectedRevision: 1, name: "Attack" }), 404);
  await rejectsStatus(() => f.sales.getSalesDocument(other, own.doc.id), 404);
  await rejectsStatus(() => f.sales.getSalesLines(other, own.doc.id), 404);
  await rejectsStatus(() => f.sales.updateSalesDocument(other, own.doc.id, { expectedRevision: 1, title: "Attack" }), 404);
  await rejectsStatus(() => f.sales.changeSalesStatus(other, own.doc.id, { expectedRevision: 1, status: "canceled" }), 404);
  await rejectsStatus(() => f.sales.convertSalesProposal(other, own.doc.id, { expectedRevision: 1 }), 404);
  const attack = { ...own.input, requestId: crypto.randomUUID(), customerId: foreign.client.id };
  await rejectsStatus(() => f.sales.createSalesProposal(owner, attack), 404);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, { ...attack, customerId: own.client.id, catalogId: "foreign-catalog" }), 404);
  const foreignLine = (await f.sales.getSalesLines(other, foreign.doc.id)).items[0];
  await rejectsStatus(() => f.sales.updateSalesLines(owner, own.doc.id, { expectedRevision: 1, lines: [{ id: foreignLine.id, quantity: 50 }] }), 404);
});

test("Create identity handles retries, concurrent submissions and changed payloads", async f => {
  const client = await f.customer(), input = { requestId: crypto.randomUUID(), catalogId: "catalog-one", catalogRevision: 1, customerId: client.id, title: "Uma proposta" };
  const both = await Promise.all([f.sales.createSalesProposal(owner, input), f.sales.createSalesProposal(owner, input)]);
  assert.equal(both[0].id, both[1].id);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents").get().count, 1);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, { ...input, title: "Outro conteúdo" }), 409);
  f.sql.prepare("DELETE FROM catalogs WHERE id = 'catalog-one'").run();
  assert.equal((await f.sales.createSalesProposal(owner, input)).id, both[0].id, "Retry doesn't need its source to still exist");
});

test("A lost create response can be recovered without creating another document", async f => {
  const client = await f.customer(), input = { requestId: crypto.randomUUID(), catalogId: "catalog-one", catalogRevision: 1, customerId: client.id, title: "Retomar" };
  f.loseResponse(); await assert.rejects(() => f.sales.createSalesProposal(owner, input), /lost response/);
  const result = await f.sales.createSalesProposal(owner, input);
  assert.equal(result.totals.lineCount, 3);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents").get().count, 1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_events").get().count, 1);
});

test("Source revision, customer and live product races roll back the whole create", async f => {
  const client = await f.customer(), input = { requestId: crypto.randomUUID(), catalogId: "catalog-one", catalogRevision: 1, customerId: client.id, title: "Corrida" };
  f.beforeBatch(() => f.sql.prepare("UPDATE catalogs SET revision = 2 WHERE id = 'catalog-one'").run());
  await rejectsStatus(() => f.sales.createSalesProposal(owner, input), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_requests").get().count, 0);
  input.catalogRevision = 2;
  f.beforeBatch(() => f.sql.prepare("UPDATE products SET name = 'Corrida sem mudar timestamp' WHERE id = 'p1'").run());
  await rejectsStatus(() => f.sales.createSalesProposal(owner, input), 409);
  f.beforeBatch(() => f.sql.prepare("UPDATE sales_customers SET archived = 1, revision = revision + 1 WHERE id = ?").run(client.id));
  await rejectsStatus(() => f.sales.createSalesProposal(owner, input), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents").get().count, 0);
});

test("Optimistic metadata and customer updates never silently overwrite concurrent changes", async f => {
  const { doc, client } = await f.proposal();
  const results = await Promise.allSettled([f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, title: "A" }), f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, title: "B" })]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.status, 409);
  const saved = await f.sales.getSalesDocument(owner, doc.id); assert.equal(saved.revision, 2); assert.equal(saved.events.length, 2);
  f.beforeBatch(() => f.sql.prepare("UPDATE sales_documents SET revision = revision + 1, title = 'Salvo por outra aba' WHERE id = ?").run(doc.id));
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 2, title: "Tentativa velha" }), 409);
  assert.equal((await f.sales.getSalesDocument(owner, doc.id)).title, "Salvo por outra aba");
  f.beforeBatch(() => f.sql.prepare("UPDATE sales_customers SET revision = revision + 1, name = 'Outro nome' WHERE id = ?").run(client.id));
  await rejectsStatus(() => f.sales.updateSalesCustomer(owner, client.id, { expectedRevision: 1, name: "Tentativa velha" }), 409);
  assert.equal((await f.sales.getSalesCustomer(owner, client.id)).name, "Outro nome");
});

test("Prices, quantities, color and terms are authoritative with exact discounts and freight", async f => {
  let { doc } = await f.proposal();
  doc = await f.complete(doc);
  assert.equal(doc.totals.subtotalCents, 3000);
  doc = await f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, discountBps: 500, shippingCents: 250, totalCents: 1 });
  assert.equal(doc.totals.discountCents, 150); assert.equal(doc.totals.totalCents, 3100);
  const lines = await f.sales.getSalesLines(owner, doc.id);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: [{ id: lines.items[0].id, quantity: Number.MAX_SAFE_INTEGER, unitPriceCents: 2 }] }), 400);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, discountBps: 10001 }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: [{ id: lines.items[0].id, unitPriceCents: 10.5 }] }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: [{ id: lines.items[0].id, color: " branco " }] }), 400);
  assert.equal((await f.sales.getSalesDocument(owner, doc.id)).revision, doc.revision);
  doc = await f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, priceScope: { reference: "A1341", unitPriceCents: 250 } });
  assert.equal(doc.totals.subtotalCents, 6000); assert.equal(doc.totals.totalCents, 5950);
  const after = await f.sales.getSalesLines(owner, doc.id); assert.equal(after.items[2].unitPriceCents, 200);
  assert.equal(after.items[0].notes, "Conferir etiqueta", "Financial updates must preserve untouched commercial notes");
  doc = await f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: [{ id: after.items[0].id, notes: "Nova observação" }] });
  assert.equal((await f.sales.getSalesLines(owner, doc.id)).items[0].notes, "Nova observação");
  assert.equal(doc.totals.totalCents, 5950);
});

test("Readiness and expiry gate negotiation/approval; negotiating edits cannot introduce missing data", async f => {
  let { doc } = await f.proposal({ validUntil: "2020-01-01" });
  await rejectsStatus(() => f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "negotiating" }), 400);
  doc = await f.complete(doc); doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "negotiating" });
  await rejectsStatus(() => f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "approved" }), 409);
  const line = (await f.sales.getSalesLines(owner, doc.id)).items[0];
  for (const patch of [{ unitPriceCents: null }, { quantity: null }, { color: "" }]) await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: [{ id: line.id, ...patch }] }), 400);
  doc = await f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, validUntil: "2099-12-31" });
  doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "approved" });
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, title: "Editar aprovada" }), 409);
  await rejectsStatus(() => f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "draft" }), 409);
});

test("Conversion is atomic, idempotent and independent of source changes; orders cannot be repriced", async f => {
  let { doc } = await f.proposal(); doc = await f.approve(doc);
  const both = await Promise.all([f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision }), f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision })]);
  assert.equal(both[0].id, both[1].id); let order = both[0];
  assert.equal(order.kind, "order"); assert.equal(order.status, "confirmed"); assert.equal(order.sourceProposalId, doc.id);
  assert.equal(order.totals.totalCents, 3000); assert.equal(order.events.length, 1);
  const proposal = await f.sales.getSalesDocument(owner, doc.id);
  assert.equal(proposal.convertedOrderId, order.id); assert.equal(proposal.revision, doc.revision + 1);
  assert.equal((await f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: 1 })).id, order.id);
  await rejectsStatus(() => f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: proposal.revision, status: "canceled" }), 409);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, order.id, { expectedRevision: order.revision, priceScope: { all: true, unitPriceCents: 0 } }), 409);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, order.id, { expectedRevision: order.revision, shippingCents: 0 }), 409);
  for (const status of ["in_production", "ready", "delivered"]) order = await f.sales.changeSalesStatus(owner, order.id, { expectedRevision: order.revision, status });
  assert.equal(order.events.length, 4);
  await rejectsStatus(() => f.sales.changeSalesStatus(owner, order.id, { expectedRevision: order.revision, status: "canceled" }), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents WHERE kind = 'order'").get().count, 1);
});

test("Lost conversion response resolves to the already committed order", async f => {
  const { doc: initial } = await f.proposal(), doc = await f.approve(initial);
  f.loseResponse(); await assert.rejects(() => f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision }), /lost response/);
  const order = await f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision });
  assert.equal(order.kind, "order"); assert.equal(order.totals.totalCents, 3000);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents WHERE kind = 'order'").get().count, 1);
});

test("Open-order scheduling changes dates only and terminal orders stay immutable", async f => {
  const { doc: initial } = await f.proposal(), proposal = await f.approve(initial);
  let order = await f.sales.convertSalesProposal(owner, proposal.id, { expectedRevision: proposal.revision });
  const before = structuredClone(order.totals), customer = structuredClone(order.customerSnapshot);
  order = await f.sales.updateSalesDocument(owner, order.id, { expectedRevision: order.revision, followUpOn: "2099-01-10", deliveryOn: "2099-02-01" });
  assert.equal(order.followUpOn, "2099-01-10"); assert.equal(order.deliveryOn, "2099-02-01");
  assert.equal(order.events[0].label, "Agenda do pedido atualizada."); assert.deepEqual(order.totals, before); assert.deepEqual(order.customerSnapshot, customer);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, order.id, { expectedRevision: order.revision, deliveryOn: "2099-03-01", discountBps: 500 }), 409);
  assert.equal((await f.sales.getSalesDocument(owner, order.id)).deliveryOn, "2099-02-01");
  order = await f.sales.changeSalesStatus(owner, order.id, { expectedRevision: order.revision, status: "canceled" });
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, order.id, { expectedRevision: order.revision, deliveryOn: "2099-04-01" }), 409);
});

test("Line pagination supports searches, missing-field filters and revision consistency", async f => {
  let { doc } = await f.proposal();
  const missing = await f.sales.getSalesLines(owner, doc.id, { pending: "true", q: "0042", pageSize: "1", revision: "1" });
  assert.equal(missing.total, 1); assert.equal(missing.items[0].reference, "0042");
  const noMatches = await f.sales.getSalesLines(owner, doc.id, { q: "%" }); assert.equal(noMatches.total, 0);
  doc = await f.complete(doc);
  assert.equal((await f.sales.getSalesLines(owner, doc.id, { pending: "true" })).total, 0);
  assert.equal((await f.sales.getSalesLines(owner, doc.id, { q: "branco" })).total, 1);
  await rejectsStatus(() => f.sales.getSalesLines(owner, doc.id, { revision: "1" }), 409);
  await rejectsStatus(() => f.sales.getSalesLines(owner, doc.id, { pageSize: "101" }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, lines: Array.from({ length: 101 }, () => ({ id: "any", quantity: 1 })) }), 400);
});

test("Dashboard isolates owners, excludes partial amounts and avoids duplicate follow-ups after conversion", async f => {
  const today = f.money.salesToday();
  let { doc } = await f.proposal({ followUpOn: today }); doc = await f.approve(doc);
  const order = await f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision });
  await f.proposal({ followUpOn: today, validUntil: "2020-01-01" }); await f.proposal({}, other);
  const dashboard = await f.sales.getSalesDashboard(owner);
  assert.equal(dashboard.followUpsDue, 2); assert.equal(dashboard.openOrders, 1); assert.equal(dashboard.openOrdersCents, 3000);
  assert.equal(dashboard.draftProposals, 1); assert.equal(dashboard.expiredProposals, 1); assert.equal(dashboard.negotiatingCents, 0);
  assert.ok(dashboard.followUps.some(item => item.id === order.id)); assert.ok(dashboard.followUps.every(item => item.id !== doc.id));
  assert.equal(dashboard.recentDocuments.length, 3);
});

test("200 references and 10,000 variations are copied, priced and converted without truncation", async f => {
  const items = [];
  f.sql.exec("BEGIN TRANSACTION");
  for (let index = 0; index < 200; index++) {
    const id = `capacity-${index}`, reference = `QA${String(index).padStart(3, "0")}`; f.product(id, reference);
    items.push({ productId: id, colors: Array.from({ length: 50 }, (_, color) => ({ color: `Cor ${color}`, quantity: 2 })) });
  }
  f.catalog("capacity-catalog", owner, items); f.sql.exec("COMMIT");
  let { doc } = await f.proposal({ catalogId: "capacity-catalog" });
  assert.equal(doc.totals.lineCount, 10_000); assert.equal(doc.totals.referenceCount, 200); assert.equal(doc.totals.knownQuantity, 20_000);
  const last = await f.sales.getSalesLines(owner, doc.id, { page: 100, pageSize: 100, revision: doc.revision });
  assert.equal(last.items.length, 100); assert.equal(last.items.at(-1).reference, "QA199"); assert.equal(last.items.at(-1).color, "Cor 49");
  doc = await f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, priceScope: { all: true, unitPriceCents: 123 } });
  assert.equal(doc.totals.totalCents, 2_460_000); assert.equal(doc.totals.missingPriceCount, 0);
  doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "negotiating" });
  doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: doc.revision, status: "approved" });
  const order = await f.sales.convertSalesProposal(owner, doc.id, { expectedRevision: doc.revision });
  assert.equal(order.totals.lineCount, 10_000); assert.equal(order.totals.totalCents, 2_460_000);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_lines WHERE document_id = ?").get(order.id).count, 10_000);
});

test("Missing-variation references remain explicit beyond 10,000 actual variations", async f => {
  const colors = Array.from({ length: 10_000 }, (_, index) => ({ color: `Cor ${index}`, quantity: 1 }));
  f.catalog("missing-capacity", owner, [{ productId: "p1", colors }, { productId: "p2", colors: [] }]);
  const { doc } = await f.proposal({ catalogId: "missing-capacity" });
  assert.equal(doc.totals.lineCount, 10_001); assert.equal(doc.totals.missingColorCount, 1); assert.equal(doc.totals.knownQuantity, 10_000);
  const last = await f.sales.getSalesLines(owner, doc.id, { page: 101, pageSize: 100 });
  assert.equal(last.items[0].reference, "0042"); assert.equal(last.items[0].quantity, null);
});

test("Routes require an authenticated owner and reject cross-origin mutations", async f => {
  const previous = process.env.NODE_ENV; process.env.NODE_ENV = "production";
  try {
    const route = f.load("app/api/sales/customers/route.ts");
    const anonymous = await route.GET(new Request("https://pln.example/api/sales/customers")); assert.equal(anonymous.status, 401);
    const crossOrigin = await route.POST(new Request("https://pln.example/api/sales/customers", { method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": owner, origin: "https://evil.example" }, body: JSON.stringify({ name: "Attack" }) }));
    assert.equal(crossOrigin.status, 403);
    const valid = await route.POST(new Request("https://pln.example/api/sales/customers", { method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": owner, origin: "https://pln.example" }, body: JSON.stringify({ name: "Rota válida" }) }));
    assert.equal(valid.status, 201); assert.match(valid.headers.get("cache-control"), /private/);
  } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
});

const directInput = (overrides = {}) => ({ requestId: crypto.randomUUID(), customerName: "Atendimento sem cadastro", lines: [
  { productId: "p1", expectedReference: "A1341", expectedProductUpdatedAt: time, color: "Preto", quantity: 12, unitPriceCents: 3590 },
  { productId: "p2", color: "Branco", quantity: 8, unitPriceCents: 2500 },
], ...overrides });

test("Direct proposals persist free client names, prices and snapshots without creating customers or catalogs", async f => {
  const beforeCatalogs = f.sql.prepare("SELECT COUNT(*) AS n FROM catalogs").get().n;
  const input = directInput({ discountBps: 500, shippingCents: 2500, paymentTerms: "30/60 dias" });
  const doc = await f.sales.createSalesProposal(owner, input);
  assert.equal(doc.customerName, "Atendimento sem cadastro"); assert.equal(doc.customerId, "");
  assert.equal(doc.customerSnapshot.name, doc.customerName); assert.equal(doc.customerSnapshot.email, "");
  assert.equal(doc.title, "Atendimento · Atendimento sem cadastro"); assert.equal(doc.sourceCatalogId, null); assert.equal(doc.sourceCatalogName, "");
  assert.equal(doc.totals.subtotalCents, 63080); assert.equal(doc.totals.totalCents, 62426); assert.equal(doc.totals.knownQuantity, 20);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_customers").get().n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM catalogs").get().n, beforeCatalogs);
  const lines = (await f.sales.getSalesLines(owner, doc.id)).items;
  assert.equal(lines[0].name, "Camiseta A1341"); assert.equal(lines[0].fabric, "Meia malha"); assert.equal(lines[0].unitPriceCents, 3590);
  f.sql.prepare("DELETE FROM products WHERE id = 'p1'").run();
  const replay = await f.sales.createSalesProposal(owner, input); assert.equal(replay.id, doc.id);
  assert.equal((await f.sales.getSalesLines(owner, doc.id)).items[0].name, "Camiseta A1341");
  const maxName = "N".repeat(200), long = await f.sales.createSalesProposal(owner, directInput({ customerName: maxName, lines: [{ productId: "p2", color: "Marinho" }] }));
  assert.equal(long.customerName, maxName); assert.equal(long.title.length, 200);
});

test("Direct client links are optional and name edits detach snapshots without changing CRM", async f => {
  const client = await f.customer(), input = directInput({ customerId: client.id, customerName: client.name });
  let doc = await f.sales.createSalesProposal(owner, input);
  assert.equal(doc.customerId, client.id); assert.equal(doc.paymentTerms, "30 dias"); assert.equal(doc.customerSnapshot.email, client.email);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, { ...input, requestId: crypto.randomUUID(), customerName: "Nome de outra loja" }), 400);
  doc = await f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: 1, customerName: "Outra loja, sem cadastro" });
  assert.equal(doc.customerId, ""); assert.equal(doc.customerName, "Outra loja, sem cadastro"); assert.equal(doc.customerSnapshot.name, doc.customerName);
  assert.equal(doc.customerSnapshot.email, ""); assert.equal(doc.customerSnapshot.document, "");
  assert.equal((await f.sales.getSalesCustomer(owner, client.id)).name, client.name);
  assert.equal((await f.sales.listSalesCustomers(owner)).total, 1);
  await rejectsStatus(() => f.sales.updateSalesDocument(owner, doc.id, { expectedRevision: doc.revision, customerName: "  " }), 400);
});

test("Direct drafts distinguish omitted prices and quantities from explicit zero prices", async f => {
  const doc = await f.sales.createSalesProposal(owner, directInput({ lines: [
    { productId: "p1", color: "Preto", quantity: 2, unitPriceCents: 0 },
    { productId: "p2" },
  ] }));
  const items = (await f.sales.getSalesLines(owner, doc.id)).items;
  assert.equal(items[0].unitPriceCents, 0); assert.equal(items[1].quantity, null); assert.equal(items[1].unitPriceCents, null);
  assert.equal(doc.totals.totalCents, null); assert.equal(doc.totals.missingPriceCount, 1); assert.equal(doc.totals.missingQuantityCount, 1);
  for (const fields of [{ quantity: 0 }, { quantity: 1.5 }, { quantity: -1 }, { unitPriceCents: 1.1 }, { unitPriceCents: -1 }]) {
    await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [{ productId: "p1", color: "Preto", ...fields }] })), 400);
  }
  for (const duplicate of [" preto  ", "", "  "]) {
    const firstColor = duplicate.trim() ? "Preto" : "";
    await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [{ productId: "p1", color: firstColor }, { productId: "p1", color: duplicate }] })), 400);
  }
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [] })), 400);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ customerName: "" })), 400);
});

test("Direct create validates master revisions and ownership and rolls source races back", async f => {
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [{ productId: "foreign-product", color: "Preto" }] })), 404);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [{ productId: "p1", expectedReference: "ERRADA", color: "Preto" }] })), 409);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines: [{ productId: "p1", expectedProductUpdatedAt: "old", color: "Preto" }] })), 409);
  const input = directInput();
  f.beforeBatch(() => f.sql.prepare("UPDATE products SET name = 'Outra peça' WHERE id = 'p1'").run());
  await rejectsStatus(() => f.sales.createSalesProposal(owner, input), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_documents").get().n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_requests").get().n, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_customers").get().n, 0);
});

test("Direct create retries and lost responses never duplicate an atendimento", async f => {
  const input = directInput(); f.loseResponse();
  await assert.rejects(() => f.sales.createSalesProposal(owner, input), /lost response/);
  const [a, b] = await Promise.all([f.sales.createSalesProposal(owner, input), f.sales.createSalesProposal(owner, input)]);
  assert.equal(a.id, b.id);
  await rejectsStatus(() => f.sales.createSalesProposal(owner, { ...input, customerName: "Cliente diferente" }), 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_documents").get().n, 1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM sales_lines").get().n, 2);
});

test("Inline product photos and colors are owner-scoped and hidden for stale or missing product identities", async f => {
  const photo = (id, actor, productId, view) => f.sql.prepare("INSERT INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/jpeg', 123, ?, ?, ?)").run(id, actor, productId, `${id}.jpg`, view, id, id, time);
  photo("back-photo", owner, "p1", "costas"); photo("front-photo", owner, "p1", "frente");
  photo("foreign-photo", other, "foreign-product", "frente");
  // Even an inconsistent photo row cannot cross the media ownership boundary.
  photo("foreign-owner-on-own-product", other, "p1", "frente");
  f.sql.prepare("UPDATE products SET colors = 'PRETO; BRANCO' WHERE id = 'p1'").run();
  const doc = await f.sales.createSalesProposal(owner, directInput());
  let line = (await f.sales.getSalesLines(owner, doc.id)).items[0];
  assert.equal(line.coverUrl, "/api/photos/front-photo"); assert.equal(line.availableColors, "PRETO; BRANCO");
  f.sql.prepare("UPDATE products SET reference = 'RENOMEADA' WHERE id = 'p1'").run();
  line = (await f.sales.getSalesLines(owner, doc.id)).items[0]; assert.equal(line.coverUrl, null); assert.equal(line.availableColors, ""); assert.equal(line.reference, "A1341");
  f.sql.prepare("UPDATE products SET reference = 'A1341', name = 'Nome revisado' WHERE id = 'p1'").run();
  line = (await f.sales.getSalesLines(owner, doc.id)).items[0]; assert.equal(line.coverUrl, null);
  f.sql.prepare("DELETE FROM products WHERE id = 'p1'").run();
  line = (await f.sales.getSalesLines(owner, doc.id)).items[0]; assert.equal(line.coverUrl, null); assert.equal(line.unitPriceCents, 3590);
  await rejectsStatus(() => f.sales.getSalesLines(other, doc.id), 404);
});

test("Combined line edits, additions and removals update totals and snapshots in one revision", async f => {
  let doc = await f.sales.createSalesProposal(owner, directInput());
  const original = (await f.sales.getSalesLines(owner, doc.id)).items;
  doc = await f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision,
    lines: [{ id: original[0].id, quantity: 20, unitPriceCents: 3000 }],
    removeIds: [original[1].id],
    addLines: [{ productId: "p1", expectedReference: "A1341", color: "Branco", quantity: 10, unitPriceCents: 3500, notes: "Separar por cor" }],
  });
  assert.equal(doc.revision, 2); assert.equal(doc.events.length, 2); assert.equal(doc.totals.totalCents, 95000); assert.equal(doc.totals.knownQuantity, 30); assert.equal(doc.totals.referenceCount, 1);
  const after = (await f.sales.getSalesLines(owner, doc.id)).items;
  assert.equal(after.length, 2); assert.equal(after[0].id, original[0].id); assert.notEqual(after[1].id, original[1].id);
  assert.equal(after[1].reference, "A1341"); assert.equal(after[1].notes, "Separar por cor"); assert.ok(after[1].position > after[0].position);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 2, lines: [{ id: after[0].id, quantity: 2 }], removeIds: [after[0].id] }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 2, removeIds: after.map(line => line.id) }), 400);
  assert.equal((await f.sales.getSalesDocument(owner, doc.id)).revision, 2);
});

test("Line additions validate colors, owner, sources, negotiation readiness and combined operation limits", async f => {
  let doc = await f.sales.createSalesProposal(owner, directInput());
  const line = (await f.sales.getSalesLines(owner, doc.id)).items[0];
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, addLines: [{ productId: "p1", color: " preto " }] }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, addLines: [{ productId: "foreign-product", color: "Azul" }] }), 404);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, lines: [{ id: line.id, quantity: 1 }], addLines: Array.from({ length: 100 }, (_, i) => ({ productId: "p1", color: `Cor ${i}` })) }), 400);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, priceScope: { all: true, unitPriceCents: 100 }, addLines: [] }), 400);
  doc = await f.sales.changeSalesStatus(owner, doc.id, { expectedRevision: 1, status: "negotiating" });
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, addLines: [{ productId: "p1", color: "Azul" }] }), 400);
  doc = await f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, addLines: [{ productId: "p1", color: "Azul", quantity: 2, unitPriceCents: 100 }] });
  assert.equal(doc.status, "negotiating"); assert.equal(doc.totals.totalCents, 63280);
  f.beforeBatch(() => f.sql.prepare("UPDATE products SET fabric = 'Novo tecido' WHERE id = 'p1'").run());
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: doc.revision, addLines: [{ productId: "p1", color: "Vermelho", quantity: 2, unitPriceCents: 100 }] }), 409);
  assert.equal((await f.sales.getSalesDocument(owner, doc.id)).revision, doc.revision);
});

test("Concurrent or lost-response line mutations cannot duplicate additions or partially remove items", async f => {
  let doc = await f.sales.createSalesProposal(owner, directInput());
  const input = { expectedRevision: 1, addLines: [{ productId: "p1", color: "Azul", quantity: 1, unitPriceCents: 100 }] };
  const both = await Promise.allSettled([f.sales.updateSalesLines(owner, doc.id, input), f.sales.updateSalesLines(owner, doc.id, input)]);
  assert.equal(both.filter(result => result.status === "fulfilled").length, 1); assert.equal(both.find(result => result.status === "rejected").reason.status, 409);
  doc = await f.sales.getSalesDocument(owner, doc.id); assert.equal(doc.totals.lineCount, 3);
  const lines = (await f.sales.getSalesLines(owner, doc.id)).items;
  const mutation = { expectedRevision: doc.revision, removeIds: [lines[0].id], addLines: [{ productId: "p2", color: "Marinho", quantity: 2, unitPriceCents: 200 }] };
  f.loseResponse(); await assert.rejects(() => f.sales.updateSalesLines(owner, doc.id, mutation), /lost response/);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, mutation), 409);
  const saved = await f.sales.getSalesDocument(owner, doc.id), after = (await f.sales.getSalesLines(owner, doc.id)).items;
  assert.equal(saved.revision, 3); assert.equal(after.length, 3); assert.equal(after.filter(line => line.color === "Marinho").length, 1); assert.ok(!after.some(line => line.id === lines[0].id));
});

test("Direct selection enforces the 200-reference boundary without truncating additions", async f => {
  const lines = [];
  for (let i = 0; i < 201; i++) { const id = `direct-capacity-${i}`; f.product(id, `DC${String(i).padStart(3, "0")}`); lines.push({ productId: id, color: "Preto", quantity: 1, unitPriceCents: 100 }); }
  await rejectsStatus(() => f.sales.createSalesProposal(owner, directInput({ lines })), 400);
  const doc = await f.sales.createSalesProposal(owner, directInput({ lines: lines.slice(0, 200) }));
  assert.equal(doc.totals.referenceCount, 200); assert.equal(doc.totals.lineCount, 200);
  await rejectsStatus(() => f.sales.updateSalesLines(owner, doc.id, { expectedRevision: 1, addLines: [lines[200]] }), 400);
  assert.equal((await f.sales.getSalesDocument(owner, doc.id)).revision, 1);
});

test("Direct proposal routes enforce authentication and same-origin mutation checks", async f => {
  const previous = process.env.NODE_ENV; process.env.NODE_ENV = "production";
  try {
    const route = f.load("app/api/sales/documents/route.ts"), input = directInput();
    const anonymous = await route.POST(new Request("https://pln.example/api/sales/documents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
    assert.equal(anonymous.status, 401);
    const crossOrigin = await route.POST(new Request("https://pln.example/api/sales/documents", { method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": owner, origin: "https://evil.example" }, body: JSON.stringify(input) }));
    assert.equal(crossOrigin.status, 403);
    const response = await route.POST(new Request("https://pln.example/api/sales/documents", { method: "POST", headers: { "content-type": "application/json", "oai-authenticated-user-id": owner, origin: "https://pln.example" }, body: JSON.stringify(input) }));
    assert.equal(response.status, 201); const doc = await response.json(); assert.equal(doc.customerId, "");
    const linesRoute = f.load("app/api/sales/documents/[id]/lines/route.ts");
    const foreign = await linesRoute.PATCH(new Request(`https://pln.example/api/sales/documents/${doc.id}/lines`, { method: "PATCH", headers: { "content-type": "application/json", "oai-authenticated-user-id": other, origin: "https://pln.example" }, body: JSON.stringify({ expectedRevision: 1, addLines: [{ productId: "foreign-product", color: "Preto" }] }) }), { params: Promise.resolve({ id: doc.id }) });
    assert.equal(foreign.status, 404);
  } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
});

test("Proposal HTTP creation accepts 10,000 imported variations beyond 2 MB and keeps a bounded request limit", async f => {
  const { SALES_PROPOSAL_MAX_BODY_BYTES } = f.load("lib/sales-types.ts"), route = f.load("app/api/sales/documents/route.ts");
  const lines = [];
  for (let productIndex = 0; productIndex < 200; productIndex++) {
    const id = crypto.randomUUID(), reference = `IMP${String(productIndex).padStart(3, "0")}`;
    f.product(id, reference);
    for (let colorIndex = 0; colorIndex < 50; colorIndex++) lines.push({ productId: id, expectedReference: reference, expectedProductUpdatedAt: time, color: `Cor ${colorIndex}`, quantity: 120, unitPriceCents: 3590, notes: "Importada por planilha" });
  }
  const body = JSON.stringify({ requestId: crypto.randomUUID(), customerName: "Cliente importado", title: "Importação de 10.000 variações", lines });
  assert.ok(Buffer.byteLength(body) > 2_000_000);
  const headers = { "content-type": "application/json", "oai-authenticated-user-id": owner, origin: "https://pln.example" };
  const response = await route.POST(new Request("https://pln.example/api/sales/documents", { method: "POST", headers, body }));
  assert.equal(response.status, 201);
  const doc = await response.json();
  assert.equal(doc.totals.lineCount, 10000); assert.equal(doc.totals.referenceCount, 200);
  assert.equal(doc.totals.knownQuantity, 1_200_000); assert.equal(doc.totals.totalCents, 4_308_000_000);
  const rejected = await route.POST(new Request("https://pln.example/api/sales/documents", { method: "POST", headers: { ...headers, "content-length": String(SALES_PROPOSAL_MAX_BODY_BYTES + 1) }, body: "{}" }));
  assert.equal(rejected.status, 413);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents").get().count, 1);
});

test("Long multibyte searches remain literal across references, customers, documents and lines", async f => {
  const term = "Coleção %_\\ com preço especial ÁRVORE ".repeat(3).trim();
  assert.ok(new TextEncoder().encode(term).length > 50);
  const query = term.replace(/[A-Z]/g, letter => letter.toLowerCase());
  f.sql.prepare("UPDATE products SET name = ? WHERE id = 'p1'").run(`Produto ${term}`);
  f.sql.prepare("UPDATE products SET name = ? WHERE id = 'p2'").run(`Produto ${term.replaceAll('%_\\', 'XXX')}`);
  const { doc, client } = await f.proposal({ title: `Proposta ${term}` });
  await f.sales.updateSalesCustomer(owner, client.id, { expectedRevision: client.revision, name: `Cliente ${term}` });
  const products = await f.load("lib/catalog-store.ts").searchProducts(owner, { q: query });
  assert.deepEqual(products.products.map(product => product.id), ["p1"]);
  assert.equal((await f.sales.listSalesCustomers(owner, { q: query })).total, 1);
  assert.equal((await f.sales.listSalesDocuments(owner, { q: query })).total, 1);
  const lines = await f.sales.getSalesLines(owner, doc.id, { q: query });
  assert.equal(lines.total, 2);
  assert.ok(lines.items.every(line => line.productId === "p1"));
  assert.equal((await f.sales.listSalesDocuments(other, { q: query })).total, 0);
});

test("Dashboard aggregates a growing history in SQL with bounded returned rows and exact status totals", async f => {
  const { doc } = await f.proposal();
  const template = { ...f.sql.prepare("SELECT * FROM sales_documents WHERE id = ?").get(doc.id) };
  const columns = Object.keys(template);
  const insert = f.sql.prepare(`INSERT INTO sales_documents (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`);
  const today = f.money.salesToday();
  const groups = { proposal: ["draft", "negotiating", "approved", "declined", "canceled"], order: ["confirmed", "in_production", "ready", "delivered", "canceled"] };
  f.sql.exec("BEGIN TRANSACTION");
  for (const [kind, statuses] of Object.entries(groups)) for (const status of statuses) for (let i = 1; i <= 100; i++) {
    const id = `aggregate-${kind}-${status}-${i}`;
    const row = { ...template, id, code: id, kind, status, valid_until: "2020-01-01", follow_up_on: today,
      totals_json: JSON.stringify({ ...doc.totals, totalCents: i * 17 }) };
    insert.run(...columns.map(column => row[column]));
  }
  f.sql.exec("COMMIT");
  await f.proposal({}, other);
  f.queryRows.length = 0;
  const dashboard = await f.sales.getSalesDashboard(owner);
  assert.equal(dashboard.activeCustomers, 1);
  assert.equal(dashboard.draftProposals, 101);
  assert.equal(dashboard.negotiatingProposals, 100);
  assert.equal(dashboard.approvedProposals, 100);
  assert.equal(dashboard.expiredProposals, 200);
  assert.equal(dashboard.followUpsDue, 600);
  assert.equal(dashboard.negotiatingCents, 85_850);
  assert.equal(dashboard.openOrders, 300);
  assert.equal(dashboard.openOrdersCents, 257_550);
  assert.ok(dashboard.ordersByStatus.every(group => group.count === 100 && group.totalCents === 85_850));
  assert.equal(dashboard.followUps.length, 8);
  assert.equal(dashboard.recentDocuments.length, 8);
  assert.ok(f.queryRows.every(count => count <= 10), `Dashboard returned an unbounded history: ${f.queryRows}`);
});

test("Dashboard refuses invalid cents and unsafe grouped sums without rounding", async f => {
  const { doc } = await f.proposal();
  const update = cents => f.sql.prepare("UPDATE sales_documents SET status = 'negotiating', totals_json = ? WHERE id = ?")
    .run(JSON.stringify({ ...doc.totals, totalCents: cents }), doc.id);
  for (const invalid of [-1, 1.5, "100", true, Number.MAX_SAFE_INTEGER + 1]) {
    update(invalid);
    await rejectsStatus(() => f.sales.getSalesDashboard(owner), 409);
  }
  update(Number.MAX_SAFE_INTEGER);
  assert.equal((await f.sales.getSalesDashboard(owner)).negotiatingCents, Number.MAX_SAFE_INTEGER);
  const second = (await f.proposal()).doc;
  f.sql.prepare("UPDATE sales_documents SET status = 'negotiating', totals_json = ? WHERE id = ?")
    .run(JSON.stringify({ ...second.totals, totalCents: 1 }), second.id);
  await assert.rejects(() => f.sales.getSalesDashboard(owner), error => error.status === 409 && /limite de precisão/.test(error.message));
});

test("Imported Brazilian proposal values persist exactly with free client and preserved reference identity", async f => {
  const { parseProposalCsv, validateProposalRow } = f.load("lib/sales-proposal-import.ts");
  const parsed = parseProposalCsv("Cliente;Título da proposta;Referência;Cor;Quantidade;Preço unitário;Observação\nCliente da planilha;Proposta importada;A1341;Preto;1.200;31,45;Conferir etiqueta\n;;0042;Marinho;6;29,00;Sem cadastro de cliente");
  assert.deepEqual(parsed.errors, []);
  const products = [{ id: "p1", reference: "A1341", colors: "Preto", updatedAt: time }, { id: "p2", reference: "0042", colors: "Marinho", updatedAt: time }];
  const input = { requestId: crypto.randomUUID(), customerName: parsed.metadata.customerName, title: parsed.metadata.title, lines: parsed.rows.map(row => {
    const product = products.find(item => item.reference === row.reference), checked = validateProposalRow(row, product);
    assert.deepEqual(checked.errors, []); assert.deepEqual(checked.warnings, []);
    return { productId: product.id, expectedReference: product.reference, expectedProductUpdatedAt: product.updatedAt, color: row.color, quantity: checked.quantity, unitPriceCents: checked.unitPriceCents, notes: row.notes };
  }) };
  const doc = await f.sales.createSalesProposal(owner, input), lines = await f.sales.getSalesLines(owner, doc.id);
  assert.equal(doc.customerName, "Cliente da planilha"); assert.equal(doc.title, "Proposta importada");
  assert.equal(doc.totals.totalCents, 3_791_400); assert.equal(doc.totals.knownQuantity, 1206);
  assert.deepEqual(lines.items.map(line => [line.reference, line.color, line.quantity, line.unitPriceCents, line.notes]), [["A1341", "Preto", 1200, 3145, "Conferir etiqueta"], ["0042", "Marinho", 6, 2900, "Sem cadastro de cliente"]]);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_customers").get().count, 0);
  assert.equal((await f.sales.createSalesProposal(owner, input)).id, doc.id);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM sales_documents").get().count, 1);
});

let failed = 0;
for (const entry of tests) {
  const f = fixture();
  try { await entry.run(f); process.stdout.write(`PASS ${entry.name}\n`); }
  catch (error) { failed++; process.stderr.write(`FAIL ${entry.name}\n${error.stack || error}\n`); }
  finally { f.close(); }
}
process.stdout.write(`\n${tests.length - failed}/${tests.length} sales-store tests passed.\n`);
if (failed) process.exitCode = 1;
