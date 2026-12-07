import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { findColorMatch, normalizeColorHex, normalizeColorSearch, normalizePantone, snapshotColor } from "./color-model";
import { COLOR_SEED, COLOR_SOURCES } from "./color-seed";
import type { ColorInput, ColorImportRow, ColorRecord, ColorSnapshot, ColorTable, ColorTableInput, ColorTableItem, ColorWorkspace, FabricColorLink } from "./color-types";

const timestamp = () => new Date().toISOString();
function db(): D1Database { if (!env.DB) throw new CatalogError("A biblioteca de cores ainda está sendo preparada.", 503); return env.DB; }
function text(value: unknown, label: string, max = 240, required = false): string {
  if (value == null) { if (required) throw new CatalogError(`Informe ${label}.`); return ""; }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const result = value.trim();
  if ((required && !result) || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result)) throw new CatalogError(`Revise ${label}; use ${required ? "de 1 a" : "até"} ${max} caracteres válidos.`);
  return result;
}
function object(value: unknown, label: string): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError(`Informe ${label}.`); return value as Record<string, unknown>; }
function revision(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 1) throw new CatalogError("Reabra o registro para carregar sua revisão atual.", 409); return Number(value); }
const stale = () => new CatalogError("Este registro foi alterado. Recarregue sua versão atual antes de salvar; suas alterações não foram aplicadas.", 409);
function inputColor(raw: unknown, previous?: ColorRecord): Omit<ColorRecord, "id" | "archived" | "revision" | "createdAt" | "updatedAt"> {
  const value = object(raw, "os dados da cor");
  let pantone: string, hex: string | null;
  try { pantone = normalizePantone(text(value.pantone ?? previous?.pantone, "Pantone", 80)); hex = normalizeColorHex(value.hex === undefined ? previous?.hex : value.hex as string | null); }
  catch (error) { throw new CatalogError(error instanceof Error ? error.message : "A amostra é inválida."); }
  const aliases = value.aliases === undefined ? previous?.aliases ?? [] : value.aliases;
  if (!Array.isArray(aliases) || aliases.length > 40) throw new CatalogError("Informe até 40 nomes alternativos por cor.");
  const source = previous?.source ?? null;
  return {
    name: text(value.name ?? previous?.name, "o nome da cor", 200, true),
    internalCode: text(value.internalCode ?? previous?.internalCode, "o código interno", 100), pantone, hex,
    collection: text(value.collection ?? previous?.collection, "a coleção", 240),
    aliases: [...new Set(aliases.map(alias => text(alias, "o nome alternativo", 200)).filter(Boolean))],
    notes: text(value.notes ?? previous?.notes, "as observações internas", 4000),
    origin: text(value.origin ?? previous?.origin ?? "Amostra digital definida pela PLN.", "a origem da amostra", 500),
    source, issues: previous?.issues ?? (!pantone ? ["Pantone não informado."] : []),
  };
}
type ColorRow = { id: string; dataJson: string; archived: number; revision: number; createdAt: string; updatedAt: string };
const COLOR_COLUMNS = "id, data_json AS dataJson, archived, revision, created_at AS createdAt, updated_at AS updatedAt";
function fromRow(row: ColorRow): ColorRecord { return { ...JSON.parse(row.dataJson), id: row.id, archived: !!row.archived, revision: Number(row.revision), createdAt: row.createdAt, updatedAt: row.updatedAt }; }
function colorData(color: ColorRecord) { const { id: _id, archived: _archived, revision: _revision, createdAt: _created, updatedAt: _updated, ...data } = color; return data; }
export async function listColors(ownerId: string): Promise<ColorRecord[]> {
  const rows = await db().prepare(`SELECT ${COLOR_COLUMNS} FROM color_library WHERE owner_id = ? ORDER BY created_at, source_key, id`).bind(ownerId).all<ColorRow>();
  return rows.results.map(fromRow);
}
async function requireColor(ownerId: string, id: string): Promise<ColorRecord> {
  const row = await db().prepare(`SELECT ${COLOR_COLUMNS} FROM color_library WHERE owner_id = ? AND id = ?`).bind(ownerId, id).first<ColorRow>();
  if (!row) throw new CatalogError("Cor não encontrada na sua biblioteca.", 404);
  return fromRow(row);
}
function createStatements(ownerId: string, color: ColorRecord, sourceKey: string | null = null): D1PreparedStatement[] {
  const data = JSON.stringify(colorData(color));
  return [db().prepare("INSERT INTO color_library (id, owner_id, source_key, data_json, archived, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(color.id, ownerId, sourceKey, data, Number(color.archived), color.revision, color.createdAt, color.updatedAt),
  db().prepare("INSERT INTO color_versions (owner_id, color_id, revision, data_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(ownerId, color.id, color.revision, JSON.stringify(snapshotColor(color)), color.updatedAt)];
}
function updateStatements(ownerId: string, before: ColorRecord, after: ColorRecord): D1PreparedStatement[] {
  return [db().prepare(`UPDATE color_library SET data_json = ?, archived = ?, revision = CASE WHEN revision = ? THEN revision + 1 ELSE 0 END, updated_at = ? WHERE owner_id = ? AND id = ?`)
    .bind(JSON.stringify(colorData(after)), Number(after.archived), before.revision, after.updatedAt, ownerId, before.id),
  db().prepare("INSERT INTO color_versions (owner_id, color_id, revision, data_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(ownerId, before.id, after.revision, JSON.stringify(snapshotColor(after)), after.updatedAt)];
}
async function atomic(statements: D1PreparedStatement[]) {
  try { return await db().batch(statements); }
  catch (error) { if (error instanceof Error && /color_library_revision_valid|color_tables_revision_valid|color_fabric_revisions_valid|color_versions\.owner_id|FOREIGN KEY constraint/i.test(error.message)) throw stale(); throw error; }
}

function advanceFabricRevision(ownerId: string, key: string, expected?: number): D1PreparedStatement {
  return expected === undefined
    ? db().prepare("INSERT INTO color_fabric_revisions (owner_id,fabric_key,revision) VALUES (?,?,1) ON CONFLICT(owner_id,fabric_key) DO UPDATE SET revision=revision+1").bind(ownerId,key)
    : db().prepare("INSERT INTO color_fabric_revisions (owner_id,fabric_key,revision) VALUES (?,?,1) ON CONFLICT(owner_id,fabric_key) DO UPDATE SET revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END").bind(ownerId,key,expected);
}
export async function bootstrapColors(ownerId: string): Promise<void> {
  const time = timestamp();
  const rows = COLOR_SEED.map(({ sourceKey, ...data }) => ({ id: crypto.randomUUID(), sourceKey, data }));
  await db().batch([
    db().prepare(`INSERT INTO color_library (id, owner_id, source_key, data_json, archived, revision, created_at, updated_at)
      SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.sourceKey'), json_extract(value, '$.data'), 0, 1, ?, ? FROM json_each(?) WHERE true
      ON CONFLICT(owner_id, source_key) DO NOTHING`).bind(ownerId, time, time, JSON.stringify(rows)),
    db().prepare(`INSERT INTO color_versions (owner_id, color_id, revision, data_json, created_at)
      SELECT owner_id, id, revision, json_object('colorId', id, 'revision', revision, 'name', json_extract(data_json,'$.name'),
        'internalCode', json_extract(data_json,'$.internalCode'), 'pantone', json_extract(data_json,'$.pantone'), 'hex', json_extract(data_json,'$.hex'),
        'collection', json_extract(data_json,'$.collection'), 'origin', json_extract(data_json,'$.origin')), updated_at
      FROM color_library WHERE owner_id = ? AND revision = 1 ON CONFLICT(owner_id, color_id, revision) DO NOTHING`).bind(ownerId),
  ]);
}
export async function saveColor(ownerId: string, input: ColorInput) {
  const value = object(input, "a cor");
  const id = value.id ? text(value.id, "o identificador da cor", 128, true) : crypto.randomUUID();
  const before = value.id ? await requireColor(ownerId, id) : undefined;
  if (before && revision(value.revision) !== before.revision) throw stale();
  const time = timestamp();
  const after: ColorRecord = { ...inputColor(value, before), id, archived: before?.archived ?? false, revision: (before?.revision ?? 0) + 1, createdAt: before?.createdAt ?? time, updatedAt: time };
  await atomic(before ? updateStatements(ownerId, before, after) : createStatements(ownerId, after));
  return { colorId: id };
}
async function archiveColor(ownerId: string, input: Record<string, unknown>) {
  const color = await requireColor(ownerId, text(input.id, "a cor", 128, true));
  if (revision(input.revision) !== color.revision) throw stale();
  if (typeof input.archived !== "boolean") throw new CatalogError("Informe se a cor deve ser arquivada.");
  const after = { ...color, archived: input.archived, revision: color.revision + 1, updatedAt: timestamp() };
  await atomic(updateStatements(ownerId, color, after));
  return { colorId: color.id };
}
async function mergeColor(ownerId: string, input: Record<string, unknown>) {
  const source = await requireColor(ownerId, text(input.id, "a cor repetida", 128, true));
  const target = await requireColor(ownerId, text(input.targetId, "a cor de destino", 128, true));
  if (source.id === target.id || source.archived || target.archived) throw new CatalogError("Escolha duas cores ativas diferentes para consolidar.");
  if (revision(input.revision) !== source.revision || revision(input.targetRevision) !== target.revision) throw stale();
  if (normalizeColorSearch(source.name) !== normalizeColorSearch(target.name) || source.pantone !== target.pantone || source.hex !== target.hex || normalizeColorSearch(source.collection) !== normalizeColorSearch(target.collection)) throw new CatalogError("Consolide somente cores com nome, Pantone, amostra digital e coleção iguais. Revise as diferenças primeiro.");
  const time = timestamp();
  const afterSource = { ...source, archived: true, revision: source.revision + 1, updatedAt: time, notes: [source.notes, `Consolidada em ${target.name} (${target.id}); origem preservada.`].filter(Boolean).join("\n").slice(0,4000) };
  const afterTarget = { ...target, revision: target.revision + 1, updatedAt: time, notes: [target.notes, `Ocorrência consolidada: ${source.id}${source.source ? ` — ${source.source.file}, posição ${source.source.position}` : ""}.`].filter(Boolean).join("\n").slice(0,4000) };
  await atomic([...updateStatements(ownerId, source, afterSource), ...updateStatements(ownerId, target, afterTarget),
    db().prepare("INSERT INTO color_fabric_revisions (owner_id,fabric_key,revision) SELECT owner_id,fabric_key,1 FROM color_fabric_links WHERE owner_id=? AND color_id=? GROUP BY owner_id,fabric_key ON CONFLICT(owner_id,fabric_key) DO UPDATE SET revision=revision+1").bind(ownerId,source.id),
    db().prepare("INSERT OR IGNORE INTO color_fabric_links (owner_id, fabric_key, fabric, color_id) SELECT owner_id, fabric_key, fabric, ? FROM color_fabric_links WHERE owner_id = ? AND color_id = ?").bind(target.id, ownerId, source.id),
    db().prepare("DELETE FROM color_fabric_links WHERE owner_id = ? AND color_id = ?").bind(ownerId, source.id)]);
  return { colorId: target.id, archivedColorId: source.id };
}
async function allLinks(ownerId: string): Promise<FabricColorLink[]> {
  const result = await db().prepare("SELECT fabric, color_id AS colorId FROM color_fabric_links WHERE owner_id = ? ORDER BY fabric, color_id").bind(ownerId).all<FabricColorLink>();
  return result.results;
}
async function saveLinks(ownerId: string, input: Record<string, unknown>) {
  const fabric = text(input.fabric, "o tecido", 240, true); const key = normalizeColorSearch(fabric);
  if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 0) throw new CatalogError("Reabra as associações do tecido para carregar sua versão atual.",409);
  const expected = Number(input.expectedRevision);
  const current = await db().prepare("SELECT revision FROM color_fabric_revisions WHERE owner_id=? AND fabric_key=?").bind(ownerId,key).first<{revision:number}>();
  if ((current?.revision ?? 0) !== expected) throw stale();
  if (!Array.isArray(input.colorIds) || input.colorIds.length > 5000) throw new CatalogError("Selecione até 5.000 cores por tecido.");
  const ids = [...new Set(input.colorIds.map(id => text(id, "a cor", 128, true)))];
  if (ids.length) {
    const found = await db().prepare("SELECT id FROM color_library WHERE owner_id = ? AND archived = 0 AND id IN (SELECT value FROM json_each(?))").bind(ownerId, JSON.stringify(ids)).all();
    if (found.results.length !== ids.length) throw new CatalogError("Uma cor foi arquivada ou não pertence à sua biblioteca. Atualize a lista.", 409);
  }
  await atomic([advanceFabricRevision(ownerId,key,expected), db().prepare("DELETE FROM color_fabric_links WHERE owner_id = ? AND fabric_key = ?").bind(ownerId,key),
    db().prepare("INSERT INTO color_fabric_links (owner_id, fabric_key, fabric, color_id) SELECT ?, ?, ?, value FROM json_each(?)").bind(ownerId,key,fabric,JSON.stringify(ids))]);
  return { fabric };
}

type TableRow = { id: string; name: string; client: string; notes: string; itemsJson: string; archived: number; revision: number; createdAt: string; updatedAt: string };
const TABLE_COLUMNS = "id, name, client, notes, items_json AS itemsJson, archived, revision, created_at AS createdAt, updated_at AS updatedAt";
function fromTableRow(row: TableRow): ColorTable { const { itemsJson, ...rest } = row; return { ...rest, archived: !!row.archived, items: JSON.parse(itemsJson), revision: Number(row.revision) }; }
async function requireTable(ownerId: string, id: string): Promise<ColorTable> { const row = await db().prepare(`SELECT ${TABLE_COLUMNS} FROM color_tables WHERE owner_id = ? AND id = ?`).bind(ownerId,id).first<TableRow>(); if (!row) throw new CatalogError("Tabela não encontrada.",404); return fromTableRow(row); }
export async function getColorWorkspace(ownerId: string): Promise<ColorWorkspace> {
  const [colors, tables, fabrics, fabricState] = await Promise.all([
    listColors(ownerId), db().prepare(`SELECT ${TABLE_COLUMNS} FROM color_tables WHERE owner_id = ? ORDER BY updated_at DESC, id`).bind(ownerId).all<TableRow>(),
    db().prepare("SELECT DISTINCT fabric FROM products WHERE owner_id = ? AND trim(fabric) <> '' ORDER BY fabric").bind(ownerId).all<{fabric:string}>(),
    // A set and its revision must come from the same database snapshot. Reading
    // them independently can attach a new token to an old set and defeat CAS.
    db().batch([
      db().prepare("SELECT fabric, color_id AS colorId FROM color_fabric_links WHERE owner_id=? ORDER BY fabric,color_id").bind(ownerId),
      db().prepare("SELECT fabric_key AS fabricKey,revision FROM color_fabric_revisions WHERE owner_id=?").bind(ownerId),
    ]),
  ]);
  const links = fabricState[0].results as unknown as FabricColorLink[];
  const revisions = fabricState[1].results as unknown as {fabricKey:string;revision:number}[];
  return { colors, tables: tables.results.map(fromTableRow), fabrics: [...new Set([...fabrics.results.map(row => row.fabric), ...links.map(row=>row.fabric)])].sort((a,b)=>a.localeCompare(b,"pt-BR")), links, linkRevisions: Object.fromEntries(revisions.map(row=>[row.fabricKey,Number(row.revision)])), sources: COLOR_SOURCES.map(value=>({...value})) };
}
export async function getSnapshotMap(ownerId: string): Promise<Map<string, ColorSnapshot>> {
  const result = await db().prepare("SELECT color_id AS colorId, revision, data_json AS dataJson FROM color_versions WHERE owner_id = ?").bind(ownerId).all<{colorId:string;revision:number;dataJson:string}>();
  return new Map(result.results.map(row=>[`${row.colorId}:${row.revision}`, JSON.parse(row.dataJson) as ColorSnapshot]));
}
export function verifiedSnapshot(raw: unknown, versions: Map<string, ColorSnapshot>): ColorSnapshot | null {
  if (raw === null) return null;
  const value = object(raw, "a identificação da amostra");
  const key = `${text(value.colorId, "a cor", 128, true)}:${revision(value.revision)}`;
  const found = versions.get(key); if (!found) throw new CatalogError("A versão da cor não foi encontrada na sua biblioteca. Reabra a seleção de cores.",409);
  return found;
}
async function saveTable(ownerId: string, raw: ColorTableInput) {
  const value = object(raw, "a tabela"); const id = value.id ? text(value.id,"a tabela",128,true) : crypto.randomUUID();
  const before = value.id ? await requireTable(ownerId,id) : undefined;
  if (before && revision(value.revision) !== before.revision) throw stale();
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > 2000) throw new CatalogError("Selecione de 1 a 2.000 cores para salvar a tabela.");
  const [records, versions] = await Promise.all([listColors(ownerId), getSnapshotMap(ownerId)]); const colors = new Map(records.map(color=>[color.id,color]));
  const oldItems = new Map((before?.items ?? []).map(item=>[`${normalizeColorSearch(item.fabric)}:${item.colorId}`,item])); const seen = new Set<string>();
  const items: ColorTableItem[] = value.items.map(itemRaw=>{
    const item = object(itemRaw,"o item da tabela"); const colorId = text(item.colorId,"a cor",128,true); const fabric = text(item.fabric,"o tecido",240);
    const identity = `${normalizeColorSearch(fabric)}:${colorId}`; if (seen.has(identity)) throw new CatalogError("Uma combinação de tecido e cor está repetida na tabela."); seen.add(identity);
    const color = colors.get(colorId); const old = oldItems.get(identity);
    if (!color || (color.archived && !old && !item.snapshot)) throw new CatalogError("Uma cor foi arquivada ou não pertence à sua biblioteca.",409);
    const snapshot = value.refreshColors === true ? snapshotColor(color) : item.snapshot ? verifiedSnapshot(item.snapshot,versions)! : old?.snapshot ?? snapshotColor(color);
    if (snapshot.colorId !== colorId) throw new CatalogError("A amostra não pertence à cor selecionada.");
    return {colorId,fabric,snapshot};
  });
  const name=text(value.name,"o nome da tabela",200,true), client=text(value.client,"o cliente",200), notes=text(value.notes,"as observações",4000), time=timestamp();
  if(before) {
    const result = await atomic([db().prepare("UPDATE color_tables SET name=?, client=?, notes=?, items_json=?, revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END, updated_at=? WHERE owner_id=? AND id=?")
      .bind(name,client,notes,JSON.stringify(items),before.revision,time,ownerId,id)]);
    if (!result[0].meta.changes) throw stale();
  }
  else await db().prepare("INSERT INTO color_tables (id,owner_id,name,client,notes,items_json,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)").bind(id,ownerId,name,client,notes,JSON.stringify(items),time,time).run();
  return {tableId:id};
}
async function archiveTable(ownerId:string,input:Record<string,unknown>) {
  const before=await requireTable(ownerId,text(input.id,"a tabela",128,true)); if(revision(input.revision)!==before.revision)throw stale();
  if(typeof input.archived!=="boolean")throw new CatalogError("Informe se a tabela deve ser arquivada.");
  const result = await atomic([db().prepare("UPDATE color_tables SET archived=?, revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END, updated_at=? WHERE owner_id=? AND id=?").bind(Number(input.archived),before.revision,timestamp(),ownerId,before.id)]);
  if (!result[0].meta.changes) throw stale();
  return{tableId:before.id};
}
async function deleteTable(ownerId:string,input:Record<string,unknown>) {
  const before=await requireTable(ownerId,text(input.id,"a tabela",128,true)); if(revision(input.revision)!==before.revision)throw stale();
  const result=await db().prepare("DELETE FROM color_tables WHERE owner_id=? AND id=? AND revision=?").bind(ownerId,before.id,before.revision).run();if(!result.meta.changes)throw stale();return{deleted:true};
}

async function hash(value:string):Promise<string> { const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)); return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join(""); }
async function importColors(ownerId:string,input:Record<string,unknown>) {
  if(!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)throw new CatalogError("Importe de 1 a 1.000 linhas de cores por lote.");
  const batchHash=await hash(JSON.stringify(input.rows.map(raw=>{const row=object(raw,"a linha de cor");return [row.colorId??"",row.sampleRevision??null,row.collection??"",row.fabric??"",row.name??"",row.internalCode??"",row.pantone??"",row.hex??null,row.origin??"",row.notes??""];})));
  const previous=await db().prepare("SELECT result_json AS result FROM color_import_batches WHERE owner_id=? AND batch_hash=?").bind(ownerId,batchHash).first<{result:string}>();
  if(previous)return input.preview===true?{preview:{createCount:0,updateCount:0,errors:[],warnings:["Este lote já foi importado. Um novo envio não criará duplicatas."],duplicate:true}}:{...JSON.parse(previous.result),duplicate:true};
  const records=await listColors(ownerId);const byId=new Map(records.map(color=>[color.id,color]));
  const errors:{row:number;message:string}[]=[],warnings:string[]=[];
  const prepared=new Map<string,{before?:ColorRecord;after:ColorRecord;fabrics:Set<string>}>();const time=timestamp();
  input.rows.forEach((raw,index)=>{
    const rowIndex=Number((raw as Partial<ColorImportRow>)?.row)||index+2;
    try {
      const row=object(raw,"a linha de cor"); const colorId=text(row.colorId,"o ID da cor",128); const before=colorId?byId.get(colorId):undefined;
      if(colorId&&!before)throw new CatalogError("CorID não pertence à sua biblioteca.");
      if(before&&revision(row.sampleRevision)!==before.revision)throw new CatalogError("A versão da cor mudou. Exporte novamente ou atualize a correspondência.");
      const data=inputColor({name:row.name,internalCode:row.internalCode,pantone:row.pantone,hex:row.hex,collection:row.collection,notes:row.notes,origin:row.origin},before);
      const fabric=text(row.fabric,"o tecido",240);
      const entryKey=colorId||JSON.stringify(data);const prior=prepared.get(entryKey);
      if(prior&&JSON.stringify(colorData(prior.after))!==JSON.stringify(data))throw new CatalogError("O mesmo CorID possui valores diferentes neste lote.");
      if(!prior) {
        const after:ColorRecord={...data,id:colorId||crypto.randomUUID(),archived:before?.archived??false,revision:(before?.revision??0)+1,createdAt:before?.createdAt??time,updatedAt:time};
        prepared.set(entryKey,{before,after,fabrics:new Set(fabric?[fabric]:[])});
        if(!before&&records.some(color=>normalizeColorSearch(color.name)===normalizeColorSearch(data.name)&&normalizeColorSearch(color.collection)===normalizeColorSearch(data.collection)))warnings.push(`Linha ${rowIndex}: será criada uma nova identidade para ${data.name}; sem CorID, nenhum cadastro existente será sobrescrito.`);
      } else if(fabric)prior.fabrics.add(fabric);
    } catch(error) {errors.push({row:rowIndex,message:error instanceof Error?error.message:"Linha inválida."});}
  });
  const createCount=[...prepared.values()].filter(value=>!value.before).length,updateCount=prepared.size-createCount;
  const preview={createCount,updateCount,errors,warnings};
  if(input.preview===true)return{preview};
  if(errors.length)throw new CatalogError(`Corrija as ${errors.length} linha(s) inválida(s) antes de importar. ${errors[0].message}`);
  const statements:D1PreparedStatement[]=[];
  const affectedFabrics = new Set<string>();
  for(const item of prepared.values()) {
    statements.push(...(item.before?updateStatements(ownerId,item.before,item.after):createStatements(ownerId,item.after)));
    for(const fabric of item.fabrics) { const key=normalizeColorSearch(fabric); affectedFabrics.add(key); statements.push(db().prepare("INSERT INTO color_fabric_links (owner_id,fabric_key,fabric,color_id) VALUES (?,?,?,?) ON CONFLICT(owner_id,fabric_key,color_id) DO NOTHING").bind(ownerId,key,fabric,item.after.id)); }
  }
  for(const key of affectedFabrics) statements.push(advanceFabricRevision(ownerId,key));
  const result={created:createCount,updated:updateCount,total:prepared.size,sourceRows:input.rows.length,warnings,batchHash};
  statements.push(db().prepare("INSERT INTO color_import_batches (owner_id,batch_hash,result_json,created_at) VALUES (?,?,?,?)").bind(ownerId,batchHash,JSON.stringify(result),time));
  try{await atomic(statements);}catch(error){
    const completed=await db().prepare("SELECT result_json AS result FROM color_import_batches WHERE owner_id=? AND batch_hash=?").bind(ownerId,batchHash).first<{result:string}>();
    if(completed)return{...JSON.parse(completed.result),duplicate:true};throw error;
  }
  return result;
}

export async function mutateColors(ownerId:string,raw:unknown) {
  const input=object(raw,"a operação de cores");let result:Record<string,unknown>={};
  switch(input.action) {
    case "bootstrap":await bootstrapColors(ownerId);break;
    case "save-color":result=await saveColor(ownerId,input.color as ColorInput);break;
    case "archive-color":result=await archiveColor(ownerId,input);break;
    case "merge-color":result=await mergeColor(ownerId,input);break;
    case "save-links":result=await saveLinks(ownerId,input);break;
    case "save-table":result=await saveTable(ownerId,input.table as ColorTableInput);break;
    case "archive-table":result=await archiveTable(ownerId,input);break;
    case "delete-table":result=await deleteTable(ownerId,input);break;
    case "import":result=await importColors(ownerId,input);if(input.preview===true)return result;break;
    default:throw new CatalogError("Operação de cores não reconhecida.");
  }
  return {...result,workspace:await getColorWorkspace(ownerId)};
}

/** Owner-scoped, read-only resolver shared by commits and presentation of unresolved legacy bindings. */
export async function catalogColorResolver(ownerId:string) {
  const [colors,links,versions]=await Promise.all([listColors(ownerId),allLinks(ownerId),getSnapshotMap(ownerId)]);
  const byName=new Map<string,ColorRecord[]>();
  for(const color of colors)for(const key of new Set([color.name,color.internalCode,color.pantone,...color.aliases].map(normalizeColorSearch).filter(Boolean))){const group=byName.get(key);if(group)group.push(color);else byName.set(key,[color]);}
  const byFabric=new Map<string,Set<string>>();for(const link of links){const key=normalizeColorSearch(link.fabric);if(!byFabric.has(key))byFabric.set(key,new Set());byFabric.get(key)!.add(link.colorId);}
  return {
    verify:(value:unknown)=>verifiedSnapshot(value,versions),
    match:(name:string,collection:string,fabric:string)=>{const color=findColorMatch(byName.get(normalizeColorSearch(name))??[],name,collection,byFabric.get(normalizeColorSearch(fabric)));return color?snapshotColor(color):null;},
  };
}
