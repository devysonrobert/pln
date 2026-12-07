import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { PDFDocument } from "pdf-lib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const modules = new Map();
function loadTs(relativePath) {
  const filename = path.resolve(root, relativePath);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = specifier => {
    if (!specifier.startsWith(".")) return nativeRequire(specifier);
    const resolved = path.resolve(path.dirname(filename), specifier);
    return loadTs(fs.existsSync(resolved) ? resolved : resolved + ".ts");
  };
  new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename }).runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}
const { prepareColorTableDocument, COLOR_PAGE_WIDTH, COLOR_PAGE_HEIGHT } = loadTs("lib/color-export-document.ts");
const { COLOR_SEED } = loadTs("lib/color-seed.ts");
const assets = { regular: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-Regular.ttf"))), bold: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-SemiBold.ttf"))) };
const items = COLOR_SEED.map((color, index) => ({ colorId: `fixture-${index}`, fabric: `Tecido de validação ${Math.floor(index / 17) + 1}`, snapshot: { colorId: `fixture-${index}`, revision: 1, name: color.name, internalCode: "", pantone: color.pantone, hex: color.hex, collection: color.collection, origin: color.origin } }));
items[0].snapshot.hex = null;
const table = { id: "fixture", name: "Seleção de cores — validação", client: "Cliente de validação", notes: "Amostras de origem preservadas. Tecidos usados somente para verificar a diagramação.", items, archived: false, revision: 2, createdAt: "2026-11-12T12:00:00Z", updatedAt: "2026-11-12T12:00:00Z" };
const original = JSON.stringify(table);
const result = await prepareColorTableDocument(table, assets);
assert.equal(JSON.stringify(table), original, "Export cannot mutate saved presentation attributes");
assert.ok(result.pages.length > 1, "Multiple pages required for 46 samples");
const operations = result.pages.flatMap(page => page.operations);
const swatches = operations.filter(operation => operation.kind === "rect");
assert.equal(swatches.length, 46, "Every selected swatch must be exported");
assert.ok(operations.some(operation => operation.kind === "text" && operation.text === "não definida"), "Missing digital sample must be clearly identified");
for (let i = 1; i < items.length; i++) assert.equal(swatches[i].fill, items[i].snapshot.hex, "Export must keep the stored digital color");
for (const operation of operations) {
  assert.ok(operation.x >= 39 && operation.x < COLOR_PAGE_WIDTH - 39, "Content must stay within horizontal margins");
  if (operation.kind === "rect") assert.ok(operation.y + operation.height < COLOR_PAGE_HEIGHT - 72, "Swatches must not overlap the footer");
  if (operation.kind === "text") assert.ok(operation.y >= 36 && operation.y + operation.size < COLOR_PAGE_HEIGHT - 25, "Text must remain on the page");
}
const bytes = await result.document.save();
assert.equal((await PDFDocument.load(bytes)).getPageCount(), result.pages.length);
const output = path.join(root, "outputs/color-qa");
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, "color-table-qa.pdf"), bytes);
await assert.rejects(prepareColorTableDocument({ ...table, items: [] }, assets), /Adicione/);
const aborted = new AbortController(); aborted.abort();
await assert.rejects(prepareColorTableDocument(table, { ...assets, signal: aborted.signal }));
console.log(JSON.stringify({ passed: true, samples: swatches.length, pages: result.pages.length, file: path.join(output, "color-table-qa.pdf") }));
