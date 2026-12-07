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
const owner = "proposal-catalog-owner", other = "proposal-catalog-other", time = "2026-11-11T12:00:00.000Z";
const tests = [], test = (name, run) => tests.push({ name, run });

function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys = ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  let beforeBatch, lostResponse = false;
  let fullLineReads = 0;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      if (this.query.startsWith("SELECT product_id AS productId, reference, color, quantity, notes FROM sales_lines")) fullLineReads++;
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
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
    if (lostResponse) { lostResponse = false; throw new Error("Simulated lost generation response"); }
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
  const catalog = load("lib/sales-catalog-store.ts"), money = load("lib/sales-money.ts");
  function product(id, reference, actor = owner) {
    sql.prepare("INSERT INTO products (id, owner_id, reference, name, colors, fabric, sizes, notes, created_at, updated_at) VALUES (?, ?, ?, ?, 'Preto, Branco', 'Meia malha', 'P ao GG', 'Cadastro preservado', ?, ?)").run(id, actor, reference, `Camiseta ${reference}`, time, time);
  }
  function photo(id, productId, view, actor = owner) {
    sql.prepare("INSERT INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/png', 20, ?, ?, ?)").run(id, actor, productId, `${id}.png`, view, id, `${actor}/${id}`, time);
  }
  const snapshot = { name: "TESOURA DE OURO", document: "", contactName: "", email: "", phone: "", address: "", paymentTerms: "", notes: "" };
  function proposal({ id = crypto.randomUUID(), actor = owner, kind = "proposal", status = "draft", revision = 1, customerName = snapshot.name, lines = [
    { productId: "p1", reference: "A1341", color: "Preto", quantity: 12, unitPriceCents: 3590, notes: "Etiqueta PLN" },
    { productId: "p1", reference: "A1341", color: "Branco", quantity: 8, unitPriceCents: 3590, notes: "" },
    { productId: "p2", reference: "0042", color: "Marinho", quantity: null, unitPriceCents: null, notes: "Conferir quantidade" },
  ] } = {}) {
    sql.prepare(`INSERT INTO sales_documents (id, owner_id, code, kind, title, status, customer_id, customer_name, customer_snapshot, payment_terms, notes, totals_json, revision, write_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'INVERNO 2027', ?, '', ?, ?, '30 / 90 DD', 'Atendimento direto', ?, ?, ?, ?, ?)`)
      .run(id, actor, `PR-${id}`, kind, status, customerName, JSON.stringify({ ...snapshot, name: customerName }), JSON.stringify(money.calculateSalesTotals(lines.map(line => ({ ...line, unitPriceCents: line.unitPriceCents ?? null })))), revision, crypto.randomUUID(), time, time);
    for (const [position, line] of lines.entries()) sql.prepare(`INSERT INTO sales_lines (id, owner_id, document_id, position, product_id, reference, name, fabric, sizes, color, quantity, unit_price_cents, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Meia malha', 'P ao GG', ?, ?, ?, ?)`)
      .run(crypto.randomUUID(), actor, id, position, line.productId, line.reference, `Camiseta ${line.reference}`, line.color, line.quantity, line.unitPriceCents ?? null, line.notes ?? "");
    return id;
  }
  product("p1", "A1341"); product("p2", "0042"); product("foreign-product", "X999", other);
  photo("p1-back", "p1", "costas"); photo("p1-front", "p1", "frente"); photo("p1-detail", "p1", "detalhe"); photo("p1-side", "p1", "lateral");
  const generate = (id, input = {}, actor = owner) => catalog.createCatalogFromSalesProposal(actor, id, { requestId: crypto.randomUUID(), expectedRevision: 1, ...input });
  return { sql, catalog, load, product, photo, proposal, generate, beforeBatch: fn => { beforeBatch = fn; }, loseResponse: () => { lostResponse = true; }, fullLineReads: () => fullLineReads, close: () => sql.close() };
}
const rejectsStatus = (run, status) => assert.rejects(run, error => error.status === status);
const count = (f, table) => f.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test("Free-name draft becomes a photographic catalog without CRM or source catalog", async f => {
  const id = f.proposal(), before = f.sql.prepare("SELECT * FROM sales_documents WHERE id = ?").get(id), beforeLines = f.sql.prepare("SELECT * FROM sales_lines WHERE document_id = ? ORDER BY position").all(id);
  const result = await f.generate(id);
  assert.equal(result.name, "INVERNO 2027"); assert.equal(result.client, "TESOURA DE OURO"); assert.equal(result.notes, "Atendimento direto");
  assert.equal(result.itemCount, 2); assert.equal(result.revision, 1); assert.deepEqual(result.items.map(item => item.reference), ["A1341", "0042"]);
  assert.equal(result.presentation.showTechnicalNotes, false);
  assert.equal(result.presentation.showCategory, false);
  assert.equal(result.presentation.showSummary, false);
  assert.equal(result.presentation.showColorSwatches, true);
  assert.deepEqual(result.items[0].variations.map(item => [item.color, item.quantity, item.notes]), [["Preto", 12, "Etiqueta PLN"], ["Branco", 8, ""]]);
  assert.equal(result.items[1].variations[0].quantity, null);
  assert.deepEqual(result.items[0].photos.map(photo => photo.view), ["frente", "costas", "lateral", "detalhe"]);
  assert.equal(result.items[0].coverUrl, "/api/photos/p1-front");
  assert.equal(count(f, "sales_customers"), 0); assert.equal(count(f, "sales_documents"), 1);
  assert.deepEqual(f.sql.prepare("SELECT * FROM sales_documents WHERE id = ?").get(id), before);
  assert.deepEqual(f.sql.prepare("SELECT * FROM sales_lines WHERE document_id = ? ORDER BY position").all(id), beforeLines);
});

