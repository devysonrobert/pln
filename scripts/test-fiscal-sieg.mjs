import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Sincronização com a SIEG contra uma API simulada (sem rede, sem credenciais reais, XMLs fictícios).
const root = fileURLToPath(new URL("../", import.meta.url)), native = createRequire(import.meta.url);
const owner = "qa-owner", pln = "11222333000181", planner = "42091448000108", supplier = "77888999000181", other = "99888777000166";
const key = (cnpj, n, model = "55") => `352612${cnpj}${model}001${String(n).padStart(9, "0")}1123456780`.slice(0, 44);
const nfe = (issuer, dest, n, day) => `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key(issuer, n)}"><ide><mod>55</mod><serie>1</serie><nNF>${n}</nNF><dhEmi>${day}T09:00:00-03:00</dhEmi><tpNF>1</tpNF><tpAmb>1</tpAmb></ide><emit><CNPJ>${issuer}</CNPJ><xNome>EMITENTE</xNome></emit><dest><CNPJ>${dest}</CNPJ><xNome>DEST</xNome></dest><total><ICMSTot><vNF>10.00</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
const SIEG_ENV = { PLN_SIEG_API_KEY: "api-key-ficticia", PLN_SIEG_CLIENT_ID: "client-ficticio", PLN_SIEG_SECRET_KEY: "secret-ficticio", PLN_SIEG_TOKEN_URL: "https://api.sieg.com/token-ficticio" };
const JWT = "aaa.bbb.ccc";

function fixture({ pages = {}, envOverride = {}, failOn, shape = (xml, i) => i % 2 ? Buffer.from(xml).toString("base64") : { Xml: xml } } = {}) {
  const sql = new DatabaseSync(":memory:");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  for (const [id, cnpj] of [["c1", pln], ["c2", planner]]) sql.prepare("INSERT INTO fiscal_companies (id,owner_id,cnpj,legal_name,state,write_token,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").run(id, owner, cnpj, "EMPRESA " + id, "SP", "t", "2026-12-01", "2026-12-01");
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() { const s = sql.prepare(this.query); if (/^\s*(INSERT|UPDATE|DELETE)/i.test(this.query)) { const r = s.run(...this.values); return { results: [], success: true, meta: { changes: Number(r.changes) } }; } return { results: s.all(...this.values).map(r => ({ ...r })), success: true, meta: {} }; }
    async all() { return this.execute(); } async first() { return this.execute().results[0] ?? null; } async run() { return this.execute(); }
  }
  const DB = { prepare: q => new Statement(q), async batch(list) { sql.exec("BEGIN"); try { const r = list.map(s => s.execute()); sql.exec("COMMIT"); return r; } catch (e) { sql.exec("ROLLBACK"); throw e; } } };
  const objects = new Map(), calls = [];
  const BUCKET = { async get(k) { return objects.has(k) ? { text: async () => objects.get(k) } : null; }, async put(k, v) { objects.set(k, String(v)); return {}; } };
  let tokenCalls = 0;
  async function fakeFetch(url, init) {
    assert.equal(init.redirect, "error");
    if (url === SIEG_ENV.PLN_SIEG_TOKEN_URL) { tokenCalls++; assert.deepEqual(JSON.parse(init.body), { ClientId: "client-ficticio", SecretKey: "secret-ficticio" }); return Response.json({ token: JWT }); }
    assert.equal(url, "https://api.sieg.com/api/v1/baixar-xmls");
    assert.equal(init.headers.Authorization, "Bearer " + JWT); assert.equal(init.headers["X-API-Key"], "api-key-ficticia");
    const body = JSON.parse(init.body); calls.push(body);
    if (failOn?.(body)) return new Response("", { status: failOn(body) });
    const day = body.DataEmissaoInicio.slice(0, 10), list = pages[`${body.TipoXml}:${day}`] ?? [];
    return Response.json({ success: true, message: "", data: list.slice(body.Skip, body.Skip + body.Take).map(shape) });
  }
  const modules = new Map();

  const replacements = { "cloudflare:workers": { env: { DB, BUCKET, ...SIEG_ENV, ...envOverride } } };
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const mod = { exports: {} }; modules.set(filename, mod);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const req = s => Object.hasOwn(replacements, s) ? replacements[s] : s.startsWith("@/") ? load(path.join(root, s.slice(2) + ".ts")) : s.startsWith(".") ? load(path.resolve(path.dirname(filename), s + ".ts")) : native(s);
    new vm.Script("(function(require,module,exports,fetch){" + source + "\n})", { filename }).runInThisContext()(req, mod, mod.exports, fakeFetch);
    return mod.exports;
  }

  const route = load(path.join(root, "app/api/fiscal/cofre/sieg/route.ts"));
  const origin = "https://erp.example.invalid";
  const post = async (body, who = owner) => { const r = await route.POST(new Request(origin + "/api/fiscal/cofre/sieg", { method: "POST", headers: { origin, "content-type": "application/json", ...(who ? { "oai-authenticated-user-id": who } : {}) }, body: JSON.stringify(body) })); return { status: r.status, data: await r.json() }; };
  const get = async () => (await route.GET(new Request(origin + "/api/fiscal/cofre/sieg", { headers: { "oai-authenticated-user-id": owner } }))).json();
  return { sql, objects, calls, post, get, tokens: () => tokenCalls };
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const consent = "cofre-sieg-leitura-v1";

test("sem credenciais configuradas: avisa o que falta e não chama a SIEG", async () => {
  const f = fixture({ envOverride: { PLN_SIEG_SECRET_KEY: "" } });
  const status = await f.get();
  assert.equal(status.configured, false); assert.deepEqual(status.missing, ["PLN_SIEG_SECRET_KEY"]);
  assert.equal((await f.post({ consent })).status, 409); assert.equal(f.calls.length, 0);
  const g = fixture({ envOverride: { PLN_SIEG_TOKEN_URL: "https://outro.example.com/token" } });
  assert.equal((await g.get()).configured, false);
});

test("primeira leitura exige consentimento e sessão real", async () => {
  const f = fixture();
  assert.equal((await f.post({})).status, 400);
  assert.equal((await f.post({ consent }, "")).status, 401);
  assert.equal(f.calls.length, 0);
});

test("lê dia a dia, pagina de 50, distribui para cada empresa envolvida e guarda a posição", async () => {
  const many = Array.from({ length: 53 }, (_, i) => nfe(supplier, pln, 1000 + i, today));
  const f = fixture({ pages: {
    [`1:${today}`]: [...many, nfe(pln, planner, 7, today), nfe(other, supplier, 8, today)],
    [`2:${today}`]: [], [`3:${today}`]: ["<lixo"],
  } });
  const r = await f.post({ consent, start: today });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.summary.received, 56); assert.equal(r.data.outsideCompanies, 1); assert.equal(r.data.summary.rejected.length, 1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM fiscal_vault_documents WHERE company_cnpj=?").get(pln).n, 54);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM fiscal_vault_documents WHERE company_cnpj=?").get(planner).n, 1, "venda PLN → PLANNER aparece também na PLANNER");
  assert.deepEqual(f.calls.filter(c => c.TipoXml === 1).map(c => c.Skip), [0, 50]);
  assert.equal(f.tokens(), 1, "token reaproveitado na rodada");
  const status = r.data.status.types.find(t => t.type === "nfe");
  assert.equal(status.nextDay, today); assert.equal(status.stored, 55);
  // nova rodada: o dia de hoje é relido, sem duplicar
  const again = await f.post({});
  assert.equal(again.status, 200); assert.equal(again.data.summary.stored, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM fiscal_vault_documents").get().n, 55);
});

test("credencial recusada ou limite de consumo: para, registra o motivo e não avança a posição", async () => {
  const f = fixture({ failOn: () => 429 });
  const r = await f.post({ consent, start: today });
  assert.equal(r.status, 200); assert.match(r.data.error, /limitou/); assert.equal(f.calls.length, 1);
  const nfeState = r.data.status.types.find(t => t.type === "nfe");
  assert.equal(nfeState.lastState, "error"); assert.equal(nfeState.nextDay, today);
  assert.equal(r.data.status.runs[0].state, "error");
  const g = fixture({ failOn: () => 401 });
  assert.match((await g.post({ consent, start: today })).data.error, /credenciais/);
});

test("rodada limitada a 12 consultas: continua de onde parou", async () => {
  const start = new Date(Date.parse(today + "T00:00:00Z") - 20 * 86_400_000).toISOString().slice(0, 10);
  const f = fixture();
  const first = await f.post({ consent, start });
  assert.equal(first.data.calls, 12); assert.equal(first.data.complete, false);
  const nfeState = first.data.status.types.find(t => t.type === "nfe");
  assert.ok(nfeState.nextDay > start && nfeState.nextDay <= today);
  const second = await f.post({});
  assert.equal(f.calls[12].DataEmissaoInicio.slice(0, 10), nfeState.nextDay, "segunda rodada retoma do dia salvo");
  assert.ok(second.data.calls <= 12);
});

test("formato desconhecido da SIEG não grava nada e não avança a posição", async () => {
  const f = fixture({ pages: { [`1:${today}`]: [nfe(supplier, pln, 1, today)] }, shape: () => ({ Desconhecido: 1 }) });
  const r = await f.post({ consent, start: today });
  assert.match(r.data.error, /não reconhecido/);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM fiscal_vault_documents").get().n, 0);
  assert.equal(r.data.status.types.find(t => t.type === "nfe").lastState, "error");
});
