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
const owner = "photo-storage-test-owner";
const initialDate = "2026-01-01T00:00:00.000Z";
const tests = [];
const test = (name, run) => tests.push({ name, run });
const photoFile = () => new File([new Uint8Array([255, 216, 255, 1, 2, 3])], "foto.jpg", { type: "image/jpeg" });

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  }
  sql.prepare("INSERT INTO products (id, owner_id, reference, created_at, updated_at) VALUES ('p1', ?, 'P0001', ?, ?)").run(owner, initialDate, initialDate);
  const objects = new Map(), deletions = [];
  let batchFailure = null, reconciliationUnavailable = false, beforeBatch;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      if (reconciliationUnavailable && this.query.includes("AND sha256 = ? AND object_key = ?")) throw new Error("Reconciliation unavailable");
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      return { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS value").get().value) } };
    }
    async all() { return this.execute(); }
    async first() { return this.execute().results[0] ?? null; }
    async run() { return this.execute(); }
  }
  const database = {
    prepare: query => new Statement(query),
    async batch(statements) {
      if (beforeBatch) { const callback = beforeBatch; beforeBatch = undefined; callback(); }
      const failure = batchFailure; batchFailure = null;
      if (failure === "before") throw new Error("Write outcome unknown");
      sql.exec("BEGIN TRANSACTION");
      let result;
      try { result = statements.map(statement => statement.execute()); sql.exec("COMMIT"); }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
      if (failure === "after") throw new Error("Lost response after commit");
      return result;
    },
  };
  const bucket = {
    async put(key, bytes) { objects.set(key, bytes); },
    async delete(key) { deletions.push(key); objects.delete(key); },
  };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database, BUCKET: bucket } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, `${resolved}.ts`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
  }
  return {
    sql, objects, deletions, store: load("lib/catalog-store.ts"),
    failBatch: (when, noReconciliation = false) => { batchFailure = when; reconciliationUnavailable = noReconciliation; },
    beforeBatch: callback => { beforeBatch = callback; },
    close: () => sql.close(),
  };
}

test("photo metadata and product version commit together", async f => {
  const photo = await f.store.uploadPhoto(owner, "p1", photoFile(), "frente");
  const row = f.sql.prepare("SELECT * FROM photos WHERE id = ?").get(photo.id);
  assert.ok(f.objects.has(row.object_key));
  assert.notEqual(f.sql.prepare("SELECT updated_at FROM products WHERE id = 'p1'").get().updated_at, initialDate);
  assert.equal(f.deletions.length, 0);
});

test("a lost committed response reconciles the exact photo without deleting its object", async f => {
  f.failBatch("after");
  const photo = await f.store.uploadPhoto(owner, "p1", photoFile(), "frente");
  const row = f.sql.prepare("SELECT * FROM photos WHERE id = ?").get(photo.id);
  assert.equal(row.owner_id, owner);
  assert.ok(f.objects.has(row.object_key));
  assert.equal(f.deletions.length, 0);
  const retry = await f.store.uploadPhoto(owner, "p1", photoFile(), "frente");
  assert.equal(retry.id, photo.id);
  assert.equal(retry.duplicate, true);
  assert.equal(f.objects.size, 1);
});

test("an unknown write result preserves the object and does not claim success", async f => {
  f.failBatch("before");
  await assert.rejects(() => f.store.uploadPhoto(owner, "p1", photoFile(), "frente"), /Write outcome unknown/);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS total FROM photos").get().total, 0);
  assert.equal(f.objects.size, 1);
  assert.equal(f.deletions.length, 0);
  assert.equal(f.sql.prepare("SELECT updated_at FROM products WHERE id = 'p1'").get().updated_at, initialDate);
});

test("unavailable reconciliation keeps committed media intact and retry recovers it", async f => {
  f.failBatch("after", true);
  await assert.rejects(() => f.store.uploadPhoto(owner, "p1", photoFile(), "frente"), /Lost response after commit/);
  const row = f.sql.prepare("SELECT * FROM photos").get();
  assert.ok(f.objects.has(row.object_key));
  assert.equal(f.deletions.length, 0);
  const retry = await f.store.uploadPhoto(owner, "p1", photoFile(), "frente");
  assert.equal(retry.id, row.id);
  assert.equal(retry.duplicate, true);
});

test("a capacity race removes only the definitely unused upload", async f => {
  f.beforeBatch(() => {
    for (let i = 0; i < 4; i++) {
      const key = `existing-${i}`;
      f.objects.set(key, new Uint8Array([255, 216, 255]));
      f.sql.prepare("INSERT INTO photos (id,owner_id,product_id,filename,view,mime,size,sha256,object_key,created_at) VALUES (?,?,'p1','existing.jpg','frente','image/jpeg',3,?,?,?)").run(key, owner, key, key, initialDate);
    }
  });
  await assert.rejects(() => f.store.uploadPhoto(owner, "p1", photoFile(), "frente"), error => error.status === 409);
  assert.equal(f.objects.size, 4);
  assert.equal(f.deletions.length, 1);
  assert.ok([...f.objects.keys()].every(key => key.startsWith("existing-")));
});

