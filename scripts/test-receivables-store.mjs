import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),nativeRequire=createRequire(import.meta.url);
const owner="finance-test-owner",other="finance-test-other";
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
const tests=[],test=(name,run)=>tests.push({name,run});
function record(sourceRow=2,overrides={}) {return {sourceRow,values:{CODIGO_EMPRESA:"4",NOME_EMPRESA:"Emissora Ltda",NOME_FANTASIA:"PLANE",CNPJ_CPF:"12345678000100",NOME_CLIENTE:"Cliente de Teste Ltda",GRU_ECO:"9",GRU_ECONOMICO:"GRUPO TESTE",REPRESENTANTE:"REP TESTE",NOTAFISCAL:"100",PEDIDOVENDA:"55",PEDIDOCLIENTE:"PC55",DATAEMISSAO:"01/11/2026",DATAVENCTO:"06/12/2026",DATAPRORROGACAO:"",CODCANCELAMENTO:"0",DESCCODCANCELAMENTO:"",DUPLICATA:`100-${sourceRow-1}`,TIPOTITULO:"01 - BOLETO FATURAMENTO",PORTADOR:"000 - .",POSICAO:"00 - NAO DEFINIDO",VALORDUPLICATA:"100,50",SALDODUPLICATA:"100,50",...overrides}};}
const selection=(sourceRow=2,overrides={})=>({sourceRow,values:{NOME_FANTASIA:"PLANE",NOTAFISCAL:"100",...overrides}});
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");for(const name of fs.readdirSync(path.join(root,"drizzle")).filter(n=>n.endsWith(".sql")).sort())sql.exec(fs.readFileSync(path.join(root,"drizzle",name),"utf8"));
 let beforeBatch,lost=false,queries=[];
 class Statement{constructor(query,values=[]){this.query=query;this.values=values;}bind(...values){return new Statement(this.query,values);}execute(){assert.ok(this.values.length<=100,"D1 parameter maximum");assert.ok((this.query.match(/\b(?:UNION(?:\s+ALL)?|INTERSECT|EXCEPT)\b/gi)||[]).length<5,"D1 compound limit");if(/\b(?:LIKE|GLOB)\s+\?/i.test(this.query))for(const value of this.values)if(typeof value==="string"&&value.startsWith("%")&&value.endsWith("%"))assert.ok(Buffer.byteLength(value)<=50,"D1 LIKE/GLOB pattern maximum");const start=performance.now();const results=sql.prepare(this.query).all(...this.values).map(row=>({...row}));queries.push({ms:performance.now()-start,rows:results.length,bytes:JSON.stringify(results).length});return {results,success:true,meta:{changes:Number(sql.prepare("SELECT changes() AS n").get().n)}};}async all(){return this.execute();}async first(key){const r=this.execute().results[0];return key?r?.[key]??null:r??null;}async run(){return this.execute();}}
 const database={prepare:q=>new Statement(q),async batch(statements){if(beforeBatch){const h=beforeBatch;beforeBatch=undefined;h();}sql.exec("BEGIN TRANSACTION");let result;try{result=statements.map(s=>s.execute());sql.exec("COMMIT");}catch(e){sql.exec("ROLLBACK");throw e;}if(lost){lost=false;throw new Error("Lost response after commit");}return result;}};
 const modules=new Map();function load(relative){const filename=path.resolve(root,relative);if(modules.has(filename))return modules.get(filename).exports;const module={exports:{}};modules.set(filename,module);const source=ts.transpileModule(fs.readFileSync(filename,"utf8"),{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;const require=s=>{if(s==="cloudflare:workers")return {env:{DB:database}};if(!s.startsWith(".")&&!s.startsWith("@/"))return nativeRequire(s);const p=s.startsWith("@/")?path.resolve(root,s.slice(2)):path.resolve(path.dirname(filename),s);return load([p,`${p}.ts`].find(x=>fs.existsSync(x)&&fs.statSync(x).isFile()));};new vm.Script(`(function(require,module,exports){${source}\n})`,{filename}).runInThisContext()(require,module,module.exports);return module.exports;}
 const store=load("lib/receivables-store.ts"),parser=load("lib/receivables-csv.ts");
 async function begin(records,kind="base",overrides={},actor=owner){const context=await store.getReceivablesContext(actor);const input={kind,fileName:`fixture-${kind}.csv`,fileHash:await digest(JSON.stringify(records)),asOfDate:"2026-11-19",encoding:"UTF-8",headers:Object.keys(records[0].values),totalRows:records.length,chunkCount:Math.ceil(records.length/250),expectedRevision:context.revision,...overrides};return {input,status:await store.beginReceivablesImport(actor,input)};}
 async function stage(records,kind="base",overrides={},actor=owner){const r=await begin(records,kind,overrides,actor);for(let i=0;i<r.input.chunkCount;i++)await store.putReceivablesChunk(actor,r.status.snapshot.id,i,{records:records.slice(i*250,(i+1)*250)});return r;}
 async function imported(records,kind="base",overrides={},actor=owner){const r=await stage(records,kind,overrides,actor);const context=await store.getReceivablesContext(actor);return store.commitReceivablesImport(actor,r.status.snapshot.id,{expectedRevision:context.revision});}
 const get=(section,filters={},actor=owner)=>store.getReceivablesSection(actor,section,{asOfDate:"2026-11-19",...filters});
 const mutate=async changes=>{const c=await store.getReceivablesContext(owner);return store.mutateReceivablesSelection(owner,{expectedRevision:c.revision,baseId:c.baseId,selectionId:c.selectionId||undefined,changes});};
 return {sql,store,parser,begin,stage,imported,get,mutate,beforeBatch:fn=>beforeBatch=fn,loseResponse:()=>lost=true,queries:()=>queries,clearQueries:()=>queries=[],close:()=>sql.close()};
}
const rejects409=fn=>assert.rejects(fn,e=>e.status===409);

test("staging, incomplete upload, resume, idempotent chunks and lost commit response",async f=>{
 const rows=Array.from({length:251},(_,i)=>record(i+2));const {status}=await f.begin(rows);
 await f.store.putReceivablesChunk(owner,status.snapshot.id,0,{records:rows.slice(0,250)});
 assert.equal((await f.get("context")).base,null);assert.equal((await f.store.reviewReceivablesImport(owner,status.snapshot.id)).ready,false);
 await rejects409(()=>f.store.commitReceivablesImport(owner,status.snapshot.id,{expectedRevision:0}));
 const again=await f.begin(rows);assert.equal(again.status.snapshot.id,status.snapshot.id);assert.deepEqual(again.status.receivedChunks,[0]);
 f.loseResponse();await assert.rejects(()=>f.store.putReceivablesChunk(owner,status.snapshot.id,1,{records:rows.slice(250)}),/Lost response/);
 await f.store.putReceivablesChunk(owner,status.snapshot.id,1,{records:rows.slice(250)});
 f.loseResponse();await assert.rejects(()=>f.store.commitReceivablesImport(owner,status.snapshot.id,{expectedRevision:0}),/Lost response/);
 const c=await f.store.commitReceivablesImport(owner,status.snapshot.id,{expectedRevision:0});assert.equal(c.revision,1);
 assert.equal((await f.get("titles",{scope:"all"})).total,251);
});
test("duplicate selection rows never multiply parcels, issuers, or title types",async f=>{
 await f.imported([record(2),record(3),record(4,{TIPOTITULO:"30 - NEGOCIACAO DE PEDIDO",DUPLICATA:"C100-1",SALDODUPLICATA:"10,00"}),record(5,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"PLN CONFECCOES",DUPLICATA:"100-1"})]);
 const staged=await f.stage([selection(2),selection(3),selection(4)],"selection");const review=await f.store.reviewReceivablesImport(owner,staged.status.snapshot.id);
 assert.equal(review.uniqueEntries,1);assert.equal(review.duplicates,2);assert.equal(review.selectedTitleCount,3);assert.equal(review.selectedBalanceCents,21100);
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:1});const sum=await f.get("summary",{month:"2026-12"});assert.equal(sum.balanceCents,21100);assert.equal(sum.noteCount,1);assert.equal(sum.monthCents,21100);assert.equal(sum.coversWholeBase,false);
 assert.equal((await f.get("titles",{titleType:"30"})).total,1);assert.equal((await f.get("titles",{scope:"unselected"})).total,1);
});
test("explicit import mappings reconcile issuer names without rewriting old imports or matching the same NF across issuers",async f=>{
 await f.imported([
  record(2,{NOME_FANTASIA:"EMPRESA ALFA"}),record(3,{NOME_FANTASIA:"EMPRESA ALFA"}),
  record(4,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"INDUSTRIA BETA",DUPLICATA:"100-1",VALORDUPLICATA:"200,00",SALDODUPLICATA:"200,00"}),
  record(5,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"INDUSTRIA BETA",DUPLICATA:"100-2",VALORDUPLICATA:"50,00",SALDODUPLICATA:"50,00"}),
  record(6,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"INDUSTRIA BETA",NOTAFISCAL:"101",DUPLICATA:"101-1",VALORDUPLICATA:"150,00",SALDODUPLICATA:"150,00"}),
 ]);
 const rows=[selection(2,{NOME_FANTASIA:"EMPRESA ALFA"}),selection(3,{NOME_FANTASIA:"Marca Curta",NOTAFISCAL:"00100"}),selection(4,{NOME_FANTASIA:"Marca Curta",NOTAFISCAL:"101",DUPLICATA:"101-1"}),selection(5,{NOME_FANTASIA:"Marca Curta",NOTAFISCAL:"101",DUPLICATA:"101-1"}),selection(6,{NOME_FANTASIA:"Marca Curta",NOTAFISCAL:"999"})];
 const original=await f.imported(rows,"selection"),oldId=original.selectionId;
 assert.equal((await f.get("summary")).balanceCents,20100);
 assert.equal((await f.get("summary")).selectionUnmatchedCount,3);
 const oldRows=f.sql.prepare("SELECT * FROM receivables_selection_items WHERE owner_id=? AND selection_id=? ORDER BY entry_key").all(owner,oldId);
 const mapped=await f.stage(rows,"selection",{companyMappings:[{inputAlias:"  MARCA-CURTA  ",companyCode:"012"}]});
 assert.notEqual(mapped.status.snapshot.id,oldId);
 assert.equal(mapped.status.snapshot.fileHash,original.selection.fileHash,"file identity remains the unmodified CSV hash");
 assert.deepEqual(mapped.status.snapshot.companyMappings,[{inputAlias:"marca curta",companyCode:"12",companyAlias:"INDUSTRIA BETA"}]);
 const review=await f.store.reviewReceivablesImport(owner,mapped.status.snapshot.id);
 assert.equal(review.uniqueEntries,4);assert.equal(review.duplicates,1);assert.equal(review.selectedTitleCount,5);assert.equal(review.selectedBalanceCents,60100);assert.equal(review.unmatchedCount,1);assert.equal(review.ambiguousCount,0);
 assert.match(review.examples[0].reason,/Nota fiscal não encontrada/);
 const mappedRow=f.sql.prepare("SELECT company_code,company_alias,company_alias_key,note,note_key,duplicata FROM receivables_selection_items WHERE owner_id=? AND selection_id=? AND note_key='100' AND company_code='12'").get(owner,mapped.status.snapshot.id);
 assert.deepEqual({...mappedRow},{company_code:"12",company_alias:"Marca Curta",company_alias_key:"marca curta",note:"00100",note_key:"100",duplicata:""});
 const current=await f.store.commitReceivablesImport(owner,mapped.status.snapshot.id,{expectedRevision:original.revision});
 const sum=await f.get("summary");assert.equal(sum.balanceCents,60100);assert.equal(sum.titleCount,5);assert.equal(sum.selectionUnmatchedCount,1);assert.equal(sum.selectionAmbiguousCount,0);
 assert.equal((await f.get("summary",{company:"4"})).balanceCents,20100);assert.equal((await f.get("summary",{company:"12"})).balanceCents,40000);
 const filtered=await f.get("summary",{q:"not-found",month:"2027-05"});assert.equal(filtered.titleCount,0);assert.equal(filtered.selectionUnmatchedCount,1,"missing-selection diagnostics survive unrelated filters");
 assert.deepEqual(f.sql.prepare("SELECT * FROM receivables_selection_items WHERE owner_id=? AND selection_id=? ORDER BY entry_key").all(owner,oldId),oldRows);
 assert.equal((await f.get("summary",{selectionId:oldId})).balanceCents,20100,"the original selection remains auditable");
 assert.deepEqual((await f.store.getReceivablesImportStatus(owner,oldId)).snapshot.companyMappings,[]);
 assert.deepEqual((await f.get("history")).snapshots.find(s=>s.id===current.selectionId).companyMappings,mapped.status.snapshot.companyMappings);
 const retry=await f.begin(rows,"selection",{companyMappings:[{inputAlias:"marca curta",companyCode:"12"}],expectedRevision:original.revision});
 assert.equal(retry.status.snapshot.id,current.selectionId);assert.equal(retry.status.alreadyImported,true);assert.equal((await f.get("context")).revision,current.revision);
 const different=await f.stage(rows,"selection",{companyMappings:[{inputAlias:"marca curta",companyCode:"4"}]});
 assert.notEqual(different.status.snapshot.id,current.selectionId);const another=await f.store.reviewReceivablesImport(owner,different.status.snapshot.id);assert.equal(another.selectedTitleCount,2);assert.equal(another.selectedBalanceCents,20100,"a mapping never matches a note across every issuer");
});
test("mapping identity is canonical, resumable after a lost response, and empty mappings preserve legacy imports",async f=>{
 await f.imported([record(2),record(3,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"INDUSTRIA BETA",DUPLICATA:"100-1"})]);
 const rows=[selection(2,{NOME_FANTASIA:"Marca A"}),selection(3,{NOME_FANTASIA:"Marca B"})],maps=[{inputAlias:"Marca B",companyCode:"12"},{inputAlias:"Marca A",companyCode:"4"}];
 f.loseResponse();await assert.rejects(()=>f.begin(rows,"selection",{companyMappings:maps}),/Lost response/);
 const first=await f.begin(rows,"selection",{companyMappings:[{inputAlias:"marcá a",companyCode:"04"},{inputAlias:"marca-b",companyCode:"12"},{inputAlias:"Marca A",companyCode:"4"}]});
 assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM receivables_snapshots WHERE owner_id=? AND kind='selection'").get(owner).n,1);
 f.loseResponse();await assert.rejects(()=>f.store.putReceivablesChunk(owner,first.status.snapshot.id,0,{records:rows}),/Lost response/);
 await f.store.putReceivablesChunk(owner,first.status.snapshot.id,0,{records:rows});
 f.loseResponse();await assert.rejects(()=>f.store.commitReceivablesImport(owner,first.status.snapshot.id,{expectedRevision:1}),/Lost response/);
 const retry=await f.begin(rows,"selection",{companyMappings:maps,expectedRevision:1});assert.equal(retry.status.snapshot.id,first.status.snapshot.id);assert.equal(retry.status.alreadyImported,true);
 assert.equal((await f.get("summary")).titleCount,2);assert.equal((await f.get("context")).revision,2);
 const oldRows=[selection(2)];const noMap=await f.imported(oldRows,"selection");const noMapRetry=await f.begin(oldRows,"selection",{companyMappings:[]});assert.equal(noMapRetry.status.snapshot.id,noMap.selectionId);assert.deepEqual(noMapRetry.status.snapshot.companyMappings,[]);
 assert.equal(f.sql.prepare("SELECT company_mappings_json AS mapping FROM receivables_snapshots WHERE id=?").get(noMap.selectionId).mapping,"[]");
 assert.equal((await f.get("summary",{selectionId:"none"})).selectionUnmatchedCount,0);
});
test("company destinations are owner-scoped and require explicit, non-conflicting mapping and current revision",async f=>{
 await f.imported([record(2)]);await f.imported([record(2,{CODIGO_EMPRESA:"77",NOME_FANTASIA:"OTHER OWNER"})],"base",{},other);
 const rows=[selection(2,{NOME_FANTASIA:"Short"})],valid={companyMappings:[{inputAlias:"Short",companyCode:"4"}]};
 await rejects409(()=>f.begin(rows,"selection",{companyMappings:[{inputAlias:"Short",companyCode:"77"}]}));
 await rejects409(()=>f.begin(rows,"selection",{companyMappings:[{inputAlias:"Short",companyCode:"999"}]}));
 await assert.rejects(()=>f.begin(rows,"selection",{companyMappings:[{inputAlias:"Short",companyCode:"4"},{inputAlias:"SHORT",companyCode:"12"}]}),/duas empresas/);
 await assert.rejects(()=>f.begin(rows,"selection",{companyMappings:[{inputAlias:"---",companyCode:"4"}]}),/nome fantasia/);
 await assert.rejects(()=>f.begin(rows,"selection",{companyMappings:{inputAlias:"Short",companyCode:"4"}}),/inválidos/);
 await rejects409(()=>f.begin(rows,"selection",{...valid,expectedRevision:0}));
 await assert.rejects(()=>f.begin([record(2)],"base",valid),/apenas na lista/);
 assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM receivables_snapshots WHERE owner_id=? AND kind='selection'").get(owner).n,0,"invalid mappings cannot create a partial selection");
 const staged=await f.stage(rows,"selection",valid);
 await f.imported([record(2,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"OTHER CURRENT ISSUER"})]);
 await rejects409(()=>f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:(2)}));
 assert.equal((await f.store.getReceivablesImportStatus(owner,staged.status.snapshot.id)).snapshot.status,"staging","the destination is revalidated when the active base changes");
 assert.equal((await f.get("context")).selectionId,null);
});
test("diagnostics distinguish an unknown issuer, absent NF, absent parcel and ambiguous issuer",async f=>{
 await f.imported([record(2),record(3,{CODIGO_EMPRESA:"12",NOME_FANTASIA:"AMBIGUOUS",DUPLICATA:"100-1"}),record(4,{CODIGO_EMPRESA:"13",NOME_FANTASIA:"AMBIGUOUS",DUPLICATA:"100-1"})]);
 const staged=await f.stage([selection(2,{NOME_FANTASIA:"UNKNOWN"}),selection(3,{NOTAFISCAL:"999"}),selection(4,{DUPLICATA:"absent-parcel"}),selection(5,{NOME_FANTASIA:"AMBIGUOUS"})],"selection");
 const review=await f.store.reviewReceivablesImport(owner,staged.status.snapshot.id);
 assert.equal(review.unmatchedCount,3);assert.equal(review.ambiguousCount,1);
 assert.match(review.examples.find(row=>row.company==="UNKNOWN").reason,/Empresa emissora não identificada/);
 assert.match(review.examples.find(row=>row.note==="999").reason,/Nota fiscal não encontrada/);
 assert.match(review.examples.find(row=>row.duplicata==="absent-parcel").reason,/Nota ou parcela não encontrada/);
 assert.match(review.examples.find(row=>row.company==="AMBIGUOUS").reason,/mais de uma empresa/);
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:1});
 const sum=await f.get("summary");assert.equal(sum.selectionUnmatchedCount,3);assert.equal(sum.selectionAmbiguousCount,1);
});
test("missing economic group uses four distinct client legal names, not a shared bucket",async f=>{
 const rows=Array.from({length:4},(_,i)=>record(i+2,{GRU_ECO:"0",GRU_ECONOMICO:".",CNPJ_CPF:`12345678000${i}00`,NOME_CLIENTE:`Cliente Legal ${i}`}));await f.imported(rows);await f.imported([selection()],"selection");
 const m=await f.get("matrix",{month:"2026-12"});assert.equal(m.groupCount,4);assert.equal(m.rows.every(r=>r.isClient),true);assert.equal(new Set(m.rows.map(r=>r.groupKey)).size,4);assert.equal(m.rows.some(r=>r.group==="Sem grupo"),false);assert.equal(m.totalCents,40200);
});
test("prorogation, overdue cutoff, clipped Monday–Sunday weeks and strict sums",async f=>{
 await f.imported([record(2,{DATAVENCTO:"01/11/2026",DATAPRORROGACAO:"02/12/2026"}),record(3,{DATAVENCTO:"06/12/2026"}),record(4,{DATAVENCTO:"07/12/2026"}),record(5,{DATAVENCTO:"31/12/2026"}),record(6,{DATAVENCTO:"01/01/2027"}),record(7,{DATAVENCTO:"18/11/2026"}),record(8,{DATAVENCTO:"19/11/2026"})]);await f.imported([selection()],"selection");
 const m=await f.get("matrix",{month:"2026-12"});assert.deepEqual(m.weeks.map(w=>[w.from,w.to]),[["2026-12-01","2026-12-06"],["2026-12-07","2026-12-13"],["2026-12-14","2026-12-20"],["2026-12-21","2026-12-27"],["2026-12-28","2026-12-31"]]);assert.deepEqual(m.totals,[20100,10050,0,0,10050]);assert.equal(m.totalCents,m.totals.reduce((a,b)=>a+b,0));
 const s=await f.get("summary",{month:"2026-12"});assert.equal(s.overdueCents,10050);assert.equal(s.todayCents,10050);assert.equal(s.monthCents,40200);assert.equal(s.monthRemainingCents,40200);
 assert.deepEqual((await f.get("facets")).years,[2026,2027]);assert.equal((await f.get("titles",{from:"2026-12-01",to:"2026-12-06"})).total,2);
});
test("one parcel can be excluded, note actions reset descendants, and explicit reinclude works",async f=>{
 await f.imported([record(2),record(3)]);await f.imported([selection()],"selection");
 const c={companyCode:"4",noteKey:"100",duplicataKey:"100-1",titleTypeKey:"1"};
 await f.mutate([{...c,selected:false}]);assert.equal((await f.get("summary")).titleCount,1);
 await f.mutate([{companyCode:"4",noteKey:"100",selected:false}]);assert.equal((await f.get("summary")).titleCount,0);
 await f.mutate([{...c,selected:true}]);assert.equal((await f.get("summary")).titleCount,1);
 await f.mutate([{companyCode:"4",noteKey:"100",selected:true}]);assert.equal((await f.get("summary")).titleCount,2);
});
test("source refresh reuses selection; missing titles are absent, never automatically marked paid",async f=>{
 const old=await f.imported([record(2),record(3)]);await f.imported([selection()],"selection");const initial=await f.get("context");
 const newer=await f.stage([record(2,{SALDODUPLICATA:"50,00"})]);const review=await f.store.reviewReceivablesImport(owner,newer.status.snapshot.id);assert.ok(review.warnings.some(x=>/1 título.*anterior/.test(x)));
 const c=await f.store.commitReceivablesImport(owner,newer.status.snapshot.id,{expectedRevision:initial.revision});assert.equal(c.selectionId,initial.selectionId);assert.equal((await f.get("summary")).balanceCents,5000);
 assert.equal((await f.get("summary",{baseId:old.baseId,selectionId:initial.selectionId})).balanceCents,20100);
 await f.imported([record(2),record(3)]);assert.equal((await f.get("context")).baseId,c.baseId,"reupload does not roll back the current source");
});
test("ambiguity is quarantined and manual issuer-specific selection can resolve it",async f=>{
 await f.imported([record(2),record(3,{CODIGO_EMPRESA:"12",DUPLICATA:"100-1"})]);const staged=await f.stage([selection()],"selection");const review=await f.store.reviewReceivablesImport(owner,staged.status.snapshot.id);assert.equal(review.ambiguousCount,1);assert.equal(review.selectedTitleCount,0);
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:1});await f.mutate([{companyCode:"4",noteKey:"100",selected:true}]);assert.equal((await f.get("summary")).titleCount,1);
});
test("optimistic revision checks, transactional race and owner scoping",async f=>{
 const staged=await f.stage([record(2)]);f.beforeBatch(()=>f.sql.prepare("UPDATE receivables_state SET revision=revision+1 WHERE owner_id=?").run(owner));await rejects409(()=>f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:0}));assert.equal((await f.get("context")).base,null);assert.equal((await f.store.getReceivablesImportStatus(owner,staged.status.snapshot.id)).snapshot.status,"staging");
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:1});await assert.rejects(()=>f.store.getReceivablesImportStatus(other,staged.status.snapshot.id),e=>e.status===404);await assert.rejects(()=>f.get("titles",{baseId:staged.status.snapshot.id},other),e=>e.status===404);assert.equal((await f.get("context",{},other)).base,null);
});
test("empty selection pin stays empty after activation; filters narrow deterministically",async f=>{
 await f.imported([record(2),record(3,{NOTAFISCAL:"101",DUPLICATA:"101-1",NOME_CLIENTE:"CLIENTE SÃO JOSÉ",GRU_ECONOMICO:"GRUPO CAFÉ"})]);const old=await f.get("context");await f.imported([selection(),selection(3,{NOTAFISCAL:"101"})],"selection");
 assert.equal((await f.get("summary",{baseId:old.baseId,selectionId:"none"})).titleCount,0);assert.equal((await f.get("titles",{q:"sao jose"})).total,1);assert.equal((await f.get("titles",{q:"sao jose inexistente"})).total,0);assert.equal((await f.get("titles",{page:2,pageSize:1})).rows.length,1);
});
test("bad financial identities and negatives cannot corrupt an import",async f=>{
 const duplicate=[record(2),record(3,{DUPLICATA:"100-1"})],s=await f.begin(duplicate);await assert.rejects(()=>f.store.putReceivablesChunk(owner,s.status.snapshot.id,0,{records:duplicate}));assert.equal((await f.store.getReceivablesImportStatus(owner,s.status.snapshot.id)).receivedChunks.length,0);
 const bad=[record(2,{SALDODUPLICATA:"-1,00"})],b=await f.begin(bad);await assert.rejects(()=>f.store.putReceivablesChunk(owner,b.status.snapshot.id,0,{records:bad}),/negativo/);
});
test("closed/canceled rows remain auditable and never inflate expected receipts",async f=>{
 await f.imported([record(2),record(3,{SALDODUPLICATA:"0"}),record(4,{CODCANCELAMENTO:"1",DESCCODCANCELAMENTO:"Cancelado"})]);await f.imported([selection()],"selection");assert.equal((await f.get("summary")).balanceCents,10050);assert.equal((await f.get("titles",{status:"closed"})).total,1);assert.equal((await f.get("titles",{status:"canceled"})).total,1);assert.equal((await f.get("titles",{status:"all"})).balanceCents,10050);
});

