import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Dados sintéticos: empresas, clientes e valores fictícios. Nenhum dado real.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), nativeRequire = createRequire(import.meta.url);
const owner = "dashboard-test-owner", other = "dashboard-test-other";
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
const tests = [], test = (name, run) => tests.push({ name, run });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = days => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const br = iso => iso.split("-").reverse().join("/");

function carteira(sourceRow, overrides = {}) {
  return { sourceRow, values: {
    ART: "3", ARTIGO: "POLO M/C", CANC: "0", CNPJ: "cliente-001", CODIGO_EMPRESA: "4", COL: "84", COLECAO: "INVERNO TESTE",
    COR: "PL0006", DEP: "555", EMISSAO: "31/12/2025", ENTREGA: "15/01/2026", FANTASIA: "Loja teste", FATURADO: "8",
    GRUPO: "A2149", GRUPO_ECONOMICO: "GRUPO ALFA", LIN: "4", LINHA: "ADULTO", NARRATIVA: "POLO M/C", NOME_CLIENTE: "Cliente Alfa Ltda",
    NOME_COR: "CREME", NOME_EMPRESA: "EMPRESA TESTE LTDA", NOME_GRUPO: "POLO M/C", NOME_REGIAO: "NACIONAL", NOME_REPRESENTANTE: "REP UM",
    PEDIDO: String(40000 + sourceRow), PEDIDO_CLIENTE: "PC", PERIODO: "2556", PRODUTO: "A2149.S.PL0006", REGIAO: "0", REP: "1", RESERVADO: "0",
    SALDO: "4", SITUACAO: "0 - Liberado", TAM: "S", TIPO: "555 - Outros", UF: "SP", UNITARIO: "10", VENDIDO: "12", VALOR_SALDO: "40", VALOR_FATURADO: "80", ...overrides,
  } };
}
function titulo(sourceRow, due, overrides = {}) {
  return { sourceRow, values: {
    CODIGO_EMPRESA: "4", NOME_EMPRESA: "Emissora Teste", NOME_FANTASIA: "EMISSORA", CNPJ_CPF: "12345678000100", NOME_CLIENTE: "Cliente Alfa Ltda",
    GRU_ECO: "9", GRU_ECONOMICO: "GRUPO ALFA", REPRESENTANTE: "REP UM", NOTAFISCAL: String(100 + sourceRow), PEDIDOVENDA: "55", PEDIDOCLIENTE: "PC",
    DATAEMISSAO: br(shift(-90)), DATAVENCTO: br(due), DATAPRORROGACAO: "", CODCANCELAMENTO: "0", DESCCODCANCELAMENTO: "", DUPLICATA: `${100 + sourceRow}-1`,
    TIPOTITULO: "01 - BOLETO FATURAMENTO", PORTADOR: "000 - .", POSICAO: "00 - NAO DEFINIDO", VALORDUPLICATA: "100,00", SALDODUPLICATA: "100,00", ...overrides,
  } };
}