test("product edits require the viewed version and reject stale or foreign writes", async f => {
  await assert.rejects(() => f.store.updateProduct(owner, "p1", { name: "Sem versão" }), error => error.status === 409);
  const saved = await f.store.updateProduct(owner, "p1", { name: "Primeira edição", expectedUpdatedAt: initialDate });
  await assert.rejects(() => f.store.updateProduct(owner, "p1", { name: "Edição antiga", expectedUpdatedAt: initialDate }), error => error.status === 409);
  await assert.rejects(() => f.store.updateProduct("other-owner", "p1", { name: "Outro usuário", expectedUpdatedAt: saved.updatedAt }), error => error.status === 404);
  assert.equal((await f.store.getProduct(owner, "p1")).name, "Primeira edição");
});

test("two product edits using the same version cannot overwrite each other", async f => {
  const results = await Promise.allSettled([
    f.store.updateProduct(owner, "p1", { name: "Edição A", expectedUpdatedAt: initialDate }),
    f.store.updateProduct(owner, "p1", { name: "Edição B", expectedUpdatedAt: initialDate }),
  ]);
  const saved = results.find(result => result.status === "fulfilled");
  const rejected = results.find(result => result.status === "rejected");
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(rejected.reason.status, 409);
  assert.equal((await f.store.getProduct(owner, "p1")).name, saved.value.name);
});

test("product edit versions advance even if the clock has not advanced", async f => {
  const previousTime = Date.now() + 60_000;
  const previous = new Date(previousTime).toISOString();
  f.sql.prepare("UPDATE products SET updated_at = ? WHERE id = 'p1'").run(previous);
  const saved = await f.store.updateProduct(owner, "p1", { notes: "Versão monotônica", expectedUpdatedAt: previous });
  assert.equal(Date.parse(saved.updatedAt), previousTime + 1);
  await assert.rejects(() => f.store.updateProduct(owner, "p1", { notes: "Versão antiga", expectedUpdatedAt: previous }), error => error.status === 409);
});

test("all product writers preserve monotonic versions and reject ABA edits with a frozen clock", async f => {
  const RealDate = Date;
  const frozenTime = RealDate.parse(initialDate);
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [frozenTime])); }
    static now() { return frozenTime; }
  };
  try {
    const versions = [initialDate];
    const edited = await f.store.updateProduct(owner, "p1", { name: "Edição A", expectedUpdatedAt: initialDate });
    versions.push(edited.updatedAt);
    assert.equal(RealDate.parse(edited.updatedAt), frozenTime + 1);
    let photo;
    const mutations = [
      async () => { photo = await f.store.uploadPhoto(owner, "p1", photoFile(), "frente"); },
      () => f.store.updatePhotoView(owner, "p1", photo.id, "costas"),
      () => f.store.upsertProduct(owner, { reference: "P0001", name: "Atualização explícita" }),
      () => f.store.importProducts(owner, [{ reference: "P0001", name: "Importação explícita" }]),
      () => f.store.deletePhoto(owner, "p1", photo.id),
    ];
    for (const mutate of mutations) {
      await mutate();
      const current = await f.store.getProduct(owner, "p1");
      assert.equal(RealDate.parse(current.updatedAt), frozenTime + versions.length);
      for (const staleVersion of versions) {
        await assert.rejects(() => f.store.updateProduct(owner, "p1", { name: "Editor antigo B", expectedUpdatedAt: staleVersion }), error => error.status === 409);
      }
      assert.equal((await f.store.getProduct(owner, "p1")).name, current.name);
      versions.push(current.updatedAt);
    }
    assert.equal(new Set(versions).size, versions.length);
  } finally { globalThis.Date = RealDate; }
});

test("SQL version increments cross calendar boundaries without losing milliseconds", async f => {
  const previous = "2099-12-31T23:59:59.999Z";
  f.sql.prepare("UPDATE products SET updated_at = ? WHERE id = 'p1'").run(previous);
  const saved = await f.store.upsertProduct(owner, { reference: "P0001", name: "Virada de ano" });
  assert.equal(saved.updatedAt, "2100-01-01T00:00:00.000Z");
  await assert.rejects(() => f.store.updateProduct(owner, "p1", { name: "Versão antiga", expectedUpdatedAt: previous }), error => error.status === 409);
});

for (const { name, run } of tests) {
  const f = fixture();
  try { await run(f); console.log(`PASS ${name}`); }
  finally { f.close(); }
}
console.log(`${tests.length} photo storage tests passed.`);
