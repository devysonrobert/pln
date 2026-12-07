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
const { applyCatalogColors, buildCatalogColorIndex, catalogColorKey } = loadTs("lib/catalog-color-selection.ts");
const { snapshotColor } = loadTs("lib/color-model.ts");
const { catalogSelectionFromProducts, mergeCatalogSelection } = loadTs("lib/catalog-commercial.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const color = (id, name, collection, pantone, hex, extra = {}) => ({ id, name, collection, pantone, hex, internalCode: "", aliases: [], archived: false, revision: 1, origin: "PDF fornecido", notes: "", source: null, issues: [], createdAt: "", updatedAt: "", ...extra });
const blue26 = color("b26", "MARINHO", "INVERNO 2026", "19-3921 TPG", "#0D2B43"), blue27 = color("b27", "MARINHO", "INVERNO 2027", "19-3927 TPG", "#0D2B43");
const piece = (collection = "INVERNO 2027", extra = {}) => ({ id: "p1", reference: "A1018", name: "Careca", fabric: "1/2 MALHA", collection, category: "", colors: "", sizes: "P ao GG", notes: "", createdAt: "", updatedAt: "", coverUrl: null, photoCount: 0, variations: [{color: "Marinho", quantity: 300, notes: ""}], ...extra });
const workspace = (colors = [blue26, blue27], links = []) => ({ colors, links, tables: [], fabrics: [], sources: [] });
test("matching keeps collection-specific Pantone and quantity", () => {
 const items = applyCatalogColors([piece()],buildCatalogColorIndex(workspace()),{});
 assert.equal(items[0].variations[0].colorSnapshot.pantone,"19-3927 TPG"); assert.equal(items[0].variations[0].quantity,300);
});
test("ambiguous name without collection is never auto-linked", () => {
 const items=applyCatalogColors([piece("")],buildCatalogColorIndex(workspace()),{});assert.equal(items[0].variations[0].colorSnapshot,undefined);
});
test("explicit fabric links narrow otherwise exact match", () => {
 const items=applyCatalogColors([piece()],buildCatalogColorIndex(workspace(undefined,[{fabric:"1/2 MALHA",colorId:"b26"}])),{});assert.equal(items[0].variations[0].colorSnapshot,undefined);
});
test("snapshot remains frozen after library edit", () => {
 const old=snapshotColor(blue27), item=piece("INVERNO 2027",{variations:[{color:"Marinho",quantity:300,notes:"",colorSnapshot:old}]});
 const result=applyCatalogColors([item],buildCatalogColorIndex(workspace([{...blue27,revision:2,hex:"#123456"}])),{});
 assert.deepEqual(result[0].variations[0].colorSnapshot,old);
});
test("explicit absence never resolves into arbitrary black", () => {
 const item=piece("INVERNO 2027",{variations:[{color:"Marinho",quantity:300,notes:"",colorSnapshot:null,colorSnapshotDisabled:true}]});
 assert.equal(applyCatalogColors([item],buildCatalogColorIndex(workspace()),{})[0].variations[0].colorSnapshot,null);
});
test("explicit revised association applies without mutating sources", () => {
 const source=[piece()], before=JSON.stringify(source), snapshot=snapshotColor(blue26);
 const result=applyCatalogColors(source,buildCatalogColorIndex(workspace()),{[catalogColorKey("p1","MARINHO")]:snapshot});
 assert.equal(JSON.stringify(source),before);assert.deepEqual(result[0].variations[0].colorSnapshot,snapshot);assert.equal(result[0].variations[0].color,"Marinho");
});
test("same-collection equivalent repeated color resolves deterministically", () => {
 const result=applyCatalogColors([piece()],buildCatalogColorIndex(workspace([blue27,{...blue27,id:"duplicate"}])),{});
 assert.equal(result[0].variations[0].colorSnapshot.colorId,blue27.id);
});
test("similar color names are suggestions only", () => {
 const result=applyCatalogColors([piece("INVERNO 2027",{variations:[{color:"Marinh",quantity:300,notes:""}]})],buildCatalogColorIndex(workspace()),{});
 assert.equal(result[0].variations[0].colorSnapshot,undefined);
});
test("commercial names with different accents keep independent overrides", () => {
 const snapshot=snapshotColor(blue26), item=piece("",{variations:[{color:"Carafe",quantity:180,notes:""},{color:"Carafé",quantity:240,notes:""}]});
 const result=applyCatalogColors([item],buildCatalogColorIndex(workspace()),{[catalogColorKey("p1","Carafe")]:snapshot});
 assert.deepEqual(result[0].variations[0].colorSnapshot,snapshot);assert.equal(result[0].variations[1].colorSnapshot,undefined);assert.equal(result[0].variations[1].quantity,240);
});
test("legacy null is completed from its exact collection without changing quantities", () => {
 const item=piece("Coleção Inverno 27",{variations:[{color:"Marinho",quantity:300,notes:"",colorSnapshot:null}]});
 const result=applyCatalogColors([item],buildCatalogColorIndex(workspace()),{});
 assert.equal(result[0].variations[0].colorSnapshot.colorId,blue27.id);assert.equal(result[0].variations[0].quantity,300);assert.equal(item.variations[0].colorSnapshot,null);
});
test("identical PRETO occurrences resolve with an absent or legacy collection", () => {
 const black=color("black26","PRETO","INVERNO 2026","","#000000"), black27={...black,id:"black27",collection:"INVERNO 2027"};
 for(const collection of ["", "PRONTA ENTREGA"]) {
  const result=applyCatalogColors([piece(collection,{variations:[{color:"Preto",quantity:300,notes:"",colorSnapshot:null}]})],buildCatalogColorIndex(workspace([black27,black])),{});
  assert.equal(result[0].variations[0].colorSnapshot.hex,"#000000");assert.equal(result[0].variations[0].colorSnapshot.pantone,"");
 }
});
test("same Pantone with distinct source HEX stays ambiguous without context", () => {
 const marsala=color("m26","MARSALA","INVERNO 2026","19-1534 TPG","#73282D"), other={...marsala,id:"m27",collection:"ALTO VERÃO 2027",hex:"#54252D"};
 const result=applyCatalogColors([piece("",{variations:[{color:"Marsala",quantity:300,notes:"",colorSnapshot:null}]})],buildCatalogColorIndex(workspace([marsala,other])),{});
 assert.equal(result[0].variations[0].colorSnapshot,null);
});
test("explicit no-sample override is serializable and selection of a sample re-enables it", () => {
 const index=buildCatalogColorIndex(workspace()), key=catalogColorKey("p1","Marinho");
 const disabled=applyCatalogColors([piece()],index,{[key]:null});assert.equal(disabled[0].variations[0].colorSnapshotDisabled,true);assert.equal(disabled[0].variations[0].colorSnapshot,null);
 const enabled=applyCatalogColors(disabled,index,{[key]:snapshotColor(blue27)});assert.equal(enabled[0].variations[0].colorSnapshotDisabled,false);assert.equal(enabled[0].variations[0].colorSnapshot.colorId,blue27.id);
});
test("explicit automatic reset survives all merge modes without resurrecting a prior sample", () => {
 const snapshot=snapshotColor(blue27), current=piece("INVERNO 2027",{variations:[{color:"Marinho",quantity:300,notes:"",colorSnapshot:snapshot}]});
 for(const mode of ["merge","sum","replace"]) {
  const unchanged=mergeCatalogSelection([current],[piece()],mode).items;
  assert.deepEqual(unchanged[0].variations[0].colorSnapshot,snapshot);
  for(const missing of [undefined,null]) {
   const incoming=piece("INVERNO 2027",{variations:[{color:"Marinho",quantity:300,notes:"",colorSnapshot:missing,colorSnapshotDisabled:false}]});
   const result=mergeCatalogSelection([current],[incoming],mode).items;
   const serialized=catalogSelectionFromProducts(result)[0].variations[0];
   assert.equal(serialized.colorSnapshot,missing);assert.equal(serialized.colorSnapshotDisabled,false);
   assert.equal(serialized.quantity,mode==="sum"?600:300);
  }
 }
 assert.deepEqual(current.variations[0].colorSnapshot,snapshot);
});
let passed=0;for(const {name,run} of tests){run();passed++;console.log("PASS "+name)}console.log(`${passed}/${tests.length} catalog color checks passed.`);
