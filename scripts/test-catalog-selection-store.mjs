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
const tests = [];
const test = (name, run) => tests.push({ name, run });
const owner = "selection-qa-owner";
const other = "selection-qa-other";
const timestamp = "2026-11-10T12:00:00.000Z";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const filename of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "drizzle", filename), "utf8"));
  }
  let beforeBatch;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const statement = sql.prepare(this.query);
      const results = statement.all(...this.values).map(row => ({ ...row }));
      return { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS value").get().value) } };
    }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  const database = {
    prepare: query => new Statement(query),
    async batch(statements) {
      if (beforeBatch) { const hook = beforeBatch; beforeBatch = undefined; hook(statements); }
      sql.exec("BEGIN TRANSACTION");
      try { const results = statements.map(statement => statement.execute()); sql.exec("COMMIT"); return results; }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, resolved + ".ts"].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
  }
  const selection = load("lib/catalog-selection-store.ts");
  const store = load("lib/catalog-store.ts");
  function product(id, reference, productOwner = owner) {
    sql.prepare("INSERT INTO products (id, owner_id, reference, name, colors, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, productOwner, reference, "Peça " + reference, "Preto, Branco, Off-white", "Cadastro mestre preservado", timestamp, timestamp);
  }
  ["A1341", "A1333", "B1018@", "B4006#", "0042"].forEach((reference, index) => product("p" + (index + 1), reference));
  product("foreign-product", "A1341", other);
  for (const [id, productId, photoOwner, view] of [["front", "p1", owner, "frente"], ["back", "p1", owner, "costas"], ["other-photo", "foreign-product", other, "frente"]]) {
    sql.prepare("INSERT INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/jpeg', 100, ?, ?, ?)")
      .run(id, photoOwner, productId, id + ".jpg", view, id, id, timestamp);
  }
  async function stage(payload, key = crypto.randomUUID()) {
    const serialized = JSON.stringify(payload);
    const parts = [];
    for (let start = 0; start < serialized.length;) {
      let end = Math.min(start + 64_000, serialized.length);
      if (end < serialized.length && /[\uD800-\uDBFF]/.test(serialized[end - 1])) end--;
      parts.push(serialized.slice(start, end)); start = end;
    }
    await selection.beginCatalogSave(owner, { key, sha256: await selection.selectionPayloadHash(serialized), totalChunks: parts.length, totalBytes: new TextEncoder().encode(serialized).byteLength });
    for (let index = 0; index < parts.length; index++) await selection.putCatalogSaveChunk(owner, key, index, { content: parts[index] });
    return key;
  }
  return { sql, selection, store, product, stage, beforeBatch: fn => { beforeBatch = fn; }, close: () => sql.close() };
}
const basic = () => ({ name: "Seleção demonstrativa", client: "Cliente de teste", notes: "", items: [
  { productId: "p1", selectedPhotoIds: ["back", "front"], variations: [{ color: "Preto", quantity: 120, notes: "" }, { color: "Off-white", quantity: 80, notes: "" }] },
  { productId: "p2", variations: [{ color: "Branco", quantity: 150, notes: "" }] },
  { productId: "p3", variations: [{ color: "Marsala", quantity: 40, notes: "" }] },
  { productId: "p4", variations: [{ color: "Marinho", quantity: 50, notes: "" }] },
] });
const quantity = catalog => catalog.items.flatMap(item => item.variations).reduce((sum, variation) => sum + (variation.quantity ?? 0), 0);
const payloadFrom = catalog => ({ catalogId: catalog.id, baseRevision: catalog.revision, name: catalog.name, client: catalog.client, notes: catalog.notes,
  items: catalog.items.map(item => ({ productId: item.id, variations: item.variations, selectedPhotoIds: item.selectedPhotoIds })) });

test("Schema migration preserves legacy catalogs, revision zero and absent quantities", async f => {
  f.sql.prepare("INSERT INTO catalogs (id, owner_id, name, created_at, updated_at) VALUES ('legacy', ?, 'Legado', ?, ?)").run(owner, timestamp, timestamp);
  f.sql.prepare("INSERT INTO catalog_items (catalog_id, product_id, position, added_at) VALUES ('legacy', 'p1', 0, ?)").run(timestamp);
  const legacy = await f.store.getCatalog(owner, "legacy");
  assert.equal(legacy.revision, 0);
  assert.deepEqual(legacy.items[0].variations, []);
  assert.equal(legacy.items[0].selectedPhotoIds, null);
  assert.equal(legacy.items[0].photos.length, 2);
});

