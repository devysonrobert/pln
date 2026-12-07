import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Opt-in load regression. Copies the supplied LOCAL QA database using SQLite's
// backup API; the source is opened read-only and is never changed. Private rows
// stay in the temporary copy, which is removed even on failure.
// Example:
// node scripts/test-portfolio-load.mjs --database /path/local-qa.sqlite \
//   --migration drizzle/0005_example.sql --output /tmp/portfolio-load.json
// Timing is local SQLite time, not a promise about hosted Worker/D1 latency.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const args = process.argv.slice(2), migrations = [];
let source, output;
for (let at = 0; at < args.length; at += 2) {
  const [key, value] = args.slice(at, at + 2);
  if (!value) throw new Error(`Missing value for ${key}`);
  if (key === "--database") source = path.resolve(value);
  else if (key === "--migration") migrations.push(path.resolve(root, value));
  else if (key === "--output") output = path.resolve(value);
  else throw new Error(`Unknown argument ${key}`);
}
if (!source || !fs.existsSync(source)) throw new Error("Pass --database with the existing local QA SQLite database. No remote data is accessed.");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "pln-portfolio-load-"));
const clonePath = path.join(temporary, "load.sqlite");
const backup = String.raw`import sqlite3, sys
from pathlib import Path
source = sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True)
destination = sqlite3.connect(sys.argv[2])
source.backup(destination)
destination.close()
source.close()
`;
execFileSync("python3", ["-c", backup, source, clonePath]);
const sql = new DatabaseSync(clonePath);
sql.exec("PRAGMA foreign_keys = ON");
let secondDatabase;
const report = { environment: "local SQLite copy; no Worker/D1 network latency", runtimeGuards: ["At most 5 terms in the application's compound SELECT chains, matching the observed Wrangler/D1 restriction"], generatedAt: new Date().toISOString(), cases: [], checks: [] };
let trace = [], failPhotoQueries = false;
function assertD1CompoundLimit(query) {
  // The app-generated queries use one compound chain per statement. This guard
  // deliberately matches those shapes, not arbitrary nested SQL. Native Node
  // SQLite accepted the old six-term facets query that Wrangler/D1 rejected.
  const operators = query.match(/\b(?:UNION(?:\s+ALL)?|INTERSECT|EXCEPT)\b/gi) || [];
  if (operators.length + 1 > 5) throw new Error("D1 compatibility: too many terms in compound SELECT (maximum 5 for this application's query shapes)");
}
function adapter(database) {
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      assertD1CompoundLimit(this.query);
      if (failPhotoQueries && /\b(?:FROM|JOIN)\s+photos\b/i.test(this.query)) {
        trace.push({ ms: 0, rows: 0, bytes: 0, parameters: this.values.length, failed: true, query: this.query.replace(/\s+/g, " ").trim() });
        throw new Error("Simulated secondary photo lookup failure");
      }
      const started = performance.now();
      const results = database.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      trace.push({ ms: +(performance.now() - started).toFixed(3), rows: results.length,
        bytes: Buffer.byteLength(JSON.stringify(results)), parameters: this.values.length,
        query: this.query.replace(/\s+/g, " ").trim() });
      return { results, success: true, meta: { changes: Number(database.prepare("SELECT changes() AS count").get().count) } };
    }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  return {
    prepare: query => new Statement(query),
    async batch(statements) {
      database.exec("BEGIN");
      try { const result = statements.map(statement => statement.execute()); database.exec("COMMIT"); return result; }
      catch (error) { database.exec("ROLLBACK"); throw error; }
    },
  };
}
const runtime = { DB: adapter(sql) }, modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const sourceText = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const require = specifier => {
    if (specifier === "cloudflare:workers") return { env: runtime };
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const base = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const resolved = [base, `${base}.ts`, `${base}.tsx`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!resolved) throw new Error(`Cannot resolve ${specifier}`);
    return load(resolved);
  };
  new vm.Script(`(function(require,module,exports){\n${sourceText}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const fields = {
  soldQuantity: "sold_quantity", invoicedQuantity: "invoiced_quantity", balanceQuantity: "balance_quantity",
  canceledQuantity: "canceled_quantity", reservedQuantity: "reserved_quantity", soldValueCents: "sold_value_cents",
  invoicedValueCents: "invoiced_value_cents", balanceValueCents: "balance_value_cents", canceledValueCents: "canceled_value_cents",
};
const rowsRead = entry => /\bportfolio_rows\b/i.test(entry.query);
const photoRead = entry => /\b(?:FROM|JOIN)\s+photos\b/i.test(entry.query);
const passed = name => { report.checks.push(name); console.log(`PASS ${name}`); };
async function measure(name, callback) {
  trace = [];
  const started = performance.now(), value = await callback(), elapsed = performance.now() - started;
  const statements = [...trace];
  const entry = { name, ms: +elapsed.toFixed(3), sqlCount: statements.length,
    portfolioSqlCount: statements.filter(rowsRead).length, photoSqlCount: statements.filter(photoRead).length,
    responseBytes: Buffer.byteLength(JSON.stringify(value)), statements };
  report.cases.push(entry);
  console.log(JSON.stringify({ ...entry, statements: undefined }));
  return { value, entry };
}
function assertMeasures(actual, expected, context) {
  for (const key of [...Object.keys(fields), "rowCount", "orderCount", "referenceCount"]) assert.equal(actual[key], expected[key], `${context}: ${key}`);
}
function insertObject(database, table, value) {
  const columns = Object.keys(value);
  database.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).run(...columns.map(key => value[key]));
}

try {
  for (const migration of migrations) {
    for (const statement of fs.readFileSync(migration, "utf8").split("--> statement-breakpoint").filter(part => part.trim())) {
      try { sql.exec(statement); }
      catch (error) {
        // An already-updated local preview can be copied without reapplying the
        // same CREATE INDEX/TABLE; other migration errors remain test failures.
        if (!/already exists/i.test(String(error))) throw error;
      }
    }
  }
  const position = sql.prepare("SELECT * FROM portfolio_snapshots WHERE status = 'complete' ORDER BY total_rows DESC LIMIT 1").get();
  assert.ok(position, "A completed QA position is required");
  assert.ok(position.total_rows >= 38_526, "The load fixture must exercise at least 38,526 source rows");
  const owner = position.owner_id, selected = { snapshotId: position.id, year: 2026 };
  const sourceRows = sql.prepare(`SELECT * FROM portfolio_rows WHERE owner_id = ? AND snapshot_id = ?`).all(owner, position.id);
  assert.equal(sourceRows.length, position.total_rows);
  report.sourceRows = sourceRows.length;
  const byScope = (scope, year = 2026, reference, month) => sourceRows.filter(row => row.delivery_year === year && row.is_saldos === (scope === "saldos" ? 1 : 0)
    && (!reference || row.reference === reference) && (!month || row.delivery_month === month));
  const oracle = rows => {
    const result = Object.fromEntries(Object.keys(fields).map(key => [key, 0]));
    for (const row of rows) for (const [key, column] of Object.entries(fields)) result[key] += Number(row[column]);
    return { ...result, rowCount: rows.length, orderCount: new Set(rows.map(row => JSON.stringify([row.company_code, row.order_code]))).size,
      referenceCount: new Set(rows.map(row => row.reference)).size };
  };
  const regularOracle = oracle(byScope("regular")), a1483Oracle = oracle(byScope("regular", 2026, "A1483"));
  assert.equal(a1483Oracle.rowCount, 38, "The reported regression fixture must include A1483's 38 rows");

  // Add product/photo metadata only in the disposable clone. This exercises the
  // previous catalogue-enrichment hotspot without fetching any image objects.
  sql.exec("BEGIN");
  const stamp = "2026-11-13T12:00:00.000Z";
  const putProduct = sql.prepare("INSERT OR IGNORE INTO products (id, owner_id, reference, name, created_at, updated_at) VALUES (?, ?, ?, 'QA load fixture', ?, ?)");
  const existingReferences = sql.prepare("SELECT reference FROM products WHERE owner_id = ?").all(owner).map(row => row.reference);
  const references = [...new Set([...sourceRows.map(row => row.reference), ...existingReferences])];
  for (let at = references.length; at < 6576; at++) references.push(`QA-LOAD-${String(at).padStart(5, "0")}`);
  references.forEach((reference, index) => putProduct.run(`qa-load-product-${index}`, owner, reference, stamp, stamp));
  const products = sql.prepare("SELECT id, reference FROM products WHERE owner_id = ? ORDER BY reference").all(owner);
  const putPhoto = sql.prepare("INSERT OR IGNORE INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/jpeg', 2000000, ?, ?, ?)");
  products.forEach((product, index) => ["frente", "costas", "lateral", "detalhe"].forEach((view, angle) => {
    const key = `qa-load-photo-${index}-${angle}`;
    putPhoto.run(key, owner, product.id, `${key}.jpg`, view, key, `qa-load/${key}`, stamp);
  }));
  sql.exec("COMMIT");
  report.products = products.length;
  report.photoMetadataRows = Number(sql.prepare("SELECT COUNT(*) AS count FROM photos WHERE owner_id = ?").get(owner).count);
  const store = load("lib/portfolio-store.ts");
  assert.equal(typeof store.getPortfolioSection, "function", "The section API must be implemented before this load regression runs");
  const section = (kind, extra = {}, actor = owner) => store.getPortfolioSection(actor, { ...selected, ...extra, section: kind });
  const compound = count => Array.from({ length: count }, (_, index) => `SELECT ${index} AS value`).join(" UNION ALL ");
  assert.equal(runtime.DB.prepare(compound(5)).execute().results.length, 5, "Five-term compound queries remain supported");
  assert.throws(() => runtime.DB.prepare(compound(6)).execute(), /too many terms in compound SELECT/, "The adapter must reject the six-term query accepted by native Node SQLite");

  const meta = await measure("meta", () => section("meta"));
  assert.equal(meta.entry.portfolioSqlCount, 0);
  assert.equal(meta.entry.photoSqlCount, 0);
  assert.ok(meta.value.snapshots.length > 0);
  passed("Metadata does not aggregate the entire position or read photos");

  const summary = await measure("summary-cold", () => section("summary"));
  assertMeasures(summary.value.totals, regularOracle, "annual summary");
  assert.equal(summary.value.months.length, 12);
  for (const month of summary.value.months) assertMeasures(month, oracle(byScope("regular", 2026, undefined, month.month)), `delivery month ${month.month}`);
  assert.ok(summary.entry.portfolioSqlCount <= 2, "Summary must not compute rankings, facets, or raw rows");
  assert.equal(summary.entry.photoSqlCount, 0);
  assert.ok(summary.entry.responseBytes < 32_000);
  const warm = await measure("summary-warm", () => section("summary"));
  assertMeasures(warm.value.totals, regularOracle, "cached summary");
  assert.equal(warm.entry.portfolioSqlCount, 0, "A repeated immutable summary must not scan portfolio_rows again");
  passed("Summary has bounded SQL/payload, exact monthly values and a warm cache");

  const narrowed = await measure("a1483-summary", () => section("summary", { q: "a1483" }));
  assertMeasures(narrowed.value.totals, a1483Oracle, "A1483 search");
  const november = await measure("a1483-november", () => section("summary", { q: "a1483", month: 11 }));
  assertMeasures(november.value.totals, oracle(byScope("regular", 2026, "A1483", 11)), "A1483 November");
  assert.equal(november.value.totals.rowCount, 6);
  assert.equal(november.value.months[9].rowCount, 32, "Month chart retains October while the detail selection is November");
  assert.equal(november.value.months[10].rowCount, 6);
  const saldos = await measure("saldos-summary", () => section("summary", { scope: "saldos" }));
  assertMeasures(saldos.value.totals, oracle(byScope("saldos")), "SALDOS separated");
  const nextYear = await measure("2027-summary", () => section("summary", { year: 2027 }));
  assertMeasures(nextYear.value.totals, oracle(byScope("regular", 2027)), "delivery year 2027");
  passed("A1483 narrows to 38 rows, delivery months and SALDOS keep distinct totals");

  const facets = await measure("facets-cold", () => section("facets"));
  assert.equal(facets.entry.portfolioSqlCount, 2, "Facets use five dimensions plus a separate indexed year query to stay within D1's observed compound limit");
  const filteredFacets = await measure("facets-reused-after-search", () => section("facets", { q: "a1483", month: 11 }));
  assert.deepEqual(filteredFacets.value.facets, facets.value.facets);
  assert.equal(filteredFacets.entry.portfolioSqlCount, 0, "Search/month must reuse year/scope facet data");
  passed("D1-compatible five-term facets plus years load correctly and reuse the stable filter cache");

  const ranks = await measure("reference-ranking-page-1", () => section("ranking", { dimension: "reference", metric: "value", rankPage: 1, rankPageSize: 20 }));
  const ranks2 = await measure("reference-ranking-page-2", () => section("ranking", { dimension: "reference", metric: "value", rankPage: 2, rankPageSize: 20 }));
  assert.equal(ranks.value.ranking.total, regularOracle.referenceCount);
  assert.equal(ranks.value.ranking.items.length, 20);
  assert.equal(ranks2.value.ranking.items.length, 20);
  assert.equal(new Set([...ranks.value.ranking.items, ...ranks2.value.ranking.items].map(row => row.key)).size, 40);
  assert.ok(ranks.value.ranking.items.every((row, index, rows) => !index || rows[index - 1].balanceValueCents >= row.balanceValueCents));
  assert.equal(ranks.entry.photoSqlCount + ranks2.entry.photoSqlCount, 0, "Rankings must not join the photo catalogue");
  assert.ok(ranks.entry.responseBytes < 32_000);
  const quantities = await measure("reference-ranking-quantity", () => section("ranking", { dimension: "reference", metric: "quantity", rankPage: 1, rankPageSize: 20 }));
  assert.ok(quantities.value.ranking.items.every((row, index, rows) => !index || rows[index - 1].balanceQuantity >= row.balanceQuantity));
  passed("Rankings are paginated, sorted by selected measure and independent of photos");

  const rows = await measure("a1483-rows-page-1", () => section("rows", { q: "a1483", page: 1, pageSize: 20 }));
  const rows2 = await measure("a1483-rows-page-2", () => section("rows", { q: "a1483", page: 2, pageSize: 20 }));
  assert.equal(rows.value.rows.total, 38); assert.equal(rows2.value.rows.total, 38);
  assert.equal(rows.value.rows.items.length, 20); assert.equal(rows2.value.rows.items.length, 18);
  assert.equal(new Set([...rows.value.rows.items, ...rows2.value.rows.items].map(row => row.sourceRow)).size, 38);
  assert.ok([...rows.value.rows.items, ...rows2.value.rows.items].every(row => row.reference === "A1483"));
  assert.ok(rows.entry.responseBytes < 100_000);
  passed("Detail pages preserve all 38 rows without duplicates or oversized response");

  failPhotoQueries = true;
  const degraded = await measure("secondary-photos-unavailable", () => section("rows", { q: "a1483", pageSize: 17 }));
  failPhotoQueries = false;
  assert.equal(degraded.value.rows.total, 38); assert.equal(degraded.value.rows.items.length, 17);
  assert.ok(degraded.value.warnings?.length, "Secondary photo failure must be visible without hiding the rows");
  passed("Unavailable photo enrichment degrades locally without losing the selection");

  await assert.rejects(() => section("summary", {}, "qa-isolated-other-owner"), error => error.status === 404);
  const emptyOwner = await store.getPortfolioSection("qa-isolated-other-owner", { section: "meta" });
  assert.equal(emptyOwner.snapshot, null);
  passed("A warm owner cache cannot expose the position to another owner");

  // Same owner and snapshot IDs, different DB binding. Caches must be scoped to
  // the binding as well as owner, not leak across preview/test runtimes.
  secondDatabase = new DatabaseSync(":memory:");
  for (const filename of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) secondDatabase.exec(fs.readFileSync(path.join(root, "drizzle", filename), "utf8"));
  const single = byScope("regular")[0];
  insertObject(secondDatabase, "portfolio_snapshots", { ...position, total_rows: 1, chunk_count: 1 });
  insertObject(secondDatabase, "portfolio_chunks", { owner_id: owner, snapshot_id: position.id, chunk_index: single.chunk_index,
    content_hash: "qa-isolated-binding", row_count: 1, byte_count: 1, write_token: "qa-isolated-binding" });
  insertObject(secondDatabase, "portfolio_rows", single);
  runtime.DB = adapter(secondDatabase);
  const alternate = await measure("different-db-binding", () => section("summary"));
  assertMeasures(alternate.value.totals, oracle([single]), "different DB binding");
  passed("Cache identity includes the DB binding and cannot return another runtime's totals");

  if (output) { fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n"); }
  console.log(`All ${report.checks.length} portfolio load checks passed; ${report.sourceRows} rows, ${report.products} products and ${report.photoMetadataRows} photo metadata rows.`);
} finally {
  secondDatabase?.close(); sql.close(); fs.rmSync(temporary, { recursive: true, force: true });
}