test("Custom catalog name uses the saved client snapshot and commercial notes", async f => {
  const id = f.proposal({ customerName: "Cliente livre" });
  const result = await f.generate(id, { name: "Seleção para apresentação", customerName: "Ignored external override" });
  assert.equal(result.name, "Seleção para apresentação"); assert.equal(result.client, "Cliente livre");
  assert.equal(result.notes, "Atendimento direto");
});

test("Retries and concurrent clicks create one catalog and recover a lost response", async f => {
  const id = f.proposal(), input = { expectedRevision: 1, requestId: crypto.randomUUID(), name: "Uma apresentação" };
  const both = await Promise.all([f.generate(id, input), f.generate(id, input)]);
  assert.equal(both[0].id, both[1].id); assert.equal(count(f, "catalogs"), 1); assert.equal(count(f, "catalog_save_operations"), 1);
  const another = { expectedRevision: 1, requestId: crypto.randomUUID(), name: "Outra apresentação" };
  f.loseResponse(); await assert.rejects(() => f.generate(id, another), /lost generation response/);
  const recovered = await f.generate(id, another); assert.equal(recovered.name, another.name); assert.equal(count(f, "catalogs"), 2);
  f.sql.prepare("UPDATE sales_documents SET revision = 2 WHERE id = ?").run(id);
  assert.equal((await f.generate(id, input)).id, both[0].id, "Completed retry returns the exact prior catalog after source edits");
  f.sql.prepare("DELETE FROM sales_documents WHERE id = ?").run(id);
  assert.equal((await f.generate(id, input)).id, both[0].id, "Durable operation recovers a completed result after source deletion");
});

test("An identity cannot be reused for changed payload or a different proposal", async f => {
  const id = f.proposal(), otherId = f.proposal(), input = { requestId: crypto.randomUUID() };
  await f.generate(id, input);
  await rejectsStatus(() => f.generate(id, { ...input, name: "Changed" }), 409);
  await rejectsStatus(() => f.generate(id, { ...input, expectedRevision: 2 }), 409);
  await rejectsStatus(() => f.generate(otherId, input), 409);
  assert.equal(count(f, "catalogs"), 1);
});

test("Owner isolation covers documents, product links and operation identities", async f => {
  const id = f.proposal(), input = { requestId: crypto.randomUUID() };
  await f.generate(id, input);
  await rejectsStatus(() => f.generate(id, input, other), 404);
  const foreignLine = f.proposal({ lines: [{ productId: "foreign-product", reference: "X999", color: "Preto", quantity: 1, notes: "" }] });
  await rejectsStatus(() => f.generate(foreignLine), 409);
  assert.equal(count(f, "catalogs"), 1);
});

