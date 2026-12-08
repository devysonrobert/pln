import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { unzipSync, strFromU8 } from "fflate";
import ts from "typescript";

// Cofre de Notas com XMLs fictícios (CNPJs e chaves inventados, assinaturas ausentes). Sem rede.
const root = fileURLToPath(new URL("../", import.meta.url)), native = createRequire(import.meta.url);
const owner = "qa-owner", companyId = "qa-company", pln = "11222333000181", supplier = "77888999000181", carrier = "44555666000181", other = "99888777000166";
const key = (cnpj, n, model = "55") => `3526${"12"}${cnpj}${model}001${String(n).padStart(9, "0")}1123456780`.slice(0, 44);
const nfe = ({ issuer = supplier, dest = pln, n = 1, tpNF = "1", vNF = "4800.00", day = "2026-12-03", mod = "55", cStat = "100", tpAmb = "1" } = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key(issuer, n, mod)}" versao="4.00"><ide><cUF>35</cUF><mod>${mod}</mod><serie>1</serie><nNF>${n}</nNF><dhEmi>${day}T09:00:00-03:00</dhEmi><tpNF>${tpNF}</tpNF><tpAmb>${tpAmb}</tpAmb></ide><emit><CNPJ>${issuer}</CNPJ><xNome>EMITENTE &amp; FICTICIO</xNome></emit><dest><CNPJ>${dest}</CNPJ><xNome>DESTINATARIO FICTICIO</xNome></dest><total><ICMSTot><vNF>${vNF}</vNF></ICMSTot></total></infNFe></NFe><protNFe versao="4.00"><infProt><chNFe>${key(issuer, n, mod)}</chNFe><cStat>${cStat}</cStat><nProt>135260000000001</nProt></infProt></protNFe></nfeProc>`;
const cte = ({ n = 9, toma = pln } = {}) => `<cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><CTe><infCte Id="CTe${key(carrier, n, "57")}" versao="4.00"><ide><mod>57</mod><serie>1</serie><nCT>${n}</nCT><dhEmi>2026-12-04T10:00:00-03:00</dhEmi><tpAmb>1</tpAmb><toma4><toma>4</toma><CNPJ>${toma}</CNPJ><xNome>TOMADOR</xNome></toma4></ide><emit><CNPJ>${carrier}</CNPJ><xNome>TRANSPORTADORA FICTICIA</xNome></emit><dest><CNPJ>${other}</CNPJ><xNome>CLIENTE</xNome></dest><vPrest><vTPrest>157.32</vTPrest><vRec>157.32</vRec></vPrest></infCte></CTe><protCTe versao="4.00"><infProt><chCTe>${key(carrier, n, "57")}</chCTe><cStat>100</cStat></infProt></protCTe></cteProc>`;
const nfseKey = "3550308" + "2" + "11222333000181" + "000000000000123" + "126" + "0000000001".slice(0, 10);
const nfse = () => `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00"><infNFSe Id="NFS${nfseKey.padEnd(50, "0").slice(0, 50)}"><nNFSe>123</nNFSe><dhProc>2026-12-05T11:00:00-03:00</dhProc><emit><CNPJ>${pln}</CNPJ><xNome>PLN FICTICIA</xNome></emit><valores><vLiq>1000.00</vLiq></valores><DPS><infDPS><tpAmb>1</tpAmb><dhEmi>2026-12-05T10:00:00-03:00</dhEmi><serie>900</serie><toma><CNPJ>${other}</CNPJ><xNome>TOMADOR FICTICIO</xNome></toma><valores><vServPrest><vServ>1000.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>`;
const paulistana = (status = "N") => `<RetornoConsulta xmlns="http://www.prefeitura.sp.gov.br/nfe"><Cabecalho Sucesso="true"/><NFe><ChaveNFe><InscricaoPrestador>12345678</InscricaoPrestador><NumeroNFe>55</NumeroNFe><CodigoVerificacao>ABCD1234</CodigoVerificacao></ChaveNFe><DataEmissaoNFe>2026-12-06T08:00:00</DataEmissaoNFe><CPFCNPJPrestador><CNPJ>${supplier}</CNPJ></CPFCNPJPrestador><RazaoSocialPrestador>FACCAO FICTICIA</RazaoSocialPrestador><CPFCNPJTomador><CNPJ>${pln}</CNPJ></CPFCNPJTomador><RazaoSocialTomador>PLN</RazaoSocialTomador><StatusNFe>${status}</StatusNFe><ValorServicos>2500.5</ValorServicos></NFe></RetornoConsulta>`;
const cancel = (chave, tp = "110111", cStat = "135") => `<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><evento versao="1.00"><infEvento Id="ID${tp}${chave}01"><tpAmb>1</tpAmb><chNFe>${chave}</chNFe><dhEvento>2026-12-07T12:00:00-03:00</dhEvento><tpEvento>${tp}</tpEvento></infEvento></evento><retEvento versao="1.00"><infEvento><cStat>${cStat}</cStat><nProt>135260000000099</nProt></infEvento></retEvento></procEventoNFe>`;