test("Official sample persists four references, five variations and440pieces without changing master products", async f => {
  const before = f.sql.prepare("SELECT * FROM products ORDER BY id").all();
  const saved = await f.selection.commitCatalogSave(owner, await f.stage(basic()));
  assert.equal(saved.itemCount, 4);
  assert.equal(saved.items.flatMap(item => item.variations).length, 5);
  assert.equal(quantity(saved), 440);
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.items[0].selectedPhotoIds, ["back", "front"]);
  assert.equal(saved.items[0].coverUrl, "/api/photos/back");
  assert.deepEqual(f.sql.prepare("SELECT * FROM products ORDER BY id").all(), before);
});

test("Same operation survives repeated/concurrent commits and rejects a different payload hash", async f => {
  const key = await f.stage(basic());
  const both = await Promise.all([f.selection.commitCatalogSave(owner, key), f.selection.commitCatalogSave(owner, key)]);
  assert.equal(both[0].id, both[1].id);
  assert.equal(quantity(both[0]), 440);
  assert.equal(quantity(await f.selection.commitCatalogSave(owner, key)), 440);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalogs").get().count, 1);
  await assert.rejects(() => f.selection.beginCatalogSave(owner, { key, sha256: "0".repeat(64), totalChunks: 1, totalBytes: 10 }), error => error.status === 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_save_chunks").get().count, 0, "Raw staged content is removed after commit");
});

test("Two independent edits from the same revision cannot overwrite each other", async f => {
  const original = await f.selection.commitCatalogSave(owner, await f.stage(basic()));
  const first = payloadFrom(original); first.items[0].variations[0].quantity = 200;
  const second = structuredClone(first); second.items[0].variations[0].quantity = 300;
  const keys = await Promise.all([f.stage(first), f.stage(second)]);
  const results = await Promise.allSettled(keys.map(key => f.selection.commitCatalogSave(owner, key)));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.status, 409);
  const current = await f.store.getCatalog(owner, original.id);
  assert.equal(current.revision, 2);
  assert.ok([520, 620].includes(quantity(current)));
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_variations WHERE catalog_id = ?").get(original.id).count, 5);
});

test("Atomic claim catches a revision change after validation and rolls back all attempted writes", async f => {
  const original = await f.selection.commitCatalogSave(owner, await f.stage(basic()));
  const payload = payloadFrom(original); payload.name = "Stale attempted name";
  const key = await f.stage(payload);
  f.beforeBatch(() => f.sql.prepare("UPDATE catalogs SET revision = revision + 1, name = 'Concurrent saved name' WHERE id = ?").run(original.id));
  await assert.rejects(() => f.selection.commitCatalogSave(owner, key), error => error.status === 409);
  const current = await f.store.getCatalog(owner, original.id);
  assert.equal(current.name, "Concurrent saved name");
  assert.equal(quantity(current), 440);
  assert.equal(f.sql.prepare("SELECT status FROM catalog_save_operations WHERE operation_key = ?").get(key).status, "staging");
});

test("Cross-user catalogs, operation keys, products and photographs remain isolated", async f => {
  const key = await f.stage(basic());
  assert.equal((await f.selection.getCatalogSaveStatus(owner, key)).status, "staging");
  await assert.rejects(() => f.selection.getCatalogSaveStatus(other, key), error => error.status === 404);
  await assert.rejects(() => f.selection.commitCatalogSave(other, key), error => error.status === 404);
  const saved = await f.selection.commitCatalogSave(owner, key);
  assert.equal((await f.selection.getCatalogSaveStatus(owner, key)).catalogId, saved.id);
  await assert.rejects(() => f.store.getCatalog(other, saved.id), error => error.status === 404);
  const productAttack = basic(); productAttack.items[0].productId = "foreign-product"; productAttack.items[0].selectedPhotoIds = null;
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, productAttack), error => error.status === 409);
  const photoAttack = basic(); photoAttack.items[0].selectedPhotoIds = ["other-photo"];
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, photoAttack), error => error.status === 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalogs").get().count, 1);
});

test("Deleting another owner's catalog returns 404 without changing any catalog or acervo rows", async f => {
  const saved = await f.selection.saveCatalogSnapshot(owner, basic());
  const tables = ["catalogs", "catalog_items", "catalog_variations", "catalog_save_operations", "products", "photos"];
  const before = tables.map(table => f.sql.prepare(`SELECT * FROM ${table}`).all());
  await assert.rejects(() => f.store.deleteCatalog(other, saved.id), error => error.status === 404);
  for (const [index, table] of tables.entries()) {
    assert.deepEqual(f.sql.prepare(`SELECT * FROM ${table}`).all(), before[index], `${table} must remain unchanged after an unauthorized deletion`);
  }
  assert.deepEqual(await f.store.getCatalog(owner, saved.id), saved);
});