test("Stale proposal revisions and racing edits roll back the entire generation", async f => {
  const id = f.proposal();
  await rejectsStatus(() => f.generate(id, { expectedRevision: 2 }), 409);
  f.beforeBatch(() => f.sql.prepare("UPDATE sales_documents SET revision = 2 WHERE id = ?").run(id));
  await rejectsStatus(() => f.generate(id), 409);
  assert.equal(count(f, "catalogs"), 0); assert.equal(count(f, "catalog_items"), 0); assert.equal(count(f, "catalog_save_operations"), 0);
});

test("Missing, renamed and racing deleted products are never silently omitted", async f => {
  const id = f.proposal();
  f.sql.prepare("UPDATE products SET reference = 'RENAMED' WHERE id = 'p1'").run();
  await rejectsStatus(() => f.generate(id), 409);
  f.sql.prepare("UPDATE products SET reference = 'A1341' WHERE id = 'p1'").run();
  f.beforeBatch(() => f.sql.prepare("DELETE FROM products WHERE id = 'p1'").run());
  await rejectsStatus(() => f.generate(id), 409);
  assert.equal(count(f, "catalogs"), 0); assert.equal(count(f, "catalog_save_operations"), 0);
  await rejectsStatus(() => f.generate(id), 409);
});

test("Repeated legacy colors consolidate quantities and preserve unknown quantities", async f => {
  const id = f.proposal({ lines: [
    { productId: "p1", reference: "A1341", color: "Preto", quantity: 3, notes: "Etiqueta" },
    { productId: "p1", reference: "A1341", color: " PRETO ", quantity: 7, notes: "Embalagem" },
    { productId: "p1", reference: "A1341", color: "Branco", quantity: 4, notes: "" },
    { productId: "p1", reference: "A1341", color: "branco", quantity: null, notes: "Pendente" },
  ] });
  const result = await f.generate(id);
  assert.deepEqual(result.items[0].variations, [{ color: "Preto", quantity: 10, notes: "Etiqueta\nEmbalagem", colorSnapshot: null }, { color: "Branco", quantity: null, notes: "Pendente", colorSnapshot: null }]);
});

test("Bare draft references are allowed but unnamed commercial details must be resolved", async f => {
  const id = f.proposal({ lines: [{ productId: "p1", reference: "A1341", color: "", quantity: null, notes: "" }] });
  const result = await f.generate(id); assert.equal(result.itemCount, 1); assert.deepEqual(result.items[0].variations, []);
  const quantified = f.proposal({ lines: [{ productId: "p1", reference: "A1341", color: "", quantity: 10, notes: "" }] });
  await rejectsStatus(() => f.generate(quantified), 409);
  const noted = f.proposal({ lines: [{ productId: "p1", reference: "A1341", color: "", quantity: null, notes: "Não descartar" }] });
  await rejectsStatus(() => f.generate(noted), 409);
  assert.equal(count(f, "catalogs"), 1);
});

test("Empty proposals and orders cannot generate a misleading catalog", async f => {
  await rejectsStatus(() => f.generate(f.proposal({ lines: [] })), 400);
  await rejectsStatus(() => f.generate(f.proposal({ kind: "order", status: "confirmed" })), 400);
  assert.equal(count(f, "catalogs"), 0);
});

test("Deleted generated catalog returns a clear terminal result for the same operation", async f => {
  const id = f.proposal(), input = { requestId: crypto.randomUUID() }, catalog = await f.generate(id, input);
  f.sql.prepare("DELETE FROM catalogs WHERE id = ?").run(catalog.id);
  await rejectsStatus(() => f.generate(id, input), 410);
  assert.equal(count(f, "catalogs"), 0);
});

test("Full capacity preserves 200 references and 10,000 commercial variations", async f => {
  const lines = [];
  for (let productIndex = 0; productIndex < 200; productIndex++) {
    const productId = `bulk-${productIndex}`, reference = `B${String(productIndex).padStart(3, "0")}`;
    f.product(productId, reference);
    for (let colorIndex = 0; colorIndex < 50; colorIndex++) lines.push({ productId, reference, color: `Cor ${colorIndex}`, quantity: 2, unitPriceCents: 123, notes: "" });
  }
  const id = f.proposal({ lines }), result = await f.generate(id);
  assert.equal(result.itemCount, 200); assert.equal(result.items.reduce((sum, item) => sum + item.variations.length, 0), 10_000);
  assert.equal(result.items.reduce((sum, item) => sum + item.variations.reduce((qty, variation) => qty + variation.quantity, 0), 0), 20_000);
  assert.equal(result.items[199].reference, "B199");
});