function fixture() {
  const sql = new DatabaseSync(":memory:");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { assert.ok(values.length <= 100, "limite de parâmetros do D1"); return new Statement(this.query, values); }
    execute() { const s = sql.prepare(this.query); if (/^\s*(INSERT|UPDATE|DELETE)/i.test(this.query)) { const r = s.run(...this.values); return { results: [], success: true, meta: { changes: Number(r.changes) } }; } return { results: s.all(...this.values).map(r => ({ ...r })), success: true, meta: {} }; }
    async all() { return this.execute(); } async first() { return this.execute().results[0] ?? null; } async run() { return this.execute(); }
  }
  const DB = { prepare: q => new Statement(q), async batch(list) { sql.exec("BEGIN"); try { const r = list.map(s => s.execute()); sql.exec("COMMIT"); return r; } catch (e) { sql.exec("ROLLBACK"); throw e; } } };
  const objects = new Map();
  const BUCKET = { async get(k) { const v = objects.get(k); return v === undefined ? null : { text: async () => v }; }, async put(k, v) { objects.set(k, String(v)); return {}; } };
  const modules = new Map();
  let auth;
  const replacements = {
    "cloudflare:workers": { env: { DB, BUCKET } },
    "./fiscal-store": { getFiscalCompany: async (who, id) => { if (who !== owner || id !== companyId) throw new auth.CatalogError("Empresa não encontrada.", 404); return { id, cnpj: pln, legalName: "PLN FICTICIA LTDA", tradeName: "PLN" }; } },
  };
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const mod = { exports: {} }; modules.set(filename, mod);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const req = s => Object.hasOwn(replacements, s) ? replacements[s] : s.startsWith("@/") ? load(path.join(root, s.slice(2) + ".ts")) : s.startsWith(".") ? load(path.resolve(path.dirname(filename), s + ".ts")) : native(s);
    new vm.Script("(function(require,module,exports){" + source + "\n})", { filename }).runInThisContext()(req, mod, mod.exports);
    return mod.exports;
  }
  auth = load(path.join(root, "lib/catalog-auth.ts"));
  const route = load(path.join(root, "app/api/fiscal/cofre/documentos/route.ts"));
  const origin = "https://erp.example.invalid";
  const post = async (body, who = owner) => route.POST(new Request(origin + "/api/fiscal/cofre/documentos", { method: "POST", headers: { origin, "content-type": "application/json", "oai-authenticated-user-id": who }, body: JSON.stringify(body) }));
  const get = async (query, who = owner) => route.GET(new Request(origin + "/api/fiscal/cofre/documentos?companyId=" + companyId + "&" + query, { headers: { "oai-authenticated-user-id": who } }));
  const upload = async files => (await post({ action: "upload", companyId, files: files.map((xml, i) => ({ name: `f${i}.xml`, xml })) })).json();
  return { sql, objects, post, get, upload, parse: load(path.join(root, "lib/fiscal-vault-parse.ts")) };
}
const period = "from=2026-12-01&to=2026-12-31";