test("variable-size parts, add-selection rebase and manual lost-response recovery",async f=>{
 const rows=[record(2),record(3,{NOTAFISCAL:"101",DUPLICATA:"101-1"}),record(4,{NOTAFISCAL:"102",DUPLICATA:"102-1"})];const b=await f.begin(rows,"base",{chunkCount:2});await f.store.putReceivablesChunk(owner,b.status.snapshot.id,0,{records:rows.slice(0,1)});await f.store.putReceivablesChunk(owner,b.status.snapshot.id,1,{records:rows.slice(1)});await f.store.commitReceivablesImport(owner,b.status.snapshot.id,{expectedRevision:0});await f.imported([selection()],"selection");
 const pending=await f.stage([selection(2,{NOTAFISCAL:"102"})],"selection",{mode:"add"});await f.mutate([{companyCode:"4",noteKey:"101",selected:true}]);const revision=(await f.get("context")).revision;await rejects409(()=>f.store.commitReceivablesImport(owner,pending.status.snapshot.id,{expectedRevision:revision}));
 const resumed=await f.begin([selection(2,{NOTAFISCAL:"102"})],"selection",{mode:"add"});assert.deepEqual(resumed.status.receivedChunks,[]);await f.store.putReceivablesChunk(owner,resumed.status.snapshot.id,0,{records:[selection(2,{NOTAFISCAL:"102"})]});await f.store.commitReceivablesImport(owner,resumed.status.snapshot.id,{expectedRevision:revision});assert.equal((await f.get("summary")).titleCount,3);
 const context=await f.get("context"),input={expectedRevision:context.revision,baseId:context.baseId,selectionId:context.selectionId,changes:[{companyCode:"4",noteKey:"102",selected:false}]};f.loseResponse();await assert.rejects(()=>f.store.mutateReceivablesSelection(owner,input),/Lost response/);const retry=await f.store.mutateReceivablesSelection(owner,input);assert.equal(retry.revision,context.revision+1);assert.equal((await f.get("summary")).titleCount,2);
});