test("UTF-8 volume preflight rejects oversized edited notes before loading full rows", async f => {
  // Every note remains within the 4,000-character edit limit, but its UTF-8
  // representation makes the whole saved proposal exceed the Worker budget.
  const notes = "á".repeat(4_000);
  const lines = Array.from({ length: 2_200 }, (_, index) => ({ productId: "p1", reference: "A1341", color: `Cor ${index}`, quantity: 1, unitPriceCents: 100, notes }));
  const id = f.proposal({ lines });
  await rejectsStatus(() => f.generate(id), 413);
  assert.equal(f.fullLineReads(), 0, "Oversized notes must remain in D1 rather than be loaded into Worker memory");
  assert.equal(count(f, "catalogs"), 0); assert.equal(count(f, "catalog_items"), 0); assert.equal(count(f, "catalog_save_operations"), 0);
});

test("The generation API requires authentication, same origin and a saved revision", async f => {
  const previous = process.env.NODE_ENV; process.env.NODE_ENV = "production";
  try {
    const id = f.proposal(), route = f.load("app/api/sales/documents/[id]/catalog/route.ts"), context = { params: Promise.resolve({ id }) };
    const body = JSON.stringify({ expectedRevision: 1, requestId: crypto.randomUUID() });
    assert.equal((await route.POST(new Request("https://pln.example/api/sales/documents/x/catalog", { method: "POST", body }), context)).status, 401);
    assert.equal((await route.POST(new Request("https://pln.example/api/sales/documents/x/catalog", { method: "POST", headers: { "oai-authenticated-user-id": owner, origin: "https://evil.example" }, body }), context)).status, 403);
    assert.equal(count(f, "color_library"), 0, "Unauthorized requests must not initialize the library");
    const response = await route.POST(new Request("https://pln.example/api/sales/documents/x/catalog", { method: "POST", headers: { "oai-authenticated-user-id": owner, origin: "https://pln.example", "content-type": "application/json" }, body }), context);
    assert.equal(response.status, 201); assert.match(response.headers.get("cache-control"), /private/); assert.equal((await response.json()).client, "TESOURA DE OURO");
    assert.equal(count(f, "color_library"), 46, "The POST path initializes source cartelas before generation");
  } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
});

test("Generated catalog freezes the source color version and completed retries do not recolor it", async f => {
  const colors = f.load("lib/color-store.ts");
  await colors.bootstrapColors(owner);
  f.sql.prepare("UPDATE products SET collection = 'Alto Verão 2027' WHERE id = 'p1'").run();
  const source = (await colors.getColorWorkspace(owner)).colors.find(color => color.name === "MARSALA" && color.collection === "Alto Verão 2027");
  const proposal = f.proposal({ lines: [{ productId: "p1", reference: "A1341", color: "MARSALA", quantity: 123, notes: "" }] });
  const input = { requestId: crypto.randomUUID(), expectedRevision: 1 };
  const catalog = await f.generate(proposal, input);
  assert.equal(catalog.items[0].variations[0].colorSnapshot.hex, source.hex);
  assert.equal(catalog.items[0].variations[0].colorSnapshot.pantone, "19-1534 TPG");
  assert.equal(catalog.items[0].variations[0].quantity, 123);
  await colors.saveColor(owner, { ...source, hex: "#010203" });
  const retry = await f.generate(proposal, input);
  assert.equal(retry.id, catalog.id);
  assert.equal(retry.items[0].variations[0].colorSnapshot.hex, source.hex);
  const next = await f.generate(proposal);
  assert.equal(next.items[0].variations[0].colorSnapshot.hex, "#010203");
  assert.equal(next.presentation.showTechnicalNotes, false);
});

let failed = 0;
for (const entry of tests) {
  const f = fixture();
  try { await entry.run(f); process.stdout.write(`PASS ${entry.name}\n`); }
  catch (error) { failed++; process.stderr.write(`FAIL ${entry.name}\n${error.stack || error}\n`); }
  finally { f.close(); }
}
process.stdout.write(`\n${tests.length - failed}/${tests.length} proposal-catalog tests passed.\n`);
if (failed) process.exitCode = 1;