test("leitura: NF-e, NFC-e, CT-e, NFS-e nacional e paulistana, evento; valores do XML em centavos", () => {
  const { parse } = fixture();
  const a = parse.parseVaultXml(nfe());
  assert.equal(a.type, "nfe"); assert.equal(a.totalCents, 480000); assert.equal(a.issuer.name, "EMITENTE & FICTICIO"); assert.equal(parse.vaultFlow(pln, a), "entrada");
  assert.equal(parse.vaultFlow(pln, parse.parseVaultXml(nfe({ issuer: pln, dest: other }))), "saida");
  assert.equal(parse.vaultFlow(pln, parse.parseVaultXml(nfe({ issuer: pln, dest: other, tpNF: "0" }))), "entrada");
  assert.equal(parse.parseVaultXml(nfe({ mod: "65" })).type, "nfce");
  const c = parse.parseVaultXml(cte()); assert.equal(c.type, "cte"); assert.equal(c.taker.doc, pln); assert.equal(c.totalCents, 15732); assert.equal(parse.vaultFlow(pln, c), "entrada");
  const s = parse.parseVaultXml(nfse()); assert.equal(s.type, "nfse"); assert.equal(s.totalCents, 100000); assert.equal(parse.vaultFlow(pln, s), "saida");
  const p = parse.parseVaultXml(paulistana()); assert.equal(p.totalCents, 250050); assert.equal(p.key, "SP-12345678-55-ABCD1234"); assert.equal(parse.vaultFlow(pln, p), "entrada");
  assert.equal(parse.parseVaultXml(paulistana("C")).cancelled, true);
  const e = parse.parseVaultXml(cancel(key(pln, 2))); assert.equal(e.kind, "event"); assert.equal(e.eventType, "110111");
  assert.equal(parse.decimalToCents("0.1"), 10); assert.equal(parse.decimalToCents("1234567890123.99"), 123456789012399);
  for (const bad of ["", "<a>", "<!DOCTYPE x><a/>", nfe({ cStat: "302" }), cancel(key(pln, 2), "110111", "573"), "<Outro/>", nfe().replace("<vNF>4800.00</vNF>", "<vNF>48,00</vNF>")])
    assert.throws(() => parse.parseVaultXml(bad), parse.VaultParseError);
});

test("importação guarda uma vez por chave, recusa terceiros e malformados sem perder o resto", async () => {
  const f = fixture();
  const first = await f.upload([nfe(), nfe({ issuer: pln, dest: other, n: 2 }), cte(), nfse(), paulistana(), nfe({ issuer: other, dest: supplier, n: 3 }), "<quebrado"]);
  assert.equal(first.received, 7); assert.equal(first.stored, 5); assert.equal(first.rejected.length, 2);
  assert.match(first.rejected[0].reason, /não tem esta empresa/);
  const again = await f.upload([nfe(), cte()]);
  assert.equal(again.stored, 0); assert.equal(again.duplicates, 2);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM fiscal_vault_documents").get().n, 5);
  assert.equal(f.objects.size, 5, "XML guardado uma vez por conteúdo");
  const runs = f.sql.prepare("SELECT state, stored, rejected FROM fiscal_vault_runs ORDER BY started_at").all();
  assert.equal(runs[0].state, "partial"); assert.equal(runs[1].state, "ok");
});

test("cancelamento marca a nota, mesmo quando o evento chega antes da nota", async () => {
  const f = fixture();
  await f.upload([cancel(key(pln, 2))]);
  await f.upload([nfe({ issuer: pln, dest: other, n: 2 })]);
  await f.upload([nfe({ n: 4 }), cancel(key(supplier, 4))]);
  const rows = f.sql.prepare("SELECT number, status, cancelled_at FROM fiscal_vault_documents ORDER BY number").all();
  assert.deepEqual(rows.map(r => [r.number, r.status]), [["2", "cancelled"], ["4", "cancelled"]]);
  assert.ok(rows.every(r => r.cancelled_at.startsWith("2026-12-07")));
});