test("selection reconciliation resolves each NF by an indexed lookup",async f=>{
 const plan=f.sql.prepare("EXPLAIN QUERY PLAN SELECT (SELECT COUNT(*) FROM receivables_titles t WHERE t.owner_id=s.owner_id AND t.base_id=? AND t.note_key=s.note_key AND ((s.company_code<>'' AND t.company_code=s.company_code) OR (s.company_code='' AND t.company_alias_key=s.company_alias_key))) AS count FROM receivables_selection_items s WHERE s.owner_id=? AND s.selection_id=?").all("base",owner,"selection").map(r=>r.detail);
 assert.ok(plan.some(x=>x.includes("receivables_title_note_match")&&x.includes("note_key=?")),JSON.stringify(plan));
});

test("long literal financial searches remain complete and case-insensitive within D1 limits",async f=>{
 const identifier=`C${"1234567890".repeat(7)}`;
 const longClient="A".repeat(70);
 await f.imported([record(2,{NOTAFISCAL:identifier,DUPLICATA:`${identifier}-01`,NOME_CLIENTE:`Cliente ${longClient}`}),record(3,{NOTAFISCAL:"101",DUPLICATA:"101-01"})]);
 await f.imported([selection(2,{NOTAFISCAL:identifier,DUPLICATA:`${identifier}-01`}),selection(3,{NOTAFISCAL:"101"})],"selection");
 assert.equal((await f.get("titles",{q:longClient.toLowerCase()})).total,1);
 assert.equal((await f.get("summary",{q:identifier.toLowerCase()})).balanceCents,10050);
 assert.equal((await f.get("matrix",{month:"2026-12",q:longClient})).titleCount,1);
 assert.equal((await f.get("selection",{q:identifier.toLowerCase()})).total,1);
 assert.equal((await f.get("titles",{q:`${longClient}b`})).total,0,"the query must not silently truncate a long term");
 assert.equal((await f.get("selection",{q:`${identifier.toLowerCase()}9`})).total,0);
});

