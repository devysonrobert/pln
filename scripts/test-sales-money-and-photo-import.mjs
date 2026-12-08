import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const require = specifier => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const base = specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    return load([base, base + ".ts", base + ".tsx"].find(file => fs.existsSync(file) && fs.statSync(file).isFile()));
  };
  new vm.Script(`(function(require,module,exports){\n${js}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const money = load("lib/sales-money.ts"), photos = load("components/catalog/photo-batch-import.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const line = (quantity, price, color = "Preto", reference = "A1341") => ({ reference, color, quantity, unitPriceCents: price });

test("commercial discount rounds once before freight", () => {
  const t = money.calculateSalesTotals([line(3, 101), line(2, 100, "Branco")], 1000, 200);
  assert.equal(t.knownQuantity, 5); assert.equal(t.referenceCount, 1); assert.equal(t.subtotalCents, 503);
  assert.equal(t.discountCents, 50); assert.equal(t.totalCents, 653); money.assertSalesReady(t);
  assert.equal(money.calculateSalesTotals([line(1, 1)], 5000).discountCents, 1);
  assert.equal(money.calculateSalesTotals([line(1, 3)], 5000).totalCents, 1);
});
test("unknown prices and quantities stay distinct from an intentional zero price", () => {
  const t = money.calculateSalesTotals([line(2, 3500), line(null, 1500), line(5, null), line(1, 0)], 500, 1200);
  assert.equal(t.knownQuantity, 8); assert.equal(t.knownSubtotalCents, 7000);
  assert.equal(t.missingPriceCount, 1); assert.equal(t.missingQuantityCount, 1);
  assert.equal(t.subtotalCents, null); assert.equal(t.discountCents, null); assert.equal(t.totalCents, null);
  assert.throws(() => money.assertSalesReady(t), /quantidade e o preço/);
  const free = money.calculateSalesTotals([line(3, 0)]); money.assertSalesReady(free); assert.equal(free.totalCents, 0);
});
test("missing colors block readiness even with a mathematically complete total", () => {
  const t = money.calculateSalesTotals([line(3, 3590, " ")]);
  assert.equal(t.totalCents, 10770); assert.equal(t.missingColorCount, 1);
  assert.throws(() => money.assertSalesReady(t), /Informe a cor/);
  assert.throws(() => money.assertSalesReady(money.calculateSalesTotals([])), /Adicione pelo menos uma referência/);
});
test("arithmetic rejects overflow, fractional quantity, negative money and excess discount", () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const fn of [
    () => money.calculateLineTotal(max, 2),
    () => money.calculateSalesTotals([line(max, null), line(1, null)]),
    () => money.calculateSalesTotals([line(1, max), line(1, 1)]),
    () => money.calculateSalesTotals([line(1, max)], 0, 1),
    () => money.calculateSalesTotals([line(1.5, 100)]),
    () => money.calculateSalesTotals([line(1, -1)]),
    () => money.calculateSalesTotals([line(1, 100)], 10001),
  ]) assert.throws(fn, money.SalesMoneyError);
});
test("large safe prices retain every cent in parsing, output and percent arithmetic", () => {
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(money.formatBRL(max), "R$ 90.071.992.547.409,91");
  assert.equal(money.parseBRLInput(money.formatMoneyInput(max)), max);
  const t = money.calculateSalesTotals([line(1, max)], 5000);
  assert.equal(t.discountCents, 4503599627370496); assert.equal(t.totalCents, 4503599627370495);
});
test("PT-BR entry supports cent precision and rejects ambiguous or scientific input", () => {
  for (const [value, expected] of [["35,90", 3590], ["35.90", 3590], ["1.234,56", 123456], ["R$ 0,00", 0], ["", null], ["  ", null], ["1234", 123400]]) assert.equal(money.parseBRLInput(value), expected);
  for (const value of ["1e3", "-3", "1,234", "12.3456", "NaN", "1 23", "90071992547409,92"]) assert.throws(() => money.parseBRLInput(value));
  assert.equal(money.parsePercentInput("5,50%"), 550); assert.equal(money.parsePercentInput("100"), 10000);
  assert.throws(() => money.parsePercentInput("100,01"));
  assert.equal(money.parseQuantityInput("1.000"), 1000); assert.equal(money.parseQuantityInput(""), null);
  for (const value of ["0", "1.5", "-1", "1e3", "9007199254740992"]) assert.throws(() => money.parseQuantityInput(value));
});
test("business dates use Sao Paulo across UTC midnight", () => {
  assert.equal(money.salesToday(new Date("2026-11-11T02:30:00Z")), "2026-11-10");
  assert.equal(money.salesToday(new Date("2026-11-11T03:30:00Z")), "2026-11-11");
});
test("1,000 pieces and 4,000 photos finish with three bounded uploads and one lookup per reference", async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => Array.from({ length: 4 }, (_, angle) => ({ id: `${i}-${angle}`, reference: `QA${String(i).padStart(4, "0")}` }))).flat();
  let active = 0, max = 0, lookups = 0, progress = 0;
  const complete = new Set();
  const result = await photos.importPhotoBatch(rows, {
    ensureProduct: async reference => { lookups++; await Promise.resolve(); return reference; },
    upload: async (row, id) => { assert.equal(row.reference, id); active++; max = Math.max(max, active); await new Promise(resolve => setImmediate(resolve)); active--; return {}; },
    onResult: (row, result) => { assert.equal(result.status, "done"); assert.ok(!complete.has(row.id)); complete.add(row.id); },
    onProgress: ({ done, total }) => { assert.equal(done, ++progress); assert.equal(total, 4000); },
    shouldStop: () => false,
  });
  assert.equal(lookups, 1000); assert.equal(max, 3); assert.equal(complete.size, 4000);
  assert.deepEqual(result, { added: 4000, duplicates: 0, failed: 0, processed: 4000, total: 4000, stopped: false });
});
test("exceeding the piece/file limit fails before any writes, with no silent truncation", async () => {
  let writes = 0;
  const options = { ensureProduct: async () => { writes++; return "id"; }, upload: async () => ({}), onResult() {}, onProgress() {}, shouldStop: () => false };
  await assert.rejects(photos.importPhotoBatch(Array.from({ length: 1001 }, (_, i) => ({ reference: `QA${i}` })), options), /1.000 peças/);
  await assert.rejects(photos.importPhotoBatch(Array.from({ length: 4001 }, () => ({ reference: "QA" })), options), /4.000 fotos/);
  await assert.rejects(photos.importPhotoBatch([{ reference: " " }], options), /Preencha/);
  assert.equal(writes, 0);
  assert.equal(photos.photoReferenceCount([{ reference: " a001 " }, { reference: "A001" }, { reference: "" }]), 1);
});
test("pause finishes only the three active files; continuing can exclude confirmed files", async () => {
  const rows = Array.from({ length: 12 }, (_, id) => ({ id, reference: `R${id}` }));
  let stop = false; const confirmed = new Set();
  const options = {
    ensureProduct: async reference => reference,
    upload: async () => { await new Promise(resolve => setImmediate(resolve)); return {}; },
    onResult: row => { confirmed.add(row.id); stop = true; }, onProgress() {}, shouldStop: () => stop,
  };
  const first = await photos.importPhotoBatch(rows, options);
  assert.equal(first.processed, 3); assert.equal(first.stopped, true);
  const second = await photos.importPhotoBatch(rows.filter(row => !confirmed.has(row.id)), { ...options, onResult: row => { assert.ok(!confirmed.has(row.id)); confirmed.add(row.id); }, shouldStop: () => false });
  assert.equal(second.processed, 9); assert.equal(second.stopped, false); assert.equal(confirmed.size, 12);
});
test("full-size photos reduce parallel work to one file within the upload byte budget", async () => {
  let active = 0, max = 0;
  await photos.importPhotoBatch(Array.from({ length: 6 }, (_, id) => ({ reference: `LARGE${id}`, file: { size: 15 * 1024 * 1024 } })), {
    ensureProduct: async ref => ref,
    upload: async () => { active++; max = Math.max(max, active); await new Promise(resolve => setImmediate(resolve)); active--; return {}; },
    onResult() {}, onProgress() {}, shouldStop: () => false,
  });
  assert.equal(max, 1);
});
test("upload errors and duplicate files preserve independent per-file outcomes", async () => {
  const results = [];
  const result = await photos.importPhotoBatch([{ reference: "A", id: 1 }, { reference: "A", id: 2 }, { reference: "B", id: 3 }], {
    ensureProduct: async ref => ref,
    upload: async row => { if (row.id === 1) throw new Error("Falha de conexão"); return { duplicate: row.id === 2 }; },
    onResult: (row, state) => results.push({ id: row.id, ...state }), onProgress() {}, shouldStop: () => false,
  });
  assert.equal(result.failed, 1); assert.equal(result.duplicates, 1); assert.equal(result.added, 1);
  assert.equal(results.find(row => row.id === 1).error, "Falha de conexão");
});

let passed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); passed++; }
  catch (error) { console.error(`FAIL ${name}`, error); process.exitCode = 1; }
}
console.log(`${passed}/${tests.length} money and photo-batch tests passed`);