test("Deleting a catalog cascades its selection only and a repeated deletion returns 404", async f => {
  const saved = await f.selection.saveCatalogSnapshot(owner, basic());
  const kept = await f.selection.saveCatalogSnapshot(owner, { ...basic(), name: "Catálogo preservado" });
  const foreign = await f.selection.saveCatalogSnapshot(other, {
    name: "Catálogo de outro usuário", client: "Outro cliente", notes: "",
    items: [{ productId: "foreign-product", selectedPhotoIds: ["other-photo"], variations: [{ color: "Preto", quantity: 9, notes: "Preservar" }] }],
  });
  const products = f.sql.prepare("SELECT * FROM products ORDER BY id").all();
  const photos = f.sql.prepare("SELECT * FROM photos ORDER BY id").all();
  const operations = f.sql.prepare("SELECT * FROM catalog_save_operations ORDER BY owner_id, operation_key").all();
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_items WHERE catalog_id = ?").get(saved.id).count, 4);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_variations WHERE catalog_id = ?").get(saved.id).count, 5);

  assert.deepEqual(await f.store.deleteCatalog(owner, saved.id), { deleted: true });

  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalogs WHERE id = ?").get(saved.id).count, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_items WHERE catalog_id = ?").get(saved.id).count, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_variations WHERE catalog_id = ?").get(saved.id).count, 0);
  assert.deepEqual(await f.store.getCatalog(owner, kept.id), kept);
  assert.deepEqual(await f.store.getCatalog(other, foreign.id), foreign);
  assert.deepEqual(f.sql.prepare("SELECT * FROM products ORDER BY id").all(), products);
  assert.deepEqual(f.sql.prepare("SELECT * FROM photos ORDER BY id").all(), photos);
  assert.deepEqual(f.sql.prepare("SELECT * FROM catalog_save_operations ORDER BY owner_id, operation_key").all(), operations);
  await assert.rejects(() => f.store.getCatalog(owner, saved.id), error => error.status === 404);
  await assert.rejects(() => f.store.deleteCatalog(owner, saved.id), error => error.status === 404);
  assert.deepEqual(await f.store.getCatalog(owner, kept.id), kept);
});

test("Master reference/update stamps detect changes before validation and atomically during commit", async f => {
  const payload = basic();
  payload.items[0].expectedReference = "A1341";
  payload.items[0].expectedProductUpdatedAt = timestamp;
  const key = await f.stage(payload);
  f.sql.prepare("UPDATE products SET reference = 'A1341@' WHERE id = 'p1'").run();
  await assert.rejects(() => f.selection.commitCatalogSave(owner, key), error => error.status === 409);
  f.sql.prepare("UPDATE products SET reference = 'A1341' WHERE id = 'p1'").run();
  f.beforeBatch(() => f.sql.prepare("UPDATE products SET updated_at = '2026-11-11T12:00:00.000Z' WHERE id = 'p1'").run());
  await assert.rejects(() => f.selection.commitCatalogSave(owner, key), error => error.status === 409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalogs").get().count, 0);
  assert.equal(f.sql.prepare("SELECT status FROM catalog_save_operations WHERE operation_key = ?").get(key).status, "staging");
});

test("Staged byte limits are enforced cumulatively before assembling the payload", async f => {
  const key = crypto.randomUUID();
  await f.selection.beginCatalogSave(owner, { key, sha256: "0".repeat(64), totalChunks: 3, totalBytes: 10 });
  await f.selection.putCatalogSaveChunk(owner, key, 0, { content: "123456" });
  await assert.rejects(() => f.selection.putCatalogSaveChunk(owner, key, 1, { content: "789012" }), error => error.status === 409);
  assert.equal(f.sql.prepare("SELECT SUM(length(CAST(content AS BLOB))) AS bytes FROM catalog_save_chunks WHERE operation_key = ?").get(key).bytes, 6);
  await f.selection.putCatalogSaveChunk(owner, key, 0, { content: "123456" });
  await assert.rejects(() => f.selection.putCatalogSaveChunk(owner, key, 1, { content: "\ud800" }), error => error.status === 413);
});

test("Server rejects duplicate colors, invalid numeric data, unsafe totals and empty final selections", async f => {
  for (const invalid of [0, -1, 2.5, "20", 1e20, undefined]) {
    const payload = basic(); payload.items[0].variations[0].quantity = invalid;
    await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, payload));
  }
  const duplicate = basic(); duplicate.items[0].variations.push({ color: "  PRETO  ", quantity: 10, notes: "" });
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, duplicate), /repetida/);
  const overflow = basic(); overflow.items[0].variations[0].quantity = Number.MAX_SAFE_INTEGER;
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, overflow), /precisão/);
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, { ...basic(), items: [] }), /1 a 200/);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalogs").get().count, 0);
});