test("chunks cannot exceed declared row totals, including cumulative concurrent-sized parts",async f=>{
 const rows=[record(2),record(3),record(4)];
 const staged=await f.begin(rows,"base",{chunkCount:2});
 await f.store.putReceivablesChunk(owner,staged.status.snapshot.id,0,{records:rows.slice(0,2)});
 await rejects409(()=>f.store.putReceivablesChunk(owner,staged.status.snapshot.id,1,{records:[rows[2],record(5)]}));
 assert.equal((await f.store.getReceivablesImportStatus(owner,staged.status.snapshot.id)).snapshot.receivedRows,2);
 assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM receivables_titles WHERE owner_id=? AND base_id=?").get(owner,staged.status.snapshot.id).n,2,"the rejected chunk must not partially write titles");
 await f.store.putReceivablesChunk(owner,staged.status.snapshot.id,1,{records:[rows[2]]});
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:0});
 assert.equal((await f.get("titles",{scope:"all"})).total,3);
 const smaller=await f.begin([record(10,{DUPLICATA:"other-1"})]);
 await rejects409(()=>f.store.putReceivablesChunk(owner,smaller.status.snapshot.id,0,{records:[record(10,{DUPLICATA:"other-1"}),record(11,{DUPLICATA:"other-2"})]}));
 assert.equal((await f.store.getReceivablesImportStatus(owner,smaller.status.snapshot.id)).snapshot.receivedRows,0);
});

