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
const csv = loadTs("lib/catalog-csv.ts"), commercial = loadTs("lib/catalog-commercial.ts"), save = loadTs("lib/catalog-save-client.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const item = (reference, variations = [], extra = {}) => ({ id: reference, reference, name: `Peça ${reference}`, category: "", fabric: "", colors: "Preto;Off-white;Branco;Marsala;Marinho", sizes: "P ao GG", collection: "", notes: "", createdAt: "2026-11-10T00:00:00Z", updatedAt: "2026-11-10T00:00:00Z", photoCount: 0, coverUrl: null, photos: [], variations, ...extra });
const variation = (color, quantity, notes = "") => ({ color, quantity, notes });
const catalog = items => ({ id: "test", name: "Demonstração", client: "Cliente teste", notes: "", itemCount: items.length, coverUrl: null, createdAt: "2026-11-10T00:00:00Z", updatedAt: "2026-11-10T00:00:00Z", revision: 1, items });
const group = rows => {
  const grouped = new Map();
  for (const row of rows) {
    const ref = commercial.normalizeCatalogReference(row.reference);
    const product = grouped.get(ref) ?? item(ref);
    product.variations.push(variation(row.color, commercial.parseCatalogQuantity(row.quantityText).value, row.notes));
    grouped.set(ref, product);
  }
  return [...grouped.values()];
};

test("official example: 4 references, 5 colors, 440 pieces, A1341 subtotal200", () => {
  const parsed = csv.parseCatalogCsv(csv.catalogCsvExample());
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.mappingRequired, false); assert.equal(parsed.delimiterAmbiguous, false);
  const products = group(parsed.rows);
  assert.deepEqual(commercial.catalogTotals(products), { references: 4, variations: 5, pieces: 440, incompleteReferences: 0, complete: true });
  assert.equal(commercial.catalogItemTotals(products[0]).pieces, 200);
  assert.equal(csv.catalogCsvTemplate().charCodeAt(0), 0xFEFF);
  assert.equal(csv.parseCatalogCsv(csv.catalogCsvTemplate()).totalRecords, 0);
});
test("quoted delimiters, quotes and physical line origins survive parsing", () => {
  const parsed = csv.parseCatalogCsv('\nReferência;Cor;Quantidade;Observação\r\n0042;Preto/Branco;12;"Olá; comprador\r\nDiz ""sim"""\r\n\r\nB1018@;Azul-Marinho;1;\r\n');
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0].sourceLines, [3]); assert.equal(parsed.rows[0].sourceLineEnd, 4);
  assert.deepEqual(parsed.rows[1].sourceLines, [6]); assert.equal(parsed.rows[0].notes, 'Olá; comprador\nDiz "sim"');
  assert.equal(parsed.rows[0].reference, "0042"); assert.equal(parsed.rows[1].reference, "B1018@");
});
test("comma and tab formats plus reordered safe aliases are accepted", () => {
  for (const delimiter of [",", "\t"]) {
    const parsed = csv.parseCatalogCsv(["Qtd", "Cor", "Ref.", "Obs"].join(delimiter) + "\n" + ["12", "Preto", "B4006#", "Ação"].join(delimiter));
    assert.equal(parsed.delimiter, delimiter); assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.rows[0].reference, "B4006#"); assert.equal(parsed.rows[0].quantityText, "12");
  }
});
test("ambiguous and duplicated headers require explicit mapping; extra fields require acknowledgment", () => {
  const text = "Modelo;Cor;Volume;Observação;Extra\n0042;Preto;12;;X";
  const pending = csv.parseCatalogCsv(text); assert.equal(pending.mappingRequired, true);
  const resolved = csv.parseCatalogCsv(text, { mapping: { reference: 0, color: 1, quantity: 2, notes: 3 }, ignoreUnknownColumns: true });
  assert.equal(resolved.mappingRequired, false); assert.deepEqual(resolved.errors, []); assert.equal(resolved.unknownColumns[0].header, "Extra");
  assert.equal(csv.parseCatalogCsv("Referência;Ref;Cor;Quantidade\nA;A;Preto;1").mappingRequired, true);
  const collision = csv.parseCatalogCsv(text, { mapping: { reference: 0, color: 0, quantity: 2 }, ignoreUnknownColumns: true });
  assert.ok(collision.errors.some(error => error.includes("dois campos")));
});
test("structurally malformed rows and unterminated quotes are never silently discarded", () => {
  for (const line of ['A;Preto;1;extra;extra', 'A;Preto;1;"sem fechamento', 'A;Preto;1;"ok"extra']) {
    const result = csv.parseCatalogCsv("Referência;Cor;Quantidade;Observação\n" + line);
    assert.equal(result.rows.length, 1); assert.ok(result.rows[0].structuralErrors.length > 0);
  }
});
test("strict quantity validation preserves missing data and rejects ambiguous values", () => {
  for (const invalid of ["", null, undefined, "0", "-1", "1.2", "1,2", "1.000", "1,000", "1e3", "1_000", "1 peça", "Infinity", "9007199254740992"]) assert.ok(commercial.parseCatalogQuantity(invalid).error, String(invalid));
  assert.equal(commercial.parseCatalogQuantity(" 00120 ").value, 120);
  assert.equal(commercial.normalizeCatalogReference(" b1018@ "), "B1018@");
  assert.notEqual(commercial.normalizeCatalogReference("0042"), commercial.normalizeCatalogReference("42"));
  assert.equal(commercial.normalizeColorKey("  Preto   Fosco "), "preto fosco");
  assert.notEqual(commercial.normalizeColorKey("Café"), commercial.normalizeColorKey("Cafe"));
});
test("row validation distinguishes absent references, color warnings and compound colors", () => {
  const row = csv.parseCatalogCsv("Referência;Cor;Quantidade;Observação\n0042;Preto/Branco;12;").rows[0];
  assert.equal(csv.validateCatalogCsvRow(row).errors.length, 1);
  const product = item("0042", [], { colors: "Preto/Branco" });
  assert.deepEqual(csv.validateCatalogCsvRow(row, product), { errors: [], warnings: [], quantity: 12 });
  assert.ok(csv.validateCatalogCsvRow({ ...row, color: "Verde" }, product).warnings.length > 0);
  assert.ok(csv.validateCatalogCsvRow({ ...row, color: "Preto, Branco e Verde" }, product).warnings.length > 0);
});
test("UTF-8 is strict and legacy encoding requires confirmation without replacement", async () => {
  const utf = await csv.decodeCatalogCsvFile(new Blob([csv.catalogCsvExample()]));
  assert.equal(utf.encoding, "utf-8"); assert.equal(utf.needsEncodingConfirmation, false);
  const legacy = new Blob([Uint8Array.from([0x43, 0x61, 0x66, 0xe9])]);
  const preview = await csv.decodeCatalogCsvFile(legacy);
  assert.equal(preview.text, "Café"); assert.equal(preview.needsEncodingConfirmation, true);
  assert.equal((await csv.decodeCatalogCsvFile(legacy, "windows-1252")).needsEncodingConfirmation, false);
  await assert.rejects(csv.decodeCatalogCsvFile(legacy, "utf-8"), /UTF-8/);
  await assert.rejects(csv.decodeCatalogCsvFile(new Blob([new Uint8Array(commercial.CATALOG_LIMITS.bytes + 1)])), /5 MiB/);
});
test("merge/sum/replace totals230/330/200 and preserve input plus photo choices", () => {
  const base = [item("A1341", [variation("Preto", 100, "Preservar")], { selectedPhotoIds: ["photo-a"] }), item("A1333", [variation("Branco", 30)])];
  const incoming = [item("A1341", [variation("Preto", 120), variation("Off-white", 80)])];
  const serialized = JSON.stringify(base);
  for (const [mode, expected] of [["merge", 230], ["sum", 330], ["replace", 200]]) {
    const result = commercial.mergeCatalogSelection(base, incoming, mode);
    assert.equal(result.after.pieces, expected); assert.equal(result.items[0].variations[0].notes, "Preservar");
    assert.deepEqual(result.items[0].selectedPhotoIds, ["photo-a"]);
    assert.equal(result.changes.removedReferences, mode === "replace" ? 1 : 0);
  }
  assert.equal(JSON.stringify(base), serialized);
});
test("notes clearing is explicit and a missing column always preserves existing notes", () => {
  const base = [item("A", [variation("Preto", 2, "Nota antiga")])], incoming = [item("A", [variation("Preto", 3)])];
  assert.equal(commercial.mergeCatalogSelection(base, incoming, "merge", { clearEmptyNotes: true }).items[0].variations[0].notes, "");
  assert.equal(commercial.mergeCatalogSelection(base, incoming, "merge", { clearEmptyNotes: true, notesColumnPresent: false }).items[0].variations[0].notes, "Nota antiga");
  incoming[0].variations[0].notes = "Nova nota";
  assert.equal(commercial.mergeCatalogSelection(base, incoming, "merge").items[0].variations[0].notes, "Nova nota");
});
test("missing quantities remain incomplete; adding to an unknown existing quantity blocks", () => {
  const mixed = [item("A", [variation("Preto", 350)]), item("B"), item("C", [variation("Branco", null)])];
  assert.deepEqual(commercial.catalogTotals(mixed), { references: 3, variations: 2, pieces: 350, incompleteReferences: 2, complete: false });
  commercial.validateCatalogSelection(mixed);
  assert.throws(() => commercial.mergeCatalogSelection([mixed[2]], [item("C", [variation("Branco", 20)])], "sum"), /não informada/);
  assert.throws(() => commercial.mergeCatalogSelection(mixed, [], "replace"), /preservada/);
});
test("duplicate variations and unsafe sums are rejected before rendering or saving", () => {
  assert.throws(() => commercial.validateCatalogSelection([item("A", [variation("Preto", 10), variation(" PRETO ", 20)])]), /repetida/);
  assert.throws(() => commercial.catalogTotals([item("A", [variation("Preto", Number.MAX_SAFE_INTEGER)]), item("B", [variation("Branco", 1)])]), /limite numérico/);
  assert.throws(() => commercial.mergeCatalogSelection([item("A", [variation("Preto", Number.MAX_SAFE_INTEGER)])], [item("A", [variation("Preto", 1)])], "sum"), /limite numérico/);
});
test("selected photos preserve order, explicit zero and stable front-first default", () => {
  const photos = ["costas", "frente", "detalhe"].map((view, index) => ({ id: `p${index}`, productId: "A", filename: `${view}.jpg`, view, url: `/api/photos/p${index}`, size: 10 }));
  const product = item("A", [], { photos, photoCount: 3, coverUrl: photos[0].url });
  assert.deepEqual(commercial.catalogSelectedPhotos(product).map(p => p.view), ["frente", "costas", "detalhe"]);
  assert.deepEqual(commercial.catalogSelectedPhotos({ ...product, selectedPhotoIds: [] }), []);
  assert.deepEqual(commercial.catalogSelectedPhotos({ ...product, selectedPhotoIds: ["p2", "missing", "p0"] }).map(p => p.id), ["p2", "p0"]);
});
test("CSV export/import roundtrip preserves texts, variants, quantities and readonly description", () => {
  const original = catalog([item("0042", [variation("Preto/Branco", 12, 'Olá; "cliente"\nSegunda linha'), variation("Azul-Marinho", 4)], { name: "Nome; técnico" }), item("B4006#", [variation("Branco", 7)])]);
  const exported = csv.catalogToCsv(original);
  const parsed = csv.parseCatalogCsv(exported);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.mappingRequired, false);
  assert.equal(parsed.rows[0].description, "Nome; técnico"); assert.equal(parsed.rows[0].notes, original.items[0].variations[0].notes);
  assert.equal(commercial.catalogTotals(group(parsed.rows)).pieces, 23);
  assert.equal(csv.parseCatalogCsv(csv.catalogToCsv(catalog([item("LEGADO")]))).rows[0].quantityText, "");
});
test("spreadsheet consultation profile protects formulas without mutating faithful export", () => {
  const original = catalog([item("B1018@", [variation("Preto", 1, "=1+2")])]);
  assert.equal(csv.catalogCsvNeedsSpreadsheetProtection(original), true);
  const faithful = csv.catalogToCsv(original, "data"), protectedText = csv.catalogToCsv(original, "excel");
  assert.equal(csv.parseCatalogCsv(faithful).rows[0].notes, "=1+2");
  assert.equal(csv.parseCatalogCsv(protectedText).rows[0].notes, "\t=1+2");
  assert.ok(protectedText.includes("B1018@")); assert.equal(original.items[0].variations[0].notes, "=1+2");
});
test("10,000 records over200 references are fully read, validated and totaled", () => {
  const text = csv.catalogCsvTemplate() + Array.from({ length: 10_000 }, (_, index) => `QA${String(Math.floor(index / 50)).padStart(3, "0")};Cor ${index % 50};1;`).join("\n");
  const start = performance.now(), parsed = csv.parseCatalogCsv(text), items = group(parsed.rows);
  commercial.validateCatalogSelection(items);
  assert.equal(parsed.totalRecords, 10_000); assert.equal(parsed.rows.length, 10_000); assert.deepEqual(parsed.errors, []);
  assert.deepEqual(commercial.catalogTotals(items), { references: 200, variations: 10_000, pieces: 10_000, incompleteReferences: 0, complete: true });
  console.log(`  10,000-record parse/group/validation: ${(performance.now() - start).toFixed(1)} ms`);
  const over = csv.parseCatalogCsv(text + "\nQA000;Excedente;1;");
  assert.equal(over.totalRecords, 10_001); assert.equal(over.tooManyRows, true); assert.ok(over.errors.some(error => error.includes("bloqueada")));
  assert.throws(() => commercial.validateCatalogSelection([...items, item("EXTRA")] ), /201 referências/);
});
test("payload chunks preserve surrogate pairs and stay below transport bounds", () => {
  const text = "a".repeat(65_535) + "😀" + "ação".repeat(40_000);
  const chunks = save.splitCatalogSavePayload(text);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) assert.ok(new TextEncoder().encode(chunk).byteLength <= 256 * 1024);
  assert.equal(chunks[0].length, 65_535);
});
test("lost commit response retries the same operation and confirms only after a result", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [], progress = []; let commits = 0;
  const expected = catalog([item("A", [variation("Preto", 10)])]);
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url, body });
    let result;
    if (url.endsWith("/save-operations")) result = { key: body.key, status: "staging", receivedChunks: [] };
    else if (url.includes("/chunks/")) result = { received: true };
    else { commits++; if (commits === 1) throw new TypeError("Lost response after commit"); result = expected; }
    return new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } });
  };
  try {
    const result = await save.saveCatalogSelection({ name: "Teste", client: "", notes: "", items: commercial.catalogSelectionFromProducts(expected.items) }, { idempotencyKey: "operation-idempotent-0001", onProgress: value => progress.push(value) });
    assert.equal(result.id, expected.id); assert.equal(commits, 2);
    assert.equal(calls.filter(call => call.url.endsWith("/save-operations")).length, 1);
    assert.ok(calls.filter(call => call.url.endsWith("/commit")).every(call => call.url.includes("operation-idempotent-0001")));
    assert.equal(progress.at(-1).done, progress.at(-1).total); assert.equal(progress.at(-1).label, "Catálogo salvo.");
  } finally { globalThis.fetch = originalFetch; }
});

let failed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}\n`, error); }
}
console.log(`${tests.length - failed}/${tests.length} commercial catalog tests passed`);
if (failed) process.exitCode = 1;
