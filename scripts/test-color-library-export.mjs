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
const { filterColorLibrary, buildColorLibraryExport } = loadTs("lib/color-library-export.ts");
const { prepareColorTableDocument, COLOR_PAGE_WIDTH, COLOR_PAGE_HEIGHT } = loadTs("lib/color-export-document.ts");
const { COLOR_SEED } = loadTs("lib/color-seed.ts");
const now = "2026-11-12T16:00:00Z";
const makeColor = (id, name, collection, pantone, hex, extra = {}) => ({ id, name, collection, pantone, hex, internalCode: "", aliases: [], notes: "", origin: "Fonte de teste", source: null, issues: [], archived: false, revision: 1, createdAt: now, updatedAt: now, ...extra });
const colors = [
 makeColor("m27", "MARSALA", "Alto Verão 2027", "19-1534 TPG", "#4F222B", {aliases:["Vinho"]}),
 makeColor("m26", "MARSALA", "Inverno 2026", "19-1534 TPG", "#71282D"),
 makeColor("p26", "PRETO", "Inverno 2026", "", "#000000"),
 makeColor("c26", "CREME", "Inverno 2026", "12-0602 TPG", "#F4F3EF"),
 makeColor("old", "MARSALA", "Inverno 2027", "19-1534 TPG", "#71282D", {archived:true}),
 makeColor("unknown", "AMOSTRA PENDENTE", "Inverno 2026", "", null),
];
const workspace = {colors, links:[
 {fabric:"1/2 MALHA", colorId:"m27"}, {fabric:"1/2 malha", colorId:"m27"}, {fabric:"PIQUET", colorId:"m27"},
 {fabric:"1/2 MALHA", colorId:"m26"}, {fabric:"PIQUET", colorId:"c26"}, {fabric:"1/2 MALHA", colorId:"old"},
], tables:[], fabrics:["1/2 MALHA", "PIQUET", "SUEDINE"], sources:[]};
const tests = [], test = (name, run) => tests.push({name,run});
test("full library ignores visible filters and includes every active color", () => {
 const result=buildColorLibraryExport(workspace,"all",{fabric:"PIQUET",collection:"Inverno 2026",query:"creme",archived:true},now);
 assert.equal(result.colorCount,5); assert.equal(result.sampleCount,6);
 assert.deepEqual([...new Set(result.table.items.map(i=>i.colorId))].sort(),["c26","m26","m27","p26","unknown"]);
 assert.equal(result.fabricCount,2);assert.equal(result.unlinkedColorCount,2);
});
test("fabric and collection filter uses only actual links", () => {
 const filters={fabric:"1/2 MALHA",collection:"Inverno 2026"};
 const result=buildColorLibraryExport(workspace,"filtered",filters,now);
 assert.deepEqual(result.table.items.map(i=>i.colorId),["m26"]);assert.equal(result.table.items[0].fabric,"1/2 MALHA");
 assert.equal(result.table.items[0].snapshot.hex,"#71282D");
 assert.ok(result.description.includes("Inverno 2026"));assert.ok(result.description.includes("1/2 MALHA"));
});
test("missing fabric links never infer availability from a collection", () => {
 const result=buildColorLibraryExport(workspace,"filtered",{fabric:"SUEDINE",collection:"Inverno 2026"},now);
 assert.equal(result.colorCount,0);assert.equal(result.table.items.length,0);
});
test("collection-only export retains unlinked colors without fabric invention", () => {
 const result=buildColorLibraryExport(workspace,"filtered",{collection:"Inverno 2026"},now);
 assert.equal(result.colorCount,4);assert.equal(result.unlinkedColorCount,2);
 assert.equal(result.table.items.find(i=>i.colorId==="p26").fabric,"");
 assert.equal(result.table.items.find(i=>i.colorId==="unknown").snapshot.hex,null);
});
test("duplicate links collapse and different fabrics remain separate", () => {
 const result=buildColorLibraryExport(workspace,"all",{},now);
 assert.deepEqual(result.table.items.filter(i=>i.colorId==="m27").map(i=>i.fabric).sort(),["1/2 MALHA","PIQUET"]);
 assert.ok(result.summary.includes("5 cores"));assert.ok(result.summary.includes("6 amostras"));
});
test("Pantone, search aliases and archived state match the visible filtered records", () => {
 for(const filters of [{pantone:"without"},{query:"vinho"},{query:"piquet"},{archived:true},{collection:"INVERNO 2026",pantone:"with",fabric:"piquet"}]) {
  const visible=filterColorLibrary(workspace,filters).map(c=>c.id).sort();
  const exported=[...new Set(buildColorLibraryExport(workspace,"filtered",filters,now).table.items.map(i=>i.colorId))].sort();
  assert.deepEqual(exported,visible);
 }
 assert.deepEqual(filterColorLibrary(workspace,{archived:true}).map(c=>c.id),["old"]);
 assert.deepEqual(filterColorLibrary(workspace,{query:"vinho"}).map(c=>c.id),["m27"]);
});
test("export creates a detached snapshot without editing library or saved tables", () => {
 const before=JSON.stringify(workspace), result=buildColorLibraryExport(workspace,"all",{},now);
 result.table.items[0].snapshot.hex="#FFFFFF";result.table.name="Changed export title";
 assert.equal(JSON.stringify(workspace),before);assert.equal(workspace.tables.length,0);
});
const assets={regular:new Uint8Array(fs.readFileSync(path.join(root,"public/fonts/Inter-Regular.ttf"))),bold:new Uint8Array(fs.readFileSync(path.join(root,"public/fonts/Inter-SemiBold.ttf")))};
const sourceColors=COLOR_SEED.map((color,index)=>makeColor(`source-${index}`,color.name,color.collection,color.pantone,color.hex,{origin:color.origin}));
const realLibrary={colors:sourceColors,links:[]};
const output=path.join(root,"outputs/color-qa");fs.mkdirSync(output,{recursive:true});
test("complete source PDF exports all 46 swatches grouped by collection and no false saved revision", async () => {
 const model=buildColorLibraryExport(realLibrary,"all",{},now);
 const result=await prepareColorTableDocument(model.table,{...assets,headerSummary:model.summary,groupByCollection:true});
 const operations=result.pages.flatMap(p=>p.operations), text=operations.filter(op=>op.kind==="text").map(op=>op.text).join("\n");
 assert.equal(operations.filter(op=>op.kind==="rect").length,46);
 assert.ok(text.includes("Alto Verão 2027 · Sem tecido associado"));assert.ok(text.includes("Inverno 2026 · Sem tecido associado"));assert.ok(text.includes("Inverno 2027 · Sem tecido associado"));
 assert.ok(!text.includes("revisão 1"));assert.ok(text.includes("46 cores"));assert.ok(result.pages.length>1);
 for(const op of operations) {
  assert.ok(op.x>=39&&op.x<COLOR_PAGE_WIDTH-39);
  if(op.kind==="text")assert.ok(op.y>=36&&op.y+op.size<COLOR_PAGE_HEIGHT-25);
  if(op.kind==="rect")assert.ok(op.y+op.height<COLOR_PAGE_HEIGHT-72);
 }
 const bytes=await result.document.save();assert.equal((await PDFDocument.load(bytes)).getPageCount(),result.pages.length);
 fs.writeFileSync(path.join(output,"library-complete-v14.pdf"),bytes);
});
test("filtered PDF contains only its actual tissue/collection subset", async () => {
 const model=buildColorLibraryExport(workspace,"filtered",{fabric:"1/2 MALHA",collection:"Inverno 2026"},now);
 const result=await prepareColorTableDocument(model.table,{...assets,headerSummary:model.summary,groupByCollection:true});
 const operations=result.pages.flatMap(p=>p.operations), text=operations.filter(op=>op.kind==="text").map(op=>op.text).join("\n");
 assert.equal(operations.filter(op=>op.kind==="rect").length,1);assert.equal(result.pages.length,1);
 assert.ok(text.includes("MARSALA"));assert.ok(!text.includes("PRETO"));assert.ok(!text.includes("CREME"));
 assert.ok(text.includes("Inverno 2026 · 1/2 MALHA"));assert.equal(operations.find(op=>op.kind==="rect").fill,"#71282D");
 fs.writeFileSync(path.join(output,"library-filtered-v14.pdf"),await result.document.save());
});
let passed=0;for(const {name,run} of tests){await run();passed++;console.log("PASS "+name)}console.log(`${passed}/${tests.length} library export checks passed.`);