test("wide valid CSV rows are split by canonical database bytes before upload",async f=>{
 const long="a".repeat(300),rows=Array.from({length:250},(_,i)=>record(i+2,{
   NOTAFISCAL:"N"+"1".repeat(99),DUPLICATA:"C".repeat(110)+i,TIPOTITULO:"01 - "+"a".repeat(195),
   NOME_EMPRESA:long,NOME_FANTASIA:long,NOME_CLIENTE:long,GRU_ECONOMICO:long,
   REPRESENTANTE:long,PEDIDOCLIENTE:long,PORTADOR:long,POSICAO:long,
   DESCCODCANCELAMENTO:"a".repeat(500),PEDIDOVENDA:"a".repeat(100),CNPJ_CPF:"1".repeat(100),GRU_ECO:"1".repeat(80),
 }));
 const canonical=records=>JSON.stringify(records.map(row=>f.parser.receivableTitleStorageRecord(f.parser.validateReceivableSourceRecord(row))));
 assert.ok(Buffer.byteLength(JSON.stringify({records:rows}))<1_500_000,"the original request fits the HTTP chunk limit");
 assert.ok(Buffer.byteLength(canonical(rows))>2_000_000,"normalization exceeds D1's bound-string limit before splitting");
 const chunks=f.parser.createReceivablesChunks(rows,"base");assert.ok(chunks.length>1);
 for(const chunk of chunks)assert.ok(Buffer.byteLength(canonical(chunk))<=1_900_000);
 assert.deepEqual(chunks.flat().map(row=>row.sourceRow),rows.map(row=>row.sourceRow));
 const staged=await f.begin(rows,"base",{chunkCount:chunks.length});
 await assert.rejects(()=>f.store.putReceivablesChunk(owner,staged.status.snapshot.id,0,{records:rows}),error=>error.status===413);
 assert.equal((await f.store.getReceivablesImportStatus(owner,staged.status.snapshot.id)).receivedChunks.length,0);
 assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM receivables_titles WHERE owner_id=? AND base_id=?").get(owner,staged.status.snapshot.id).n,0);
 for(let i=0;i<chunks.length;i++)await f.store.putReceivablesChunk(owner,staged.status.snapshot.id,i,{records:chunks[i]});
 await f.store.commitReceivablesImport(owner,staged.status.snapshot.id,{expectedRevision:0});
 assert.equal((await f.get("titles",{scope:"all"})).total,250);
});