function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  const queries = [];
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      assert.ok(this.values.length <= 100, "D1 bound parameter limit");
      assert.ok((this.query.match(/\bUNION(?:\s+ALL)?\b/gi) || []).length < 5, "D1 compound SELECT limit");
      queries.push(this.query);
      return { results: sql.prepare(this.query).all(...this.values).map(r => ({ ...r })), success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS n").get().n) } };
    }
    async all() { return this.execute(); }
    async first(key) { const r = this.execute().results[0]; return key ? r?.[key] ?? null : r ?? null; }
    async run() { return this.execute(); }
  }
  const database = { prepare: q => new Statement(q), async batch(list) { sql.exec("BEGIN"); try { const r = list.map(s => s.execute()); sql.exec("COMMIT"); return r; } catch (e) { sql.exec("ROLLBACK"); throw e; } } };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = s => {
      if (s === "cloudflare:workers") return { env: { DB: database } };
      if (!s.startsWith(".") && !s.startsWith("@/")) return nativeRequire(s);
      const p = s.startsWith("@/") ? path.resolve(root, s.slice(2)) : path.resolve(path.dirname(filename), s);
      return load([p, `${p}.ts`].find(x => fs.existsSync(x) && fs.statSync(x).isFile()));
    };
    new vm.Script(`(function(require,module,exports){${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
  }
  const portfolio = load("lib/portfolio-store.ts"), receivables = load("lib/receivables-store.ts"), dashboard = load("lib/dashboard-store.ts");
  async function importCarteira(records, actor = owner) {
    const input = { fileName: "carteira.csv", fileHash: await digest(JSON.stringify(records)), totalRows: records.length, chunkCount: Math.ceil(records.length / 250), asOfDate: today, encoding: "UTF-8", headers: Object.keys(records[0].values) };
    const started = await portfolio.beginPortfolioImport(actor, input);
    for (let i = 0; i < input.chunkCount; i++) await portfolio.putPortfolioImportChunk(actor, started.snapshot.id, i, { records: records.slice(i * 250, (i + 1) * 250) });
    return portfolio.commitPortfolioImport(actor, started.snapshot.id);
  }
  async function importTitulos(records, kind = "base", actor = owner) {
    const context = await receivables.getReceivablesContext(actor);
    const input = { kind, fileName: `${kind}.csv`, fileHash: await digest(JSON.stringify(records)), asOfDate: today, encoding: "UTF-8", headers: Object.keys(records[0].values), totalRows: records.length, chunkCount: Math.ceil(records.length / 250), expectedRevision: context.revision };
    const started = await receivables.beginReceivablesImport(actor, input);
    for (let i = 0; i < input.chunkCount; i++) await receivables.putReceivablesChunk(actor, started.snapshot.id, i, { records: records.slice(i * 250, (i + 1) * 250) });
    const fresh = await receivables.getReceivablesContext(actor);
    return receivables.commitReceivablesImport(actor, started.snapshot.id, { expectedRevision: fresh.revision });
  }
  const get = (input = {}, actor = owner) => dashboard.getDashboardSection(actor, input);
  // Simula outro isolate do Worker: módulos novos (sem cache em memória), mesmo banco.
  const isolate = () => { modules.clear(); return load("lib/dashboard-store.ts"); };
  return { sql, portfolio, receivables, dashboard, importCarteira, importTitulos, get, queries, isolate, close: () => sql.close() };
}

test("sem posições importadas: avisos explícitos, nunca totais zerados", async f => {
  const o = await f.get({ section: "overview" });
  assert.equal(o.commercial, null); assert.equal(o.finance, null);
  assert.match(o.notices.commercial, /Nenhuma posição da carteira/); assert.match(o.notices.finance, /Nenhuma base de títulos/);
  const facets = await f.get({ section: "facets" });
  assert.equal(facets.positions.commercial, null); assert.deepEqual(facets.companies, []);
  assert.deepEqual((await f.get({ section: "rows", source: "commercial" })).rows, []);
});

test("carteira concilia com o módulo Carteira e respeita filtros combinados", async f => {
  await f.importCarteira([
    carteira(2),
    carteira(3, { ENTREGA: "10/02/2026", VALOR_SALDO: "100", SALDO: "10", PRODUTO: "B7000.S.PL0006", GRUPO: "B7000" }),
    carteira(4, { CODIGO_EMPRESA: "012", GRUPO_ECONOMICO: "GRUPO BETA", NOME_REPRESENTANTE: "00253 - REP DOIS", ENTREGA: "05/03/2026", VALOR_SALDO: "250", SALDO: "25" }),
    carteira(5, { COLECAO: "SALDOS", ENTREGA: "05/03/2026", VALOR_SALDO: "999", SALDO: "99" }),
  ]);
  const o = await f.get({ section: "overview" });
  const legacy = await f.portfolio.getPortfolioSection(owner, { section: "summary", year: 2026 });
  assert.equal(o.commercial.balanceCents, legacy.totals.balanceValueCents, "saldo igual ao da tela Carteira");
  assert.equal(o.commercial.soldCents, legacy.totals.soldValueCents);
  assert.equal(o.commercial.invoicedCents, legacy.totals.invoicedValueCents);
  assert.equal(o.commercial.balanceCents, 4000 + 10000 + 25000, "SALDOS fica fora da visão de coleções");
  assert.equal(o.commercial.months.reduce((s, m) => s + m.balanceCents, 0), o.commercial.balanceCents, "meses somam o total");
  assert.equal(o.commercial.groups[0].label, "GRUPO BETA");
  assert.equal(o.commercial.groups.reduce((s, g) => s + g.valueCents, 0), o.commercial.balanceCents);
  assert.equal(o.commercial.orderCount, 3);
  assert.equal((await f.get({ section: "overview", scope: "all" })).commercial.balanceCents, 4000 + 10000 + 25000 + 99900);
  assert.equal((await f.get({ section: "overview", company: "12" })).commercial.balanceCents, 25000, "empresa 012 = 12");
  assert.equal((await f.get({ section: "overview", group: "grupo beta" })).commercial.balanceCents, 25000);
  assert.equal((await f.get({ section: "overview", representative: "REP DOIS" })).commercial.balanceCents, 25000);
  assert.equal((await f.get({ section: "overview", from: "2026-02", to: "2026-02" })).commercial.balanceCents, 10000);
  assert.equal((await f.get({ section: "overview", from: "2026-02" })).commercial.balanceCents, 35000);
  assert.equal((await f.get({ section: "overview", group: "GRUPO ALFA", from: "2026-02" })).commercial.balanceCents, 10000, "filtros combinados");
  const late = (await f.get({ section: "overview" })).commercial.lateBalanceCents;
  assert.equal(late, [["2026-01-15", 4000], ["2026-02-10", 10000], ["2026-03-05", 25000]].filter(([d]) => d < today).reduce((s, [, v]) => s + v, 0));
  const rows = await f.get({ section: "rows", source: "commercial" });
  assert.equal(rows.total, 3); assert.equal(rows.totalCents, o.commercial.balanceCents); assert.equal(rows.rows[0].balanceCents, 25000, "maior saldo primeiro");
  const facets = await f.get({ section: "facets" });
  assert.deepEqual(facets.companies.map(c => c.value).sort(), ["12", "4"]);
  assert.ok(facets.representatives.some(r => r.value === "REP DOIS"), "código do representante sai da lista");
  assert.ok(!facets.representatives.some(r => /^\d/.test(r.value)));
  assert.equal((await f.get({ section: "overview", representative: "00253 - REP DOIS" })).commercial.balanceCents, 25000, "aceita o nome com código");
  const withAging = await f.get({ section: "overview", aging: "overdue" });
  assert.deepEqual(withAging.commercial.ignored, ["situação de vencimento"]);
});

test("contas a receber: seleção da carteira simples, aging e drill-down conciliam", async f => {
  await f.importTitulos([
    titulo(2, shift(-75)), titulo(3, shift(-40), { SALDODUPLICATA: "50,00" }), titulo(4, shift(-3)),
    titulo(5, today, { GRU_ECONOMICO: "GRUPO BETA", REPRESENTANTE: "REP DOIS", CODIGO_EMPRESA: "12", NOME_FANTASIA: "OUTRA" }),
    titulo(6, shift(20)), titulo(7, shift(45)), titulo(8, shift(90), { SALDODUPLICATA: "0,00" }), titulo(9, shift(120)),
    titulo(10, shift(5), { CODCANCELAMENTO: "9", DESCCODCANCELAMENTO: "CANCELADO" }),
  ]);
  const noSelection = await f.get({ section: "overview" });
  assert.equal(noSelection.finance, null); assert.match(noSelection.notices.finance, /nenhuma nota selecionada/);
  const all = (await f.get({ section: "overview", finScope: "all" })).finance;
  const legacy = await f.receivables.getReceivablesSection(owner, "summary", { scope: "all", asOfDate: today });
  assert.equal(all.openCents, legacy.balanceCents, "saldo igual ao da tela Carteira simples");
  assert.equal(all.overdueCents, legacy.overdueCents);
  assert.equal(all.openCents, 100_00 * 6 + 50_00, "zerado e cancelado ficam fora");
  assert.equal(all.titleCount, 7);
  assert.equal(all.aging.reduce((s, b) => s + b.cents, 0), all.openCents, "faixas somam o saldo");
  assert.deepEqual(Object.fromEntries(all.aging.map(b => [b.key, b.cents])), { over60: 10000, over30: 5000, over1: 10000, next7: 10000, next30: 10000, next60: 10000, later: 10000 });
  assert.equal(all.overdueCents, 25000); assert.equal(all.overdueCount, 3); assert.equal(all.next7Cents, 10000); assert.equal(all.next30Cents, 20000);
  assert.equal((await f.get({ section: "overview", finScope: "all", company: "012" })).finance.openCents, 10000);
  assert.equal((await f.get({ section: "overview", finScope: "all", representative: "REP DOIS" })).finance.openCents, 10000);
  assert.equal((await f.get({ section: "overview", finScope: "all", aging: "over30" })).finance.openCents, 5000);
  const rows = await f.get({ section: "rows", source: "finance", finScope: "all", aging: "overdue" });
  assert.equal(rows.total, 3); assert.equal(rows.totalCents, 25000); assert.equal(rows.rows[0].daysLate, 75);
  await f.importTitulos([{ sourceRow: 2, values: { NOME_FANTASIA: "EMISSORA", NOTAFISCAL: "102" } }, { sourceRow: 3, values: { NOME_FANTASIA: "EMISSORA", NOTAFISCAL: "104" } }], "selection");
  const selected = (await f.get({ section: "overview" })).finance;
  const legacySelected = await f.receivables.getReceivablesSection(owner, "summary", { asOfDate: today });
  assert.equal(selected.openCents, legacySelected.balanceCents); assert.equal(selected.openCents, 20000); assert.equal(selected.scope, "selected");
  assert.deepEqual((await f.get({ section: "overview", reference: "A1" })).finance.ignored, ["referência"]);
  assert.equal((await f.get({ section: "overview" }, other)).finance, null, "outro usuário não vê os títulos");
});

test("cache persistente: outro isolate lê o resultado guardado, sem varrer a carteira nem os títulos", async f => {
  await f.importCarteira([carteira(2), carteira(3, { ENTREGA: "10/02/2026", VALOR_SALDO: "100", SALDO: "10" })]);
  await f.importTitulos([titulo(2, shift(-10)), titulo(3, shift(10))]);
  const first = { overview: await f.get({ section: "overview", finScope: "all" }), facets: await f.get({ section: "facets" }),
    rows: await f.get({ section: "rows", source: "finance", finScope: "all" }) };
  assert.ok(Number(f.sql.prepare("SELECT COUNT(*) AS n FROM read_cache WHERE owner_id = ?").get(owner).n) >= 3, "resultados guardados no D1");
  const fresh = f.isolate(); f.queries.length = 0;
  assert.deepEqual(await fresh.getDashboardSection(owner, { section: "overview", finScope: "all" }), first.overview);
  assert.deepEqual(await fresh.getDashboardSection(owner, { section: "facets" }), first.facets);
  assert.deepEqual(await fresh.getDashboardSection(owner, { section: "rows", source: "finance", finScope: "all" }), first.rows);
  assert.ok(!f.queries.some(q => /FROM portfolio_rows|FROM receivables_titles/.test(q)), "nenhuma varredura no acerto");
  assert.equal(Number(f.sql.prepare("SELECT COUNT(*) AS n FROM read_cache WHERE owner_id = ?").get(other).n), 0, "cache separado por usuário");
});

test("cache persistente: nova seleção muda a chave e as posições do facets saem frescas", async f => {
  await f.importTitulos([titulo(2, shift(-10)), titulo(3, shift(10), { SALDODUPLICATA: "50,00" })]);
  await f.importTitulos([{ sourceRow: 2, values: { NOME_FANTASIA: "EMISSORA", NOTAFISCAL: "102" } }], "selection");
  const before = await f.get({ section: "facets" }), overviewBefore = (await f.get({ section: "overview" })).finance;
  await f.importTitulos([{ sourceRow: 2, values: { NOME_FANTASIA: "EMISSORA", NOTAFISCAL: "103" } }], "selection");
  const after = await f.isolate().getDashboardSection(owner, { section: "facets" });
  assert.notEqual(after.positions.finance.selectionId, before.positions.finance.selectionId, "seleção nova aparece mesmo com listas em cache");
  const overviewAfter = (await f.isolate().getDashboardSection(owner, { section: "overview" })).finance;
  assert.equal(overviewBefore.openCents, 10000); assert.equal(overviewAfter.openCents, 5000, "não serve o total da seleção anterior");
  const legacy = await f.receivables.getReceivablesSection(owner, "summary", { asOfDate: today });
  assert.equal(overviewAfter.openCents, legacy.balanceCents, "concilia com a Carteira simples depois da troca");
});

test("filtros inválidos são recusados", async f => {
  await assert.rejects(() => f.get({ section: "overview", from: "2026-05", to: "2026-01" }), e => e.status === 400);
  await assert.rejects(() => f.get({ section: "overview", from: "2026-13" }), e => e.status === 400);
  await assert.rejects(() => f.get({ section: "overview", aging: "x" }), e => e.status === 400);
  await assert.rejects(() => f.get({ section: "rows", source: "x" }), e => e.status === 400);
  await assert.rejects(() => f.get({ section: "nada" }), e => e.status === 400);
});

let failed = 0;
for (const { name, run } of tests) {
  const f = fixture();
  try { await run(f); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}`, error); }
  finally { f.close(); }
}
if (failed) process.exitCode = 1; else console.log(`All ${tests.length} dashboard tests passed.`);
