import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { PDFDocument } from "pdf-lib";

// Regression for legacy catalog color_snapshot_json=NULL. Start with the real
// library seed, resolve it, then inspect actual PDF painting operators and text.
// Application data and remote services are never read or changed by this test.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function loadTs(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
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

const { COLOR_SEED } = loadTs("lib/color-seed.ts");
const { applyCatalogColors, buildCatalogColorIndex, catalogColorKey } = loadTs("lib/catalog-color-selection.ts");
const { snapshotColor } = loadTs("lib/color-model.ts");
const { buildCatalogPdf } = loadTs("lib/catalog-pdf-document.ts");
const { NEW_CATALOG_PRESENTATION, catalogColorPalette } = loadTs("lib/catalog-presentation.ts");
const timestamp = "2026-11-12T12:00:00.000Z";
const colors = COLOR_SEED.map(seed => ({ ...seed, id: `seed-${seed.sourceKey}`, archived: false, revision: 1, createdAt: timestamp, updatedAt: timestamp }));
const workspace = records => ({ colors: records, tables: [], fabrics: [], links: [], sources: [] });
const index = buildCatalogColorIndex(workspace(colors));
const outputDir = path.join(root, "outputs/pdf-color-regression");
fs.mkdirSync(outputDir, { recursive: true });
const options = {
  regularFont: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-Regular.ttf"))),
  boldFont: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-SemiBold.ttf"))),
  logo: { bytes: new Uint8Array(fs.readFileSync(path.join(root, "public/pln-logo-original.png"))), format: "png" },
  loadImage: async () => null,
  yieldControl: async () => new Promise(resolve => setImmediate(resolve)),
};
const piece = (collection = "INVERNO 2026", extra = {}) => ({
  id: "qa-color-pdf-a1018", reference: "A1018", name: "CARECA M/C", category: "", fabric: "CANELADO TRICOT",
  collection, colors: "MARSALA, PRETO", sizes: "P AO GG", notes: "", createdAt: timestamp, updatedAt: timestamp,
  photoCount: 0, coverUrl: null, photos: [],
  variations: [
    { color: "MARSALA", quantity: 300, notes: "", colorSnapshot: null },
    { color: "PRETO", quantity: 300, notes: "", colorSnapshot: null },
  ],
  ...extra,
});
const catalog = (items, presentation = {}) => ({
  id: "qa-legacy-color-pdf", name: "PRONTA ENTREGA", client: "", notes: "", itemCount: items.length,
  coverUrl: null, createdAt: timestamp, updatedAt: timestamp, items,
  presentation: { ...NEW_CATALOG_PRESENTATION, showCollection: false, showCommercialNotes: false, showGeneralNotes: false, showSummary: false, showColorPalette: false, ...presentation },
});
const compact = value => value.normalize("NFC").replace(/\s/g, "");

// Read the PDF content stream, track fill graphics state through q/Q, and inspect
// four-cubic 8pt table and 20pt palette circles. Unlike screenshot or text-only
// assertions, this detects empty circles and explicit no-sample output in both.
const inspectPaintOperators = String.raw`
import json, sys
from pypdf import PdfReader
result=[]
for page_number, page in enumerate(PdfReader(sys.argv[1]).pages, 1):
    state={'fill':[0,0,0]}; stack=[]; points=[]; curves=0; path_ops=[]
    for args, operator in page.get_contents().operations:
        op=operator.decode('ascii')
        if op=='q': stack.append(dict(state))
        elif op=='Q': state=stack.pop()
        elif op=='rg': state['fill']=[float(n) for n in args]
        elif op=='g': state['fill']=[float(args[0])]*3
        elif op in ('m','l'):
            points.append((float(args[0]),float(args[1])))
            path_ops.append(op)
        elif op=='c':
            curves+=1
            points.extend((float(args[i]),float(args[i+1])) for i in range(0,6,2))
            path_ops.append(op)
        elif op=='re':
            x,y,w,h=map(float,args)
            points.extend([(x,y),(x+w,y+h)])
            path_ops.append(op)
        elif op in ('S','s','f','F','f*','B','B*','b','b*','n'):
            if curves==4 and points:
                x0=min(x for x,y in points); x1=max(x for x,y in points)
                y0=min(y for x,y in points); y1=max(y for x,y in points)
                if any(abs(x1-x0-size)<0.01 and abs(y1-y0-size)<0.01 for size in (8,20)):
                    fill=state['fill'] if op in ('f','F','f*','B','B*','b','b*') else None
                    result.append({'page':page_number,'bounds':[x0,y0,x1,y1],
                        'pathOps':path_ops,'paintOp':op,'fillRgb':fill,
                        'hex':('#'+''.join(f'{round(n*255):02X}' for n in fill)) if fill is not None else None})
            points=[]; curves=0; path_ops=[]
print(json.dumps(result))
`;