let passed=0;for(const {name,run}of tests){const f=fixture();try{await run(f);passed++;console.log(`PASS ${name}`);}finally{f.close();}}
console.log(`Receivables store: ${passed}/${tests.length} cases passed (local SQLite adapter, not a hosted latency benchmark).`);

if(process.argv.includes("--real-csv")){
 const filename=process.argv[process.argv.indexOf("--real-csv")+1];assert.ok(filename,"CSV path required");const f=fixture();try{const parsed=f.parser.parseReceivablesCsv(new TextDecoder("windows-1252").decode(fs.readFileSync(filename)),"base","Windows-1252");assert.equal(parsed.errorCount,0);const start=performance.now();await f.imported(parsed.records);const selections=parsed.records.map((r,i)=>selection(i+2,{NOME_FANTASIA:r.values.NOME_FANTASIA,NOTAFISCAL:r.values.NOTAFISCAL}));await f.imported(selections,"selection");const summary=await f.get("summary",{month:"2026-12"}),matrix=await f.get("matrix",{month:"2026-12",pageSize:500});assert.equal(summary.titleCount,2208);assert.equal(summary.noteCount,896);assert.equal(summary.balanceCents,886174137);assert.equal(summary.overdueCents,71019849);assert.equal(summary.todayCents,5723090);assert.equal(matrix.totalCents,305328028);assert.deepEqual(matrix.totals,[78883491,44037889,70269058,90385325,21752265]);assert.equal((await f.get("facets")).groups.filter(g=>g.isClient).length,4);console.log(JSON.stringify({realCsv:true,titleCount:summary.titleCount,noteCount:summary.noteCount,balanceCents:summary.balanceCents,decemberTotalCents:matrix.totalCents,elapsedMs:Math.round(performance.now()-start),maxQueryMs:Math.round(Math.max(...f.queries().map(q=>q.ms))),rowsReturned:matrix.rows.length}));}finally{f.close();}}

