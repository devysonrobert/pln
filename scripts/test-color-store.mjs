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
const tests = [];
const test = (name, run) => tests.push({ name, run });
const owner = "colors-qa-owner";
const other = "colors-qa-other";
const timestamp = "2026-11-10T12:00:00.000Z";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const filename of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "drizzle", filename), "utf8"));
  }
  let beforeBatch;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const statement = sql.prepare(this.query);
      const results = statement.all(...this.values).map(row => ({ ...row }));
      return { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS value").get().value) } };
    }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  const database = {
    prepare: query => new Statement(query),
    async batch(statements) {
      if (beforeBatch) { const hook = beforeBatch; beforeBatch = undefined; hook(statements); }
      sql.exec("BEGIN TRANSACTION");
      try { const results = statements.map(statement => statement.execute()); sql.exec("COMMIT"); return results; }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, resolved + ".ts"].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
  }
  const selection = load("lib/catalog-selection-store.ts");
  const store = load("lib/catalog-store.ts");
  function product(id, reference, productOwner = owner) {
    sql.prepare("INSERT INTO products (id, owner_id, reference, name, colors, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, productOwner, reference, "Peça " + reference, "Preto, Branco, Off-white", "Cadastro mestre preservado", timestamp, timestamp);
  }
  ["A1341", "A1333", "B1018@", "B4006#", "0042"].forEach((reference, index) => product("p" + (index + 1), reference));
  product("foreign-product", "A1341", other);
  for (const [id, productId, photoOwner, view] of [["front", "p1", owner, "frente"], ["back", "p1", owner, "costas"], ["other-photo", "foreign-product", other, "frente"]]) {
    sql.prepare("INSERT INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/jpeg', 100, ?, ?, ?)")
      .run(id, photoOwner, productId, id + ".jpg", view, id, id, timestamp);
  }
  async function stage(payload, key = crypto.randomUUID()) {
    const serialized = JSON.stringify(payload);
    const parts = [];
    for (let start = 0; start < serialized.length;) {
      let end = Math.min(start + 64_000, serialized.length);
      if (end < serialized.length && /[\uD800-\uDBFF]/.test(serialized[end - 1])) end--;
      parts.push(serialized.slice(start, end)); start = end;
    }
    await selection.beginCatalogSave(owner, { key, sha256: await selection.selectionPayloadHash(serialized), totalChunks: parts.length, totalBytes: new TextEncoder().encode(serialized).byteLength });
    for (let index = 0; index < parts.length; index++) await selection.putCatalogSaveChunk(owner, key, index, { content: parts[index] });
    return key;
  }
  return { sql, selection, store, load, colors: load("lib/color-store.ts"), csv: load("lib/color-csv.ts"), model: load("lib/color-model.ts"), product, stage, beforeBatch: fn => { beforeBatch = fn; }, close: () => sql.close() };
}

const find = (workspace, name, collection = "Alto Verão 2027") => workspace.colors.find(color => color.name === name && color.collection === collection);
const mutation = (f, action, data = {}) => f.colors.mutateColors(owner, { action, ...data });

test("Seed preserves 46 visible occurrences, Pantone suffixes and unknown fabrics idempotently", async f => {
  await mutation(f, "bootstrap");
  const ws = await f.colors.getColorWorkspace(owner);
  assert.equal(ws.colors.length,46);
  assert.equal(ws.colors.filter(color=>color.pantone).length,37);
  assert.equal(ws.links.length,0);
  assert.equal(ws.colors.filter(color=>color.collection==="Inverno 2027"&&color.name==="PRETO").length,2);
  assert.ok(!ws.colors.some(color=>color.collection==="Inverno 2027"&&color.name==="ARENA"));
  assert.equal(find(ws,"VERMELHO SAVAGE").pantone,"19-1934 TCX");
  assert.equal(find(ws,"LILAS","Inverno 2026").pantone,"15-3807 TPX");
  assert.equal(find(ws,"PRETO").pantone,"");
  assert.equal(find(ws,"CHUMBO").hex,"#4A4B4D");
  await mutation(f,"bootstrap");
  assert.equal((await f.colors.getColorWorkspace(owner)).colors.length,46);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM color_versions").get().n,46);
});