test("visão geral soma só autorizadas, separa canceladas e não inventa valor ausente", async () => {
  const f = fixture();
  await f.upload([nfe(), nfe({ n: 5, vNF: "100.00" }), nfe({ issuer: pln, dest: other, n: 2 }), cancel(key(pln, 2)), cte(), nfse(), paulistana()]);
  const o = await (await f.get("view=overview&" + period)).json();
  assert.equal(o.byType.nfe.authorized.documents, 2); assert.equal(o.byType.nfe.authorized.totalCents, 490000);
  assert.equal(o.byType.nfe.cancelled.documents, 1); assert.equal(o.byType.nfe.entrada.totalCents, 490000); assert.equal(o.byType.nfe.saida.documents, 0);
  assert.equal(o.byType.cte.authorized.totalCents, 15732); assert.equal(o.byType.nfse.authorized.documents, 2);
  assert.equal(o.byType.nfce.authorized.documents, 0); assert.equal(o.storedDocuments, 6); assert.ok(o.runs.length >= 1);
});

test("lista filtra por tipo, entrada/saída, situação, número, chave, CNPJ e nome; pagina", async () => {
  const f = fixture();
  await f.upload([nfe(), nfe({ issuer: pln, dest: other, n: 2 }), cte(), nfse()]);
  const list = async q => (await (await f.get("view=list&" + period + "&" + q)).json());
  assert.equal((await list("")).total, 4);
  assert.equal((await list("type=cte")).items[0].issuerName, "TRANSPORTADORA FICTICIA");
  assert.equal((await list("flow=saida")).total, 2);
  assert.equal((await list("q=2")).items[0].number, "2");
  assert.equal((await list("q=" + key(supplier, 1))).total, 1);
  assert.equal((await list("q=" + encodeURIComponent("77.888.999/0001-81"))).total, 1);
  assert.equal((await list("q=transport")).total, 1);
  assert.equal((await list("q=" + encodeURIComponent("100%"))).total, 0);
  assert.equal((await f.get("view=list&from=2026-12-31&to=2026-12-01")).status, 400);
  assert.equal((await f.get("view=list&" + period, "outro")).status, 404);
});

test("download: XML individual confere o hash; ZIP por seleção e por filtro; relatório CSV pt-BR", async () => {
  const f = fixture();
  await f.upload([nfe(), cte(), nfse()]);
  const { items } = await (await f.get("view=list&" + period)).json();
  const xml = await f.get("id=" + items[0].id);
  assert.equal(xml.status, 200); assert.match(xml.headers.get("content-disposition"), /attachment/);
  const zip = await f.post({ action: "zip", companyId, ids: items.map(i => i.id) });
  assert.equal(zip.status, 200); assert.equal(zip.headers.get("x-pln-files"), "3");
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(entries).map(k => k.split("/")[0]).sort(), ["CTE", "NFE", "NFSE"]);
  assert.match(strFromU8(entries[Object.keys(entries).find(k => k.startsWith("NFE"))]), /EMITENTE &amp; FICTICIO/);
  const byFilter = await f.post({ action: "zip", companyId, filters: { from: "2026-12-01", to: "2026-12-31", type: "cte" } });
  assert.equal(byFilter.headers.get("x-pln-files"), "1");
  const bytes = new Uint8Array(await (await f.get("view=report&" + period)).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "BOM para o Excel");
  const csv = new TextDecoder().decode(bytes);
  assert.ok(csv.startsWith("Tipo;")); assert.match(csv, /;4800,00;/); assert.match(csv, /;157,32;/);
  // XML alterado no armazenamento: nada é entregue
  const [k] = [...f.objects.keys()]; f.objects.set(k, "<adulterado/>");
  assert.equal((await f.post({ action: "zip", companyId, ids: items.map(i => i.id) })).status, 409);
});