if(process.argv.includes("--load")){
 const count=Number(process.argv[process.argv.indexOf("--load")+1]||100000);assert.ok(count>0&&count<=100000);const f=fixture();try{const rows=Array.from({length:count},(_,i)=>record(i+2,{NOTAFISCAL:String(100000+i),DUPLICATA:`${100000+i}-01`,GRU_ECO:String(i%500+1),GRU_ECONOMICO:`Grupo ${i%500+1}`,DATAVENCTO:`${String(i%28+1).padStart(2,"0")}/12/2026`}));const start=performance.now();await f.imported(rows);await f.imported(rows.map((r,i)=>selection(i+2,{NOTAFISCAL:r.values.NOTAFISCAL})),"selection");f.clearQueries();const summary=await f.get("summary",{month:"2026-12"}),matrix=await f.get("matrix",{month:"2026-12",pageSize:50}),titles=await f.get("titles",{month:"2026-12",pageSize:50});assert.equal(summary.titleCount,count);assert.equal(matrix.totalCents,count*10050);assert.equal(matrix.rows.length,Math.min(50,500));assert.equal(titles.rows.length,50);assert.equal(matrix.totalCents,matrix.totals.reduce((a,b)=>a+b,0));console.log(JSON.stringify({loadRows:count,elapsedMs:Math.round(performance.now()-start),queryCount:f.queries().length,maxQueryMs:Math.round(Math.max(...f.queries().map(q=>q.ms))),responseBytes:JSON.stringify({summary,matrix,titles}).length,environment:"local SQLite adapter; not hosted D1 latency"}));}finally{f.close();}}