const evidence = [];
async function inspect(items, name, presentation = {}, expectedPages = 1) {
  const detail = catalog(items, presentation), original = JSON.stringify(detail);
  const bytes = await buildCatalogPdf(detail, options);
  assert.equal(JSON.stringify(detail), original, "PDF generation must not mutate catalog snapshots or quantities");
  const file = path.join(outputDir, name + ".pdf"); fs.writeFileSync(file, bytes);
  const document = await PDFDocument.load(bytes);
  assert.equal(document.getPageCount(), expectedPages, "Only the expected product and optional palette pages may be generated");
  const text = execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8" });
  for (const value of ["A1018", "MARSALA", "PRETO", "CANELADO TRICOT", "P AO GG", "600 peças"]) {
    assert.ok(compact(text).includes(compact(value)), `Missing commercial PDF content: ${value}`);
  }
  assert.equal((compact(text).match(/300/g) || []).length, 2, "Both 300-piece variation quantities must reach the PDF unchanged");
  const circles = JSON.parse(execFileSync("python3", ["-c", inspectPaintOperators, file], { encoding: "utf8" }));
  for (const circle of circles) assert.deepEqual(circle.pathOps, ["m", "c", "c", "c", "c"]);
  evidence.push({ profile: name, file: path.relative(root, file), pages: document.getPageCount(), circles, quantity: 600 });
  return { circles, text, file };
}
function assertFills(circles, expected) {
  assert.deepEqual(circles.map(circle => circle.hex), expected, "PDF circle fills must use the exact selected source HEX values");
  circles.forEach((circle, index) => {
    if (expected[index] === null) {
      assert.equal(circle.paintOp, "S", "Unresolved colors must remain stroke-only, never an invented fill");
    } else {
      assert.equal(circle.paintOp, "B", "Resolved swatches require fill-and-stroke PDF painting");
      const channels = expected[index].slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255);
      circle.fillRgb.forEach((channel, at) => assert.ok(Math.abs(channel - channels[at]) < 1e-7));
    }
  });
}

const tests = [], test = (name, run) => tests.push({ name, run });
for (const [collection, hex, slug] of [
  ["Coleção Inverno 26", "#73282D", "legado-inverno-2026"],
  ["ALTO VERÃO 27", "#54252D", "legado-alto-verao-2027"],
  ["INVERNO 2027", "#41101B", "legado-inverno-2027"],
]) {
  test(`legacy null resolves and paints the actual ${collection} source profile`, async () => {
    const source = [piece(collection)], original = JSON.stringify(source);
    const items = applyCatalogColors(source, index, {});
    assert.equal(JSON.stringify(source), original, "Resolving must not change the legacy input");
    assert.deepEqual(items[0].variations.map(row => row.quantity), [300, 300]);
    assert.equal(items[0].variations[0].colorSnapshot.hex, hex);
    assert.equal(items[0].variations[0].colorSnapshot.pantone, "19-1534 TPG");
    assert.equal(items[0].variations[1].colorSnapshot.hex, "#000000");
    const result = await inspect(items, slug);
    assertFills(result.circles, [hex, "#000000"]);
    assert.ok(result.text.includes("19-1534 TPG"), "The resolved Pantone must be printed with the commercial color");
  });
}
test("explicit no-sample sentinel suppresses both commercial and optional palette circles", async () => {
  const source = piece();
  const overrides = Object.fromEntries(source.variations.map(row => [catalogColorKey(source.id, row.color), null]));
  const disabled = applyCatalogColors([source], index, overrides);
  for (const row of disabled[0].variations) {
    assert.equal(row.colorSnapshotDisabled, true);
    assert.equal(row.colorSnapshot, null);
  }
  const reloaded = applyCatalogColors(JSON.parse(JSON.stringify(disabled)), index, {});
  assert.deepEqual(catalogColorPalette(reloaded), [], "Disabled samples must not produce palette entries or empty fabric groups");
  const result = await inspect(reloaded, "sem-amostra-explicita", { showColorPalette: true }, 2);
  assert.equal(result.circles.length, 0, "Explicit no-sample must not draw circles in either the commercial table or the optional palette");
  assert.ok(result.text.includes("Sem cores selecionadas neste catálogo."));
  for (const name of ["MARSALA", "PRETO"]) assert.equal((result.text.match(new RegExp(`\\b${name}\\b`, "g")) || []).length, 1, "Disabled names belong only in the commercial table");
  assert.ok(!result.text.includes("19-1534 TPG"));
});
test("a valid saved snapshot remains frozen in the PDF after a library edit", async () => {
  const savedColor = colors.find(color => color.name === "MARSALA" && color.collection === "Inverno 2026");
  assert.ok(savedColor);
  const saved = snapshotColor(savedColor), source = piece("INVERNO 2027");
  source.variations[0].colorSnapshot = saved;
  const changed = colors.map(color => color.id === savedColor.id ? { ...color, hex: "#123456", revision: 2 } : color);
  const items = applyCatalogColors([source], buildCatalogColorIndex(workspace(changed)), {});
  assert.deepEqual(items[0].variations[0].colorSnapshot, saved);
  const result = await inspect(items, "snapshot-preservado");
  assertFills(result.circles, ["#73282D", "#000000"]);
  assert.ok(result.text.includes("19-1534 TPG"));
});
test("ambiguous MARSALA with no collection is not guessed while equivalent PRETO resolves", async () => {
  const items = applyCatalogColors([piece("")], index, {});
  assert.equal(items[0].variations[0].colorSnapshot, null);
  assert.equal(items[0].variations[1].colorSnapshot.hex, "#000000");
  const result = await inspect(items, "colecao-ausente-ambigua");
  assertFills(result.circles, [null, "#000000"]);
  assert.ok(!result.text.includes("19-1534 TPG"), "Ambiguous source identity must not print an assumed Pantone");
});

for (const { name, run } of tests) { await run(); console.log("PASS " + name); }
fs.writeFileSync(path.join(outputDir, "pdf-color-evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
console.log(`${tests.length}/${tests.length} end-to-end catalog color PDF checks passed.`);