test("Exact resolution respects collection and distinguishes equivalent duplicates from conflicts", async f=>{
  await mutation(f,"bootstrap");const ws=await f.colors.getColorWorkspace(owner);
  assert.equal(f.model.findColorMatch(ws.colors,"marinho"),undefined);
  assert.equal(f.model.findColorMatch(ws.colors,"marinho","INVERNO 2026").pantone,"19-3921 TPG");
  assert.equal(f.model.findColorMatch(ws.colors,"PRETO","Inverno 2027").hex,"#000000");
  assert.equal(f.model.findColorMatch(ws.colors,"MARSALA"),undefined);
  assert.equal(f.model.findColorMatch(ws.colors,"MARSALA","Coleção Inverno 26").hex,"#73282D");
  assert.equal(f.model.findColorMatch(ws.colors,"CAQUI PEDREIRA"),undefined);
  assert.equal(f.model.findColorMatch(ws.colors,"marinh","Inverno 2026"),undefined);
  assert.equal(f.model.normalizePantone("18-1314TPG"),"18-1314 TPG");
});

test("Color versions remain immutable; stale and cross-owner edits are rejected",async f=>{
  await mutation(f,"bootstrap");let ws=await f.colors.getColorWorkspace(owner);const color=find(ws,"MARSALA");
  const update=await mutation(f,"save-color",{color:{...color,hex:"#123456"}});
  const newer=update.workspace.colors.find(item=>item.id===color.id);assert.equal(newer.revision,2);assert.equal(newer.hex,"#123456");
  const versions=await f.colors.getSnapshotMap(owner);assert.equal(versions.get(`${color.id}:1`).hex,color.hex);assert.equal(versions.get(`${color.id}:2`).hex,"#123456");
  await assert.rejects(()=>mutation(f,"save-color",{color:{...color,name:"Stale"}}),error=>error.status===409);
  await assert.rejects(()=>f.colors.mutateColors(other,{action:"save-color",color:{...color,name:"Foreign"}}),error=>error.status===404);
  assert.equal((await f.colors.getColorWorkspace(other)).colors.length,0);
});

test("Saved table snapshots survive library edits; explicit refresh advances them",async f=>{
  await mutation(f,"bootstrap");let ws=await f.colors.getColorWorkspace(owner);const color=find(ws,"CARAFE");
  let result=await mutation(f,"save-table",{table:{name:"Cliente teste",client:"Cliente livre",items:[{colorId:color.id,fabric:"PIQUET"}]}});
  let table=result.workspace.tables.find(item=>item.id===result.tableId);assert.equal(table.items[0].snapshot.hex,color.hex);
  await mutation(f,"save-color",{color:{...color,hex:"#010203"}});
  result=await mutation(f,"save-table",{table:{...table,name:"Título editado"}});table=result.workspace.tables.find(item=>item.id===table.id);assert.equal(table.items[0].snapshot.hex,color.hex);
  result=await mutation(f,"save-table",{table:{...table,refreshColors:true}});table=result.workspace.tables.find(item=>item.id===table.id);assert.equal(table.items[0].snapshot.hex,"#010203");
  const clone=await mutation(f,"save-table",{table:{name:"Cópia",items:table.items}});assert.notEqual(clone.tableId,table.id);
  await assert.rejects(()=>mutation(f,"save-table",{table:{...table,revision:1}}),error=>error.status===409);
});

test("Fabric associations and table snapshots are owner-scoped and canonical",async f=>{
  await mutation(f,"bootstrap");await f.colors.mutateColors(other,{action:"bootstrap"});
  const ws=await f.colors.getColorWorkspace(owner),otherWs=await f.colors.getColorWorkspace(other);const color=find(ws,"CREME"),foreign=find(otherWs,"CREME");
  await mutation(f,"save-links",{fabric:"1/2 MALHA",expectedRevision:0,colorIds:[color.id]});
  await assert.rejects(()=>mutation(f,"save-links",{fabric:"1/2 MALHA",expectedRevision:1,colorIds:[foreign.id]}),error=>error.status===409);
  const result=await mutation(f,"save-table",{table:{name:"Dados originais",items:[{colorId:color.id,fabric:"1/2 MALHA",snapshot:{...f.model.snapshotColor(color),hex:"#FF00FF",name:"Spoof"}}]}});
  const table=result.workspace.tables.find(item=>item.id===result.tableId);assert.equal(table.items[0].snapshot.hex,color.hex);assert.equal(table.items[0].snapshot.name,"CREME");
  await assert.rejects(()=>f.colors.mutateColors(other,{action:"delete-table",id:table.id,revision:table.revision}),error=>error.status===404);
});