test("Manual unknown quantities and explicit zero-photo selection survive editing and legacy additions", async f => {
  const payload = basic(); payload.items[0].selectedPhotoIds = []; payload.items[0].variations[0].quantity = null;
  const saved = await f.selection.saveCatalogSnapshot(owner, payload);
  assert.equal(saved.items[0].coverUrl, null);
  assert.deepEqual(saved.items[0].selectedPhotoIds, []);
  assert.equal(saved.items[0].variations[0].quantity, null);
  const added = await f.store.addCatalogItems(owner, saved.id, ["p5"]);
  assert.equal(added.revision, 2);
  assert.equal(added.items[4].reference, "0042");
  assert.deepEqual(added.items[4].variations, []);
  assert.deepEqual(added.items[0].selectedPhotoIds, []);
  const removed = await f.store.removeCatalogItem(owner, saved.id, "p5");
  assert.equal(removed.revision, 3);
  assert.equal(removed.items.length, 4);
});

test("Exact reference resolution returns photos and preserves suffixes and leading zeros", async f => {
  const found = await f.store.resolveCatalogReferences(owner, ["a1341", "B1018@", "B1018", "B4006#", "0042", "42"]);
  assert.deepEqual(found.products.map(product => product.reference), ["A1341", "B1018@", "B4006#", "0042"]);
  assert.deepEqual(found.missing, ["B1018", "42"]);
  assert.equal(found.products[0].photos.length, 2);
  assert.equal(found.products[0].id, "p1");
});

test("Chunk retries are immutable, incomplete payloads cannot commit, and staged discard cannot delete saved catalogs", async f => {
  const key = crypto.randomUUID();
  const content = JSON.stringify(basic());
  await f.selection.beginCatalogSave(owner, { key, sha256: await f.selection.selectionPayloadHash(content), totalChunks: 2, totalBytes: new TextEncoder().encode(content).byteLength });
  await f.selection.putCatalogSaveChunk(owner, key, 0, { content: content.slice(0, 100) });
  await f.selection.putCatalogSaveChunk(owner, key, 0, { content: content.slice(0, 100) });
  await assert.rejects(() => f.selection.putCatalogSaveChunk(owner, key, 0, { content: "different content" }), error => error.status === 409);
  await assert.rejects(() => f.selection.commitCatalogSave(owner, key), error => error.status === 409);
  await f.selection.putCatalogSaveChunk(owner, key, 1, { content: content.slice(100) });
  const saved = await f.selection.commitCatalogSave(owner, key);
  assert.equal((await f.selection.discardCatalogSave(owner, key)).discarded, false);
  assert.equal((await f.selection.getCatalogSaveStatus(owner, key)).status, "complete");
  assert.equal((await f.store.getCatalog(owner, saved.id)).id, saved.id);
});

test("200 references and10,000 variations persist completely through staged upload and atomic SQL", async f => {
  const items = [];
  for (let index = 0; index < 200; index++) {
    const productId = "large" + index;
    f.product(productId, "QA" + String(index).padStart(4, "0"));
    items.push({ productId, selectedPhotoIds: [], variations: Array.from({ length: 50 }, (_, color) => ({ color: "Cor " + color, quantity: index + 1, notes: "Seleção demonstrativa — ação, café e revisão." })) });
  }
  const payload = { name: "QA demonstrativo10k", client: "", notes: "", items };
  const start = performance.now();
  const saved = await f.selection.commitCatalogSave(owner, await f.stage(payload));
  const elapsed = Math.round(performance.now() - start);
  assert.equal(saved.items.length, 200);
  assert.equal(saved.items.flatMap(item => item.variations).length, 10_000);
  assert.equal(quantity(saved), 1_005_000);
  assert.equal(saved.items.at(-1).variations.at(-1).quantity, 200);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM catalog_variations WHERE catalog_id = ?").get(saved.id).count, 10_000);
  const excessive = structuredClone(payload); excessive.items[0].variations.push({ color: "Excedente", quantity: 1, notes: "" });
  await assert.rejects(() => f.selection.saveCatalogSnapshot(owner, excessive), /10.000/);
  console.log(`  Capacity:200 references,10,000 variations, ${elapsed}ms (in-memory SQLite/D1-compatible adapter; no images).`);
});

let failures = 0;
for (const { name, run } of tests) {
  const f = fixture();
  try { await run(f); console.log("PASS " + name); }
  catch (error) { failures++; console.error("FAIL " + name); console.error(error); }
  finally { f.close(); }
}
console.log(`${tests.length - failures}/${tests.length} catalog selection store checks passed.`);
if (failures) process.exitCode = 1;
