import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function loadTs(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = specifier => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const base = specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const resolved = [base, base + ".ts", base + ".tsx"].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    if (!resolved) throw new Error(`Cannot resolve ${specifier}`);
    return loadTs(resolved);
  };
  new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}
const { prepareCatalogCsvContinuation } = loadTs("lib/catalog-review.ts");
const { normalizeCatalogReference, parseCatalogQuantity, validateCatalogSelection, mergeCatalogSelection } = loadTs("lib/catalog-commercial.ts");
const { validateCatalogCsvRow } = loadTs("lib/catalog-csv.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const product = (reference, colors = "Preto") => ({ id: reference, reference, name: `Peça ${reference}`, category: "", fabric: "", colors, sizes: "P ao GG", collection: "", notes: "", createdAt: "2026-11-12T00:00:00Z", updatedAt: "2026-11-12T00:00:00Z", photoCount: 0, coverUrl: null, photos: [] });
const row = (id, reference, color, quantity, notes = "", extra = {}) => ({ id: `row-${id}`, record: id, sourceLines: [id + 1], reference, color, quantityText: String(quantity), notes, structuralErrors: [], ...extra });
const products = (...references) => new Map(references.map(ref => [normalizeCatalogReference(ref), product(ref)]));
const toItems = (rows, masters) => {
  const items = new Map();
  for (const entry of rows) {
    const master = masters.get(normalizeCatalogReference(entry.reference));
    const item = items.get(master.id) ?? { ...master, variations: [] };
    item.variations.push({ color: entry.color.trim(), quantity: parseCatalogQuantity(entry.quantityText).value, notes: entry.notes });
    items.set(item.id, item);
  }
  return [...items.values()];
};

test("screenshot case: P1422 CARAFE 180 + 240 becomes 420 and keeps both origins", () => {
  const plan = prepareCatalogCsvContinuation([row(24, "P1422", "CARAFE", 180), row(25, "P1422", "CARAFE", 240)], products("P1422"));
  assert.deepEqual(plan.errors, []); assert.deepEqual(plan.invalidRows, []);
  assert.equal(plan.rows.length, 1); assert.equal(plan.rows[0].quantityText, "420");
  assert.deepEqual(plan.rows[0].sourceLines, [25, 26]); assert.equal(plan.rows[0].id, "row-24");
  assert.deepEqual(plan.duplicateGroups[0].quantities, [180, 240]); assert.equal(plan.totalPieces, 420);
});
test("four duplicate groups preserve every piece and produce saveable data", () => {
  const refs = ["P1422", "A1018", "B1018@", "B4006#"], masters = products(...refs);
  const source = refs.flatMap((ref, index) => [row(index * 2, ref, "Carafe", 180), row(index * 2 + 1, ref, "CARAFE", 240)]);
  const plan = prepareCatalogCsvContinuation(source, masters);
  assert.equal(plan.sourceRowCount, 8); assert.equal(plan.duplicateGroups.length, 4);
  assert.equal(plan.rows.length, 4); assert.equal(plan.totalPieces, 1680); assert.equal(plan.referenceCount, 4);
  const incoming = toItems(plan.rows, masters);
  validateCatalogSelection(incoming);
  const result = mergeCatalogSelection([], incoming, "replace");
  assert.equal(result.after.pieces, 1680); assert.equal(result.after.variations, 4);
});
test("color warnings remain reviewable but do not remove or block valid rows", () => {
  const masters = products("A1018"), source = [row(1, "A1018", "Marsala", 300)];
  assert.ok(validateCatalogCsvRow(source[0], masters.get("A1018")).warnings.length);
  const plan = prepareCatalogCsvContinuation(source, masters);
  assert.deepEqual(plan.errors, []); assert.deepEqual(plan.invalidRows, []);
  assert.equal(plan.rows[0].color, "Marsala"); assert.equal(plan.totalPieces, 300);
});
test("invalid rows are individually disclosed while valid duplicate rows survive", () => {
  const source = [row(1, "P1422", "Carafe", 180), row(2, "P1422", "CARAFE", 240), row(3, "MISSING", "Preto", 10), row(4, "P1422", "Carafe", "1.000"), row(5, "P1422", "Preto", 1, "", { structuralErrors: ["Delimitador inválido"] })];
  const plan = prepareCatalogCsvContinuation(source, products("P1422"));
  assert.equal(plan.rows.length, 1); assert.equal(plan.rows[0].quantityText, "420");
  assert.equal(plan.invalidRows.length, 3);
  assert.ok(plan.invalidRows[0].errors.some(message => message.includes("não encontrada")));
  assert.ok(plan.invalidRows[1].errors.some(message => message.includes("inteiro positivo")));
  assert.ok(plan.invalidRows[2].errors.includes("Delimitador inválido"));
  assert.deepEqual(plan.invalidRows.map(value => value.row.sourceLines), [[4], [5], [6]]);
});
test("combines distinct notes and retains first labels, order and physical extent", () => {
  const source = [row(1, " p1422 ", " Carafe ", 10, "Atender primeiro", { sourceLineEnd: 5 }), row(2, "P1422", "CARAFE", 20, "Embalar separado", { sourceLines: [8, 9], sourceLineEnd: 12 }), row(3, "P1422", "Carafe", 5, "Atender primeiro")];
  const plan = prepareCatalogCsvContinuation(source, products("P1422"));
  assert.equal(plan.rows[0].reference, " p1422 "); assert.equal(plan.rows[0].color, " Carafe ");
  assert.equal(plan.rows[0].notes, "Atender primeiro\nEmbalar separado");
  assert.deepEqual(plan.rows[0].sourceLines, [2, 8, 9, 4]); assert.equal(plan.rows[0].sourceLineEnd, 12);
  assert.equal(plan.duplicateGroups[0].notesCombined, true); assert.equal(plan.rows[0].quantityText, "35");
});
test("planning and modifying candidate do not mutate source rows or products", () => {
  const source = [row(1, "P1422", "Carafe", 10), row(2, "P1422", "CARAFE", 20), row(3, "P1422", "Preto", 1), row(4, "MISSING", "Preto", 1)], masters = products("P1422");
  const before = JSON.stringify(source), masterBefore = JSON.stringify([...masters]);
  const plan = prepareCatalogCsvContinuation(source, masters);
  plan.rows[0].sourceLines.push(999); plan.rows[1].structuralErrors.push("test"); plan.invalidRows[0].row.sourceLines.push(999);
  assert.equal(JSON.stringify(source), before); assert.equal(JSON.stringify([...masters]), masterBefore);
});
test("duplicate sum overflow blocks and preserves both original candidate rows", () => {
  const source = [row(1, "P1422", "Carafe", Number.MAX_SAFE_INTEGER), row(2, "P1422", "CARAFE", 1)];
  const plan = prepareCatalogCsvContinuation(source, products("P1422"));
  assert.equal(plan.duplicateGroups[0].total, null); assert.equal(plan.totalPieces, null);
  assert.ok(plan.errors.some(message => message.includes("limite numérico seguro")));
  assert.deepEqual(plan.rows, source); assert.equal(plan.invalidRows.length, 0);
});
test("aggregate overflow across different colors is also blocked", () => {
  const plan = prepareCatalogCsvContinuation([row(1, "P1422", "Carafe", Number.MAX_SAFE_INTEGER), row(2, "P1422", "Preto", 1)], products("P1422"));
  assert.equal(plan.totalPieces, null); assert.equal(plan.duplicateGroups.length, 0);
  assert.ok(plan.errors.some(message => message.includes("todas as quantidades")));
});
test("overlong combined notes block without truncating any content", () => {
  const source = [row(1, "P1422", "Carafe", 1, "A".repeat(2100)), row(2, "P1422", "CARAFE", 1, "B".repeat(2100))];
  const plan = prepareCatalogCsvContinuation(source, products("P1422"));
  assert.ok(plan.errors.some(message => message.includes("observações combinadas")));
  assert.deepEqual(plan.rows, source); assert.equal(plan.totalPieces, 2);
});
test("confirmed candidate is stable on subsequent review and draft restoration", () => {
  const masters = products("P1422"), source = [row(1, "P1422", "Carafe", 180, "Primeira"), row(2, "P1422", "CARAFE", 240, "Segunda")];
  const first = prepareCatalogCsvContinuation(source, masters);
  const restored = JSON.parse(JSON.stringify(first.rows));
  const second = prepareCatalogCsvContinuation(restored, masters);
  assert.deepEqual(second.rows, first.rows); assert.deepEqual(second.errors, []);
  assert.equal(second.duplicateGroups.length, 0); assert.equal(second.totalPieces, 420);
});

let passed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); passed++; }
  catch (error) { console.error(`FAIL ${name}`); throw error; }
}
console.log(`${passed}/${tests.length} catalog review checks passed.`);