test("CSV preview, create and retry are atomic and idempotent",async f=>{
  const parsed=f.csv.parseColorCsv("NomeCor;Pantone;HEX;Tecido\nNOVA COR;12-0602 TPG;#123456;PIQUET\n");assert.equal(parsed.errors.length,0);
  const preview=await mutation(f,"import",{rows:parsed.rows,preview:true});assert.equal(preview.preview.createCount,1);assert.equal((await f.colors.getColorWorkspace(owner)).colors.length,0);
  const imported=await mutation(f,"import",{rows:parsed.rows});assert.equal(imported.created,1);assert.equal(imported.workspace.links.length,1);
  const retry=await mutation(f,"import",{rows:parsed.rows});assert.equal(retry.duplicate,true);assert.equal(retry.workspace.colors.length,1);
  const record=retry.workspace.colors[0];const update=f.csv.parseColorCsv(f.csv.colorsToCsv([{...record,name:"NOVA COR EDITADA"}])).rows;
  const updated=await mutation(f,"import",{rows:update});assert.equal(updated.updated,1);assert.equal(updated.workspace.colors[0].revision,2);
  const updateRetry=await mutation(f,"import",{rows:update});assert.equal(updateRetry.duplicate,true);assert.equal(updateRetry.workspace.colors[0].revision,2);
});

test("Invalid imported ID causes no partial insert",async f=>{
  const parsed=f.csv.parseColorCsv("CorID;VersaoAmostraID;NomeCor\n;;Cor válida\nforeign-id;1;Cor externa\n");
  const preview=await mutation(f,"import",{rows:parsed.rows,preview:true});assert.equal(preview.preview.errors.length,1);
  await assert.rejects(()=>mutation(f,"import",{rows:parsed.rows}),error=>error.status===400);
  assert.equal((await f.colors.getColorWorkspace(owner)).colors.length,0);
});

test("Consolidating repeated PRETO preserves original provenance and table snapshots",async f=>{
  await mutation(f,"bootstrap");const ws=await f.colors.getColorWorkspace(owner);const [target,source]=ws.colors.filter(color=>color.name==="PRETO"&&color.collection==="Inverno 2027");
  await mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:0,colorIds:[source.id]});
  const saved=await mutation(f,"save-table",{table:{name:"Histórico",items:[{colorId:source.id,fabric:"PIQUET"}]}});
  const merged=await mutation(f,"merge-color",{id:source.id,revision:source.revision,targetId:target.id,targetRevision:target.revision});
  assert.equal(merged.workspace.colors.find(color=>color.id===source.id).archived,true);
  assert.equal(merged.workspace.colors.find(color=>color.id===source.id).source.position,source.source.position);
  assert.ok(merged.workspace.links.some(link=>link.colorId===target.id));
  assert.equal(merged.workspace.tables.find(table=>table.id===saved.tableId).items[0].snapshot.colorId,source.id);
});

test("Catalogs persist appearance controls and canonical color versions across edits",async f=>{
  await mutation(f,"bootstrap");const ws=await f.colors.getColorWorkspace(owner);const color=find(ws,"MARSALA");
  f.sql.prepare("UPDATE products SET collection='Alto Verão 2027' WHERE id='p1'").run();
  let catalog=await f.selection.saveCatalogSnapshot(owner,{name:"Cores e fotos",client:"Livre",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:10,notes:""}]}]});
  assert.equal(catalog.presentation.showTechnicalNotes,false);assert.equal(catalog.presentation.showSummary,false);
  assert.equal(catalog.items[0].variations[0].colorSnapshot.hex,color.hex);
  await mutation(f,"save-color",{color:{...color,hex:"#010203"}});
  catalog=await f.selection.saveCatalogSnapshot(owner,{catalogId:catalog.id,baseRevision:catalog.revision,name:catalog.name,client:catalog.client,notes:catalog.notes,items:[{productId:"p1",variations:[{color:"MARSALA",quantity:20,notes:""}]}]});
  assert.equal(catalog.items[0].variations[0].colorSnapshot.hex,color.hex);assert.equal(catalog.items[0].variations[0].quantity,20);
  const master=f.sql.prepare("SELECT notes FROM products WHERE id='p1'").get();assert.equal(master.notes,"Cadastro mestre preservado");
});

