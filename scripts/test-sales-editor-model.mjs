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
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const require = specifier => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    return load([resolved, `${resolved}.ts`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
  };
  new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const model = load("components/sales/sales-editor-model.ts"), money = load("lib/sales-money.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const line = (id, reference, color, quantity, unitPriceCents) => ({ id, position: 0, productId: `product-${reference}`, reference, name: `Peça ${reference}`, fabric: "Malha", sizes: "P ao GG", color, quantity, unitPriceCents, notes: "" });
const form = (color, quantity, price, notes = "") => ({ color, quantity, price, notes });
const draft = (reference, forms) => ({ productId: `product-${reference}`, reference, name: `Peça ${reference}`, fabric: "Malha", sizes: "P ao GG", coverUrl: null, availableColors: "PRETO;BRANCO", expectedProductUpdatedAt: "2026-11-11T12:00:00.000Z", variations: forms.map((value, index) => ({ key: `${reference}-${index}`, ...value })) });
const financial = totals => { const { referenceCount, ...values } = totals; return values; };
const live = (saved, originals = [], edits = {}, removed = new Set(), additions = [], discount = 0, shipping = 0) => model.liveDocumentTotals(saved, originals, edits, removed, additions, discount, shipping);

test("A partial page preserves complete saved monetary aggregates when untouched", () => {
  const all = [line("1", "A", "Preto", 12, 3590), line("2", "B", "Branco", 8, 2500), line("3", "C", "Marinho", 5, 100)];
  const saved = money.calculateSalesTotals(all, 500, 2500), result = live(saved, [all[1]], {}, new Set(), [], 500, 2500);
  assert.deepEqual(result, saved); assert.equal(result.totalCents, 62901);
});

test("Editing one page and adding/removing lines matches recalculating the entire proposal", () => {
  const all = [line("1", "A", "Preto", 12, 3590), line("2", "A", "Branco", 8, 2500), line("3", "B", "Marinho", 5, 100)];
  const saved = money.calculateSalesTotals(all, 0, 0);
  const added = [draft("C", [form("Azul", "10", "35,00")])];
  const result = live(saved, all.slice(0, 2), { "1": form("Preto", "20", "30,00") }, new Set(["2"]), added, 500, 2500);
  const expected = money.calculateSalesTotals([line("1", "A", "Preto", 20, 3000), all[2], line("new", "C", "Azul", 10, 3500)], 500, 2500);
  assert.deepEqual(financial(result), financial(expected)); assert.equal(result.totalCents, 93225); assert.equal(result.knownQuantity, 35);
});

test("Blank quantity/price stay incomplete while an explicit zero price remains known", () => {
  const all = [line("1", "A", "Preto", 2, 0), line("2", "B", "Branco", 10, null), line("3", "C", "Marinho", null, 3590)];
  const saved = money.calculateSalesTotals(all);
  const result = live(saved, [all[0], all[1]], { "1": form("Preto", "3", "0,00"), "2": form("Branco", "", "35,90") });
  assert.equal(result.totalCents, null); assert.equal(result.knownSubtotalCents, 0); assert.equal(result.missingPriceCount, 0); assert.equal(result.missingQuantityCount, 2); assert.equal(result.knownQuantity, 3);
  const parsed = model.parseLineForm(form("  Preto  ", "", "0,00", " anotação "), "A");
  assert.equal(parsed.quantity, null); assert.equal(parsed.unitPriceCents, 0); assert.equal(parsed.color, "Preto"); assert.equal(parsed.notes, "anotação");
});

test("Completing missing fields rounds discount once on the whole subtotal before freight", () => {
  const all = [line("1", "A", "Preto", 1, null), line("2", "B", "Branco", 1, 5)];
  const result = live(money.calculateSalesTotals(all), [all[0]], { "1": form("Preto", "1", "0,05") }, new Set(), [], 1000, 2);
  assert.equal(result.subtotalCents, 10); assert.equal(result.discountCents, 1); assert.equal(result.totalCents, 11);
  assert.equal(result.missingPriceCount, 0); assert.equal(result.missingQuantityCount, 0);
});

test("Removing a pending line reveals the total of remaining complete items", () => {
  const all = [line("1", "A", "Preto", 3, 100), line("2", "B", "", null, null)];
  const result = live(money.calculateSalesTotals(all), [all[1]], {}, new Set(["2"]), [], 500, 10);
  assert.equal(result.lineCount, 1); assert.equal(result.totalCents, 295); assert.equal(result.missingColorCount, 0); assert.equal(result.missingPriceCount, 0); assert.equal(result.missingQuantityCount, 0);
  const empty = live(money.calculateSalesTotals([all[0]]), [all[0]], {}, new Set(["1"]));
  assert.equal(empty.lineCount, 0); assert.equal(empty.totalCents, null); assert.equal(empty.knownSubtotalCents, 0);
});

test("Exact arithmetic retains the last cent close to the safe integer boundary", () => {
  const maximum = Number.MAX_SAFE_INTEGER, original = line("1", "A", "Preto", 1, maximum);
  const result = live(money.calculateSalesTotals([original]), [original], { "1": form("Preto", "1", "90.071.992.547.409,90") }, new Set(), [], 0, 1);
  assert.equal(result.knownSubtotalCents, maximum - 1); assert.equal(result.totalCents, maximum); assert.equal(money.formatBRL(result.totalCents), "R$ 90.071.992.547.409,91");
});

test("Unsafe totals, quantities and line products fail instead of silently losing precision", () => {
  const maximum = Number.MAX_SAFE_INTEGER, original = line("1", "A", "Preto", 1, maximum);
  assert.throws(() => live(money.calculateSalesTotals([original]), [], {}, new Set(), [], 0, 1), /precisão/);
  const quantityMax = line("1", "A", "Preto", maximum, null);
  assert.throws(() => live(money.calculateSalesTotals([quantityMax]), [], {}, new Set(), [draft("B", [form("Azul", "1", "")])]), /precisão/);
  assert.throws(() => live(money.calculateSalesTotals([original]), [original], { "1": form("Preto", String(maximum), "0,02") }), /limite|precisão/);
});

test("Financial preview rejects invalid discount and freight arguments", () => {
  const saved = money.calculateSalesTotals([line("1", "A", "Preto", 1, 100)]);
  for (const discount of [-1, 10001, 0.5, Number.NaN]) assert.throws(() => live(saved, [], {}, new Set(), [], discount, 10000));
  for (const shipping of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => live(saved, [], {}, new Set(), [], 0, shipping));
});

test("Reference count remains authoritative when unloaded pages make membership unknown", () => {
  const all = [line("1", "A", "Preto", 1, 100), line("2", "A", "Branco", 1, 100), line("3", "B", "Marinho", 1, 100)];
  const saved = money.calculateSalesTotals(all);
  const result = live(saved, [all[0]], {}, new Set(["1"]), [draft("C", [form("Azul", "1", "1,00")])]);
  assert.equal(result.referenceCount, 2, "The loaded page cannot determine reference membership on other pages; keep the saved count until server save");
  assert.equal(result.lineCount, 3); assert.equal(result.totalCents, 300);
});

test("Direct DTO preserves typed prices, leading-zero references and source guards", () => {
  const products = [draft("0042", [form("Preto", "012", "1.234,56"), form("Branco", "", "0,00")])];
  const input = model.directLines(products);
  assert.equal(input.length, 2); assert.equal(input[0].expectedReference, "0042"); assert.equal(input[0].expectedProductUpdatedAt, "2026-11-11T12:00:00.000Z");
  assert.equal(input[0].quantity, 12); assert.equal(input[0].unitPriceCents, 123456); assert.equal(input[1].quantity, null); assert.equal(input[1].unitPriceCents, 0);
  const totals = model.draftTotals(products, 0, 0);
  assert.equal(totals.knownSubtotalCents, 1481472); assert.equal(totals.totalCents, null);
});

test("Duplicate normalized colors and invalid typed numbers cannot reach the create DTO", () => {
  assert.throws(() => model.directLines([draft("A", [form("AZUL", "1", "1,00"), form(" azul  ", "1", "1,00")])]), /repetida/);
  assert.throws(() => model.directLines([draft("A", [form("", "", ""), form(" ", "", "")])]), /repetida/);
  assert.throws(() => model.directLines([draft("A", [form("Preto", "1,5", "1,00")])]), /inteiro/);
  assert.throws(() => model.directLines([draft("A", [form("Preto", "1", "-1,00")])]), /Preço|valor|formato/);
});

let failed = 0;
for (const entry of tests) {
  try { entry.run(); process.stdout.write(`PASS ${entry.name}\n`); }
  catch (error) { failed++; process.stderr.write(`FAIL ${entry.name}\n${error.stack || error}\n`); }
}
process.stdout.write(`\n${tests.length - failed}/${tests.length} sales-editor-model tests passed.\n`);
if (failed) process.exitCode = 1;