test("Legacy null catalog swatches resolve read-only and freeze on the next explicit save",async f=>{
  f.sql.prepare("UPDATE products SET collection='INVERNO 2026',fabric='CANELADO TRICOT' WHERE id='p1'").run();
  const original=await f.selection.saveCatalogSnapshot(owner,{name:"PRONTA ENTREGA",client:"Cliente",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:300,notes:""},{color:"PRETO",quantity:300,notes:""}]}]});
  assert.ok(original.items[0].variations.every(v=>v.colorSnapshot===null));
  assert.equal((await f.colors.getColorWorkspace(owner)).colors.length,0,"Catalog GET must never bootstrap the library.");
  await mutation(f,"bootstrap");const beforeChanges=f.sql.prepare("SELECT total_changes() AS n").get().n;
  const hydrated=await f.store.getCatalog(owner,original.id);
  assert.equal(f.sql.prepare("SELECT total_changes() AS n").get().n,beforeChanges,"GET only enriches the returned presentation.");
  assert.equal(hydrated.revision,original.revision);
  assert.equal(hydrated.items[0].variations[0].colorSnapshot.hex,"#73282D");
  assert.equal(hydrated.items[0].variations[0].colorSnapshot.pantone,"19-1534 TPG");
  assert.equal(hydrated.items[0].variations[1].colorSnapshot.hex,"#000000");
  assert.equal(hydrated.items[0].variations.reduce((sum,v)=>sum+v.quantity,0),600);
  assert.ok(f.sql.prepare("SELECT color_snapshot_json FROM catalog_variations WHERE catalog_id=?").all(original.id).every(row=>row.color_snapshot_json===null));
  const commercial=f.load("lib/catalog-commercial.ts");
  const saved=await f.selection.saveCatalogSnapshot(owner,{catalogId:hydrated.id,baseRevision:hydrated.revision,name:hydrated.name,client:hydrated.client,notes:hydrated.notes,items:commercial.catalogSelectionFromProducts(hydrated.items)});
  const ws=await f.colors.getColorWorkspace(owner);const source=find(ws,"MARSALA","Inverno 2026");
  await mutation(f,"save-color",{color:{...source,hex:"#123456"}});
  const frozen=await f.store.getCatalog(owner,saved.id);
  assert.equal(frozen.items[0].variations[0].colorSnapshot.hex,"#73282D");
  assert.equal(frozen.items[0].variations[0].colorSnapshot.revision,1);
});

test("Explicit no-sample choice survives reads, edits and duplication and can be re-enabled",async f=>{
  await mutation(f,"bootstrap");f.sql.prepare("UPDATE products SET collection='Inverno 2026' WHERE id='p1'").run();
  const original=await f.selection.saveCatalogSnapshot(owner,{name:"Sem amostra",client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:30,notes:"",colorSnapshot:null,colorSnapshotDisabled:true}]}]});
  assert.equal(original.items[0].variations[0].colorSnapshot,null);assert.equal(original.items[0].variations[0].colorSnapshotDisabled,true);
  assert.deepEqual(JSON.parse(f.sql.prepare("SELECT color_snapshot_json AS binding FROM catalog_variations WHERE catalog_id=?").get(original.id).binding),{disabled:true});
  const commercial=f.load("lib/catalog-commercial.ts");
  const copy=await f.selection.saveCatalogSnapshot(owner,{name:"Cópia sem amostra",client:"",notes:"",items:commercial.catalogSelectionFromProducts(original.items)});
  assert.equal(copy.items[0].variations[0].colorSnapshotDisabled,true);
  const updated=await f.selection.saveCatalogSnapshot(owner,{catalogId:original.id,baseRevision:original.revision,name:original.name,client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:40,notes:""}]}]});
  assert.equal(updated.items[0].variations[0].colorSnapshotDisabled,true);assert.equal(updated.items[0].variations[0].quantity,40);
  const enabled=await f.selection.saveCatalogSnapshot(owner,{catalogId:updated.id,baseRevision:updated.revision,name:updated.name,client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:40,notes:"",colorSnapshot:null,colorSnapshotDisabled:false}]}]});
  assert.equal(enabled.items[0].variations[0].colorSnapshot.hex,"#73282D");assert.ok(!enabled.items[0].variations[0].colorSnapshotDisabled);
  await assert.rejects(()=>f.selection.saveCatalogSnapshot(owner,{name:"Inválido",client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:1,notes:"",colorSnapshotDisabled:"yes"}]}]}),error=>error.status===400);
});

test("Legacy conflicting samples stay unresolved and never leak another owner's palette",async f=>{
  await f.colors.mutateColors(other,{action:"bootstrap"});
  const original=await f.selection.saveCatalogSnapshot(owner,{name:"Sem coleção",client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:20,notes:""},{color:"CAQUI PEDREIRA",quantity:10,notes:""}]}]});
  assert.ok(original.items[0].variations.every(v=>v.colorSnapshot===null));
  await mutation(f,"bootstrap");
  const hydrated=await f.store.getCatalog(owner,original.id);
  assert.ok(hydrated.items[0].variations.every(v=>v.colorSnapshot===null));
});

test("Explicit automatic reset re-resolves current sources and does not revive a frozen sample on conflict",async f=>{
  await mutation(f,"bootstrap");f.sql.prepare("UPDATE products SET collection='Inverno 2026' WHERE id='p1'").run();
  const initial={name:"Automático explícito",client:"",notes:"",items:[{productId:"p1",variations:[{color:"MARSALA",quantity:30,notes:""}]}]};
  let catalog=await f.selection.saveCatalogSnapshot(owner,initial);
  const original=catalog.items[0].variations[0].colorSnapshot;
  const source=find(await f.colors.getColorWorkspace(owner),"MARSALA","Inverno 2026");
  await mutation(f,"save-color",{color:{...source,hex:"#123456"}});
  catalog=await f.selection.saveCatalogSnapshot(owner,{...initial,catalogId:catalog.id,baseRevision:catalog.revision});
  assert.deepEqual(catalog.items[0].variations[0].colorSnapshot,original,"An edit without a reset command preserves the frozen sample.");
  const automatic={...initial,items:[{productId:"p1",variations:[{color:"MARSALA",quantity:30,notes:"",colorSnapshotDisabled:false}]}]};
  catalog=await f.selection.saveCatalogSnapshot(owner,{...automatic,catalogId:catalog.id,baseRevision:catalog.revision});
  assert.equal(catalog.items[0].variations[0].colorSnapshot.hex,"#123456");
  assert.equal(catalog.items[0].variations[0].colorSnapshot.revision,2);
  await mutation(f,"save-color",{color:{name:"MARSALA",collection:"Inverno 2026",pantone:source.pantone,hex:"#654321"}});
  assert.equal((await f.store.getCatalog(owner,catalog.id)).items[0].variations[0].colorSnapshot.hex,"#123456","A read still honors the saved snapshot despite a new conflict.");
  catalog=await f.selection.saveCatalogSnapshot(owner,{...automatic,catalogId:catalog.id,baseRevision:catalog.revision});
  assert.equal(catalog.items[0].variations[0].colorSnapshot,null);
  assert.ok(!catalog.items[0].variations[0].colorSnapshotDisabled,"An unresolved automatic choice is not the explicit no-sample sentinel.");
  assert.equal(catalog.items[0].variations[0].quantity,30);
  assert.equal(f.sql.prepare("SELECT color_snapshot_json FROM catalog_variations WHERE catalog_id=?").get(catalog.id).color_snapshot_json,null);
});

test("A concurrent color edit rolls back the entire imported batch",async f=>{
  await mutation(f,"bootstrap");const ws=await f.colors.getColorWorkspace(owner);const color=find(ws,"MARSALA");
  const rows=f.csv.parseColorCsv(`CorID;VersaoAmostraID;NomeCor;HEX\n;;NOVA DO LOTE;#112233\n${color.id};${color.revision};MARSALA EDITADA;#445566\n`).rows;
  const countBefore=f.sql.prepare("SELECT COUNT(*) AS n FROM color_library").get().n;
  f.beforeBatch(()=>f.sql.prepare("UPDATE color_library SET revision=revision+1 WHERE owner_id=? AND id=?").run(owner,color.id));
  await assert.rejects(()=>mutation(f,"import",{rows}),error=>error.status===409);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM color_library").get().n,countBefore);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM color_import_batches").get().n,0);
  assert.equal((await f.colors.getColorWorkspace(owner)).colors.find(item=>item.id===color.id).name,"MARSALA");
});

test("Only color imports opt into 8 MiB JSON and enforce UTF-8/origin boundaries",async f=>{
  const auth=f.load("lib/catalog-auth.ts");const maxBytes=8*1024*1024;
  const json=JSON.stringify({value:"x".repeat(2_100_000)});
  await assert.rejects(()=>auth.readJson(new Request("https://pln.example/api/catalogs",{method:"POST",body:json})),error=>error.status===413);
  assert.equal((await auth.readJson(new Request("https://pln.example/api/colors",{method:"POST",body:json}),{maxBytes})).value.length,2_100_000);
  await assert.rejects(()=>auth.readJson(new Request("https://pln.example/api/colors",{method:"POST",headers:{origin:"https://foreign.example"},body:"{}"}),{maxBytes}),error=>error.status===403);
  const oversized=JSON.stringify({value:"á".repeat(maxBytes/2)});
  await assert.rejects(()=>auth.readJson(new Request("https://pln.example/api/colors",{method:"POST",body:oversized}),{maxBytes,limitMessage:"Limite de 8 MiB."}),error=>error.status===413&&error.message.includes("8 MiB"));
});

test("Fabric set revisions reject stale editors and preserve another tab's links",async f=>{
  await mutation(f,"bootstrap"); const ws=await f.colors.getColorWorkspace(owner), first=find(ws,"CREME"), second=find(ws,"CARAFE");
  const key=f.model.normalizeColorSearch("PIQUET");
  const saved=await mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:0,colorIds:[first.id]});
  assert.equal(saved.workspace.linkRevisions[key],1);
  await assert.rejects(()=>mutation(f,"save-links",{fabric:"piquet",expectedRevision:0,colorIds:[second.id]}),error=>error.status===409);
  assert.deepEqual((await f.colors.getColorWorkspace(owner)).links.map(link=>link.colorId),[first.id]);
  f.beforeBatch(()=>f.sql.prepare("UPDATE color_fabric_revisions SET revision=revision+1 WHERE owner_id=? AND fabric_key=?").run(owner,key));
  await assert.rejects(()=>mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:1,colorIds:[second.id]}),error=>error.status===409);
  assert.deepEqual((await f.colors.getColorWorkspace(owner)).links.map(link=>link.colorId),[first.id]);
  const emptied=await mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:2,colorIds:[]});
  assert.equal(emptied.workspace.linkRevisions[key],3);assert.equal(emptied.workspace.links.length,0);
  await assert.rejects(()=>mutation(f,"save-links",{fabric:"PIQUET",colorIds:[first.id]}),error=>error.status===409);
});

test("Legacy links adopt revisions; imports invalidate open fabric editors without data loss",async f=>{
  await mutation(f,"bootstrap");const ws=await f.colors.getColorWorkspace(owner),color=find(ws,"CREME");
  const key=f.model.normalizeColorSearch("PIQUET");
  f.sql.prepare("INSERT INTO color_fabric_links (owner_id,fabric_key,fabric,color_id) VALUES (?,?,?,?)").run(owner,key,"PIQUET",color.id);
  assert.equal((await f.colors.getColorWorkspace(owner)).linkRevisions[key],undefined);
  await mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:0,colorIds:[color.id]});
  const parsed=f.csv.parseColorCsv("NomeCor;Pantone;HEX;Tecido\nCOR IMPORTADA;12-0602 TPG;#123456;PIQUET\n");
  const imported=await mutation(f,"import",{rows:parsed.rows});
  assert.equal(imported.workspace.linkRevisions[key],2);assert.equal(imported.workspace.links.length,2);
  await assert.rejects(()=>mutation(f,"save-links",{fabric:"PIQUET",expectedRevision:1,colorIds:[]}),error=>error.status===409);
  const retry=await mutation(f,"import",{rows:parsed.rows});assert.equal(retry.workspace.linkRevisions[key],2);
  assert.equal((await f.colors.getColorWorkspace(other)).linkRevisions[key],undefined);
});

let failures=0;
for(const {name,run} of tests){const f=fixture();try{await run(f);console.log("PASS",name);}catch(error){failures++;console.error("FAIL",name,error);}finally{f.close();}}
console.log(`${tests.length-failures}/${tests.length} color persistence tests passed`);
if(failures)process.exitCode=1;
