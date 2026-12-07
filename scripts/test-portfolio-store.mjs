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
const owner = "portfolio-test-owner", other = "portfolio-test-other", timestamp = "2026-11-11T12:00:00.000Z";
const tests = [], test = (name, run) => tests.push({ name, run });
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, "0")).join("");

function record(sourceRow = 2, overrides = {}) {
  return { sourceRow, values: {
    ART: "3", ARTIGO: "POLO M/C", CANC: "0", CNPJ: "cliente-001", CODIGO_EMPRESA: "4", COL: "84", COLECAO: "PLN INVERNO 2026",
    COR: "PL0006", DEP: "555", EMISSAO: "31/12/2025", ENTREGA: "15/01/2026", FANTASIA: "Loja teste", FATURADO: "8",
    GRUPO: "A2149", GRUPO_ECONOMICO: "GRUPO SÃO JOSÉ", LIN: "4", LINHA: "ADULTO", NARRATIVA: "POLO M/C SORT CREME",
    NOME_CLIENTE: "Cliente Teste Ltda", NOME_COR: "CREME", NOME_EMPRESA: "PLANNER CONFECCOES LTDA", NOME_GRUPO: "POLO M/C",
    NOME_REGIAO: "NACIONAL", NOME_REPRESENTANTE: "Representante Especial", PEDIDO: "40001", PEDIDO_CLIENTE: "CLIENTE ABC123",
    PERIODO: "2556", PRODUTO: "A2149.S.PL0006", REGIAO: "0", REP: "253", RESERVADO: "0", SALDO: "4", SITUACAO: "0 - Liberado",
    TAM: "S", TIPO: "555 - Outros", UF: "SP", UNITARIO: "10", VENDIDO: "12", VALOR_SALDO: "40", VALOR_FATURADO: "80", ...overrides,
  } };
}

function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys = ON");
  for (const filename of fs.readdirSync(path.join(root, "drizzle")).filter(name => name.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", filename), "utf8"));
  let beforeBatch, lostResponse = false;
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const results = sql.prepare(this.query).all(...this.values).map(row => ({ ...row }));
      return { results, success: true, meta: { changes: Number(sql.prepare("SELECT changes() AS value").get().value) } };
    }
    async all() { return this.execute(); }
    async first(column) { const row = this.execute().results[0]; return column ? row?.[column] ?? null : row ?? null; }
    async run() { return this.execute(); }
  }
  const database = {
    prepare: query => new Statement(query),
    async batch(statements) {
      if (beforeBatch) { const hook = beforeBatch; beforeBatch = undefined; hook(); }
      sql.exec("BEGIN TRANSACTION");
      let result;
      try { result = statements.map(statement => statement.execute()); sql.exec("COMMIT"); }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
      if (lostResponse) { lostResponse = false; throw new Error("Lost response after transaction commit"); }
      return result;
    },
  };
  const modules = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = specifier => {
      if (specifier === "cloudflare:workers") return { env: { DB: database } };
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
      const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      return load([resolved, `${resolved}.ts`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
    return module.exports;
  }
  const store = load("lib/portfolio-store.ts"), parser = load("lib/portfolio-csv.ts");
  async function begin(records, overrides = {}, actor = owner) {
    const input = { fileName: "portfolio-fixture.csv", fileHash: await digest(JSON.stringify(records)), totalRows: records.length,
      chunkCount: Math.ceil(records.length / 250), asOfDate: "2026-11-11", encoding: "UTF-8", headers: Object.keys(records[0].values), ...overrides };
    return { input, status: await store.beginPortfolioImport(actor, input) };
  }
  async function stage(records, overrides = {}, actor = owner) {
    const started = await begin(records, overrides, actor);
    for (let i = 0; i < started.input.chunkCount; i++) await store.putPortfolioImportChunk(actor, started.status.snapshot.id, i, { records: records.slice(i * 250, (i + 1) * 250) });
    return started;
  }
  async function imported(records, overrides = {}, actor = owner) {
    const started = await stage(records, overrides, actor);
    return store.commitPortfolioImport(actor, started.status.snapshot.id);
  }
  const product = (id, actor = owner) => sql.prepare("INSERT INTO products (id, owner_id, reference, name, created_at, updated_at) VALUES (?, ?, 'A2149', 'Produto mestre', ?, ?)").run(id, actor, timestamp, timestamp);
  const photo = (id, productId, actor, view) => sql.prepare("INSERT INTO photos (id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, ?, ?, 'image/jpeg', 1, ?, ?, ?)").run(id, actor, productId, `${id}.jpg`, view, id, id, timestamp);
  return { sql, store, parser, load, begin, stage, imported, product, photo, beforeBatch: fn => beforeBatch = fn, loseResponse: () => lostResponse = true, close: () => sql.close() };
}
const rejectsStatus = (run, status) => assert.rejects(run, error => error.status === status);

test("No position is visible before complete upload, and commit checks every chunk", async f => {
  assert.equal((await f.store.getPortfolioDashboard(owner)).snapshot, null);
  const records = Array.from({ length: 251 }, (_, i) => record(i + 2));
  const { status } = await f.begin(records);
  await f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: records.slice(0, 250) });
  const resumed = await f.begin(records, { asOfDate: "2026-11-12" });
  assert.equal(resumed.status.snapshot.id, status.snapshot.id); assert.equal(resumed.status.snapshot.asOfDate, "2026-11-11");
  assert.deepEqual(resumed.status.receivedChunks, [0]);
  await rejectsStatus(() => f.store.commitPortfolioImport(owner, status.snapshot.id), 409);
  assert.equal((await f.store.getPortfolioDashboard(owner)).snapshot, null);
  await rejectsStatus(() => f.store.getPortfolioDashboard(owner, { snapshotId: status.snapshot.id }), 409);
  await f.store.putPortfolioImportChunk(owner, status.snapshot.id, 1, { records: records.slice(250) });
  const complete = await f.store.commitPortfolioImport(owner, status.snapshot.id);
  assert.equal(complete.status, "complete"); assert.equal(complete.receivedRows, 251);
  const view = await f.store.getPortfolioDashboard(owner);
  assert.equal(view.totals.soldQuantity, 251 * 12); assert.equal(view.totals.invoicedQuantity, 251 * 8); assert.equal(view.totals.balanceQuantity, 251 * 4);
  assert.equal(view.totals.soldValueCents, 251 * 12000); assert.equal(view.totals.orderCount, 1); assert.equal(view.rows.total, 251);
});

test("Identical ERP rows with distinct source lines are retained; source line collisions are atomic failures", async f => {
  const source = [record(2), record(3)];
  const { status } = await f.begin(source, { chunkCount: 2 });
  await f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: [source[0]] });
  await rejectsStatus(() => f.store.putPortfolioImportChunk(owner, status.snapshot.id, 1, { records: [source[0]] }), 409);
  assert.deepEqual((await f.store.getPortfolioImportStatus(owner, status.snapshot.id)).receivedChunks, [0]);
  await f.store.putPortfolioImportChunk(owner, status.snapshot.id, 1, { records: [source[1]] });
  await f.store.commitPortfolioImport(owner, status.snapshot.id);
  const view = await f.store.getPortfolioDashboard(owner);
  assert.equal(view.totals.rowCount, 2); assert.equal(view.totals.orderCount, 1); assert.equal(view.totals.soldQuantity, 24);
});

test("Retry after lost chunk response, repeated commit and re-upload never duplicate data", async f => {
  const source = [record(2)]; const { status, input } = await f.begin(source);
  f.loseResponse(); await assert.rejects(() => f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: source }), /Lost response/);
  await f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: source });
  const first = await f.store.commitPortfolioImport(owner, status.snapshot.id);
  const again = await f.store.commitPortfolioImport(owner, status.snapshot.id);
  assert.equal(first.id, again.id); assert.equal(first.committedAt, again.committedAt);
  const retry = await f.store.beginPortfolioImport(owner, { ...input, fileName: "renamed.csv", asOfDate: "2026-11-20" });
  assert.equal(retry.alreadyImported, true); assert.equal(retry.snapshot.id, first.id); assert.equal(retry.snapshot.asOfDate, "2026-11-11");
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS total FROM portfolio_rows").get().total, 1);
  await rejectsStatus(() => f.store.putPortfolioImportChunk(owner, first.id, 0, { records: [record(2, { NOME_COR: "Alterada" })] }), 409);
});

test("Concurrent matching chunk retries keep one manifest and one set of rows", async f => {
  const source = [record(2), record(3)]; const { status } = await f.begin(source);
  const results = await Promise.all([f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: source }), f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: source })]);
  assert.equal(results.length, 2);
  assert.equal((await f.store.getPortfolioImportStatus(owner, status.snapshot.id)).snapshot.receivedRows, 2);
  await f.store.commitPortfolioImport(owner, status.snapshot.id);
  assert.equal((await f.store.getPortfolioDashboard(owner)).totals.rowCount, 2);
});

test("SALDOS stays separate; delivery year/month drives sold, invoiced and balance measures", async f => {
  await f.imported([
    record(2), record(3, { COLECAO: "  saldos  ", COL: "49", ENTREGA: "15/01/2026" }),
    record(4, { ENTREGA: "01/02/2026", SITUACAO: "15 - Outros", FATURADO: "0", SALDO: "12", VALOR_FATURADO: "0", VALOR_SALDO: "120" }),
    record(5, { ENTREGA: "15/01/2027", EMISSAO: "01/11/2026" }),
  ]);
  const regular = await f.store.getPortfolioDashboard(owner);
  assert.equal(regular.filters.year, 2026); assert.equal(regular.filters.scope, "regular"); assert.equal(regular.totals.rowCount, 2);
  assert.equal(regular.totals.soldQuantity, 24); assert.equal(regular.totals.invoicedQuantity, 8); assert.equal(regular.totals.balanceQuantity, 16);
  assert.equal(regular.months.length, 12); assert.equal(regular.months[0].soldQuantity, 12); assert.equal(regular.months[1].balanceQuantity, 12);
  assert.deepEqual(regular.facets.years, [2026, 2027]);
  const jan = await f.store.getPortfolioDashboard(owner, { month: "1" });
  assert.equal(jan.totals.rowCount, 1); assert.equal(jan.months[1].soldQuantity, 12, "Month chart intentionally retains all months with other filters");
  const saldos = await f.store.getPortfolioDashboard(owner, { scope: "saldos" });
  assert.equal(saldos.totals.rowCount, 1); assert.equal(saldos.totals.soldQuantity, 12); assert.equal(saldos.rows.items[0].collectionCode, "49");
  assert.equal((await f.store.getPortfolioDashboard(owner, { year: "2027" })).totals.rowCount, 1);
});

test("Search narrows across fields, ignores accents/case, preserves date terms and supports reference suffixes", async f => {
  await f.imported([
    record(2), record(3, { GRUPO_ECONOMICO: "OUTRO GRUPO", NOME_COR: "PRETO", COR: "PL000A", ENTREGA: "20/02/2026", GRUPO: "B1018@", PRODUTO: "B1018@.S.PL000A" }),
  ]);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "sao jose creme" })).rows.total, 1);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "ABC123 Especial" })).rows.total, 2);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "15/01/2026" })).rows.total, 1);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "2026-02" })).rows.total, 1);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "b1018@ preto" })).rows.total, 1);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "sao jose preto" })).rows.total, 0);
  assert.equal((await f.store.getPortfolioDashboard(owner, { q: "zznonexistent' OR 1=1 --" })).rows.total, 0);
});

test("Filters cross dimensions and aggregate colors by code despite description variations", async f => {
  await f.imported([
    record(2, { NOME_COR: "MARROM ACORN", COR: "PL0063" }),
    record(3, { NOME_COR: "MARROM ACCORN", COR: "PL0063" }),
    record(4, { CODIGO_EMPRESA: "12", NOME_EMPRESA: "PLN", ART: "1", ARTIGO: "CARECA M/C", GRUPO: "B1018" }),
  ]);
  const view = await f.store.getPortfolioDashboard(owner, { company: "4", economicGroup: "grupo sao jose", article: "3", color: "PL0063", reference: "A2149" });
  assert.equal(view.totals.rowCount, 2); assert.equal(view.rankings.color.length, 1); assert.equal(view.rankings.color[0].code, "PL0063");
  assert.equal(view.rankings.color[0].soldQuantity, 24); assert.equal(view.facets.companies.length, 2, "Facets keep the full position/year/scope context");
  assert.equal(view.totals.orderCount, 1);
  assert.equal((await f.store.getPortfolioDashboard(owner)).totals.orderCount, 2, "Equal order codes at different companies remain distinct");
});

test("History is immutable and positions are never summed; older re-upload does not replace latest", async f => {
  const first = await f.imported([record(2)], { asOfDate: "2026-11-10" });
  const second = await f.imported([record(2, { VENDIDO: "20", FATURADO: "16", VALOR_FATURADO: "160" })], { asOfDate: "2026-11-11" });
  let current = await f.store.getPortfolioDashboard(owner);
  assert.equal(current.snapshot.id, second.id); assert.equal(current.totals.soldQuantity, 20); assert.equal(current.snapshots.length, 2);
  assert.equal((await f.store.getPortfolioDashboard(owner, { snapshotId: first.id })).totals.soldQuantity, 12);
  await f.begin([record(2)], { asOfDate: "2026-11-20" });
  current = await f.store.getPortfolioDashboard(owner);
  assert.equal(current.snapshot.id, second.id); assert.equal(current.totals.soldQuantity, 20);
});

test("Owner isolation applies to uploads, history, dashboard, status and acervo photos", async f => {
  f.product("mine"); f.product("theirs", other); f.photo("my-back", "mine", owner, "costas"); f.photo("my-front", "mine", owner, "frente"); f.photo("foreign-front", "theirs", other, "frente");
  const mine = await f.imported([record(2)]);
  const theirs = await f.imported([record(2)], {}, other);
  assert.notEqual(mine.id, theirs.id);
  await rejectsStatus(() => f.store.getPortfolioImportStatus(other, mine.id), 404);
  await rejectsStatus(() => f.store.commitPortfolioImport(other, mine.id), 404);
  await rejectsStatus(() => f.store.putPortfolioImportChunk(other, mine.id, 0, { records: [record(2)] }), 404);
  await rejectsStatus(() => f.store.getPortfolioDashboard(other, { snapshotId: mine.id }), 404);
  const view = await f.store.getPortfolioDashboard(owner);
  assert.equal(view.rows.items[0].productId, "mine"); assert.equal(view.rows.items[0].coverUrl, "/api/photos/my-front");
  assert.equal(view.rankings.reference[0].coverUrl, undefined, "Rankings do not fetch decorative photos for every matching reference"); assert.equal(view.snapshots.length, 1);
  assert.equal(f.sql.prepare("SELECT name FROM products WHERE id = 'mine'").get().name, "Produto mestre");
});

test("Pagination and validation reject malformed uploads without corrupting current data", async f => {
  const current = await f.imported([record(2), record(3), record(4)]);
  const page = await f.store.getPortfolioDashboard(owner, { page: "2", pageSize: "2" });
  assert.equal(page.rows.items.length, 1); assert.equal(page.rows.total, 3); assert.equal(page.rows.page, 2);
  const { status } = await f.begin([record(5)], { fileHash: "e".repeat(64) });
  await rejectsStatus(() => f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: [record(5, { ENTREGA: "31/02/2026" })] }), 400);
  await rejectsStatus(() => f.store.putPortfolioImportChunk(owner, status.snapshot.id, 0, { records: [record(5, { SALDO: "-1" })] }), 400);
  await rejectsStatus(() => f.store.putPortfolioImportChunk(owner, status.snapshot.id, 1, { records: [record(5)] }), 400);
  await rejectsStatus(() => f.store.getPortfolioDashboard(owner, { month: 13 }), 400);
  await rejectsStatus(() => f.store.getPortfolioDashboard(owner, { scope: "all" }), 400);
  await rejectsStatus(() => f.begin([record(5)], { asOfDate: "2026-02-30" }), 400);
  assert.equal((await f.store.getPortfolioImportStatus(owner, status.snapshot.id)).snapshot.receivedRows, 0);
  assert.equal((await f.store.getPortfolioDashboard(owner)).snapshot.id, current.id);
});

test("CSRF and actor checks wrap the upload routes", async f => {
  const beginRoute = f.load("app/api/portfolio/imports/route.ts");
  const unauthorized = await beginRoute.POST(new Request("https://pln.example/api/portfolio/imports", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }));
  assert.equal(unauthorized.status, 401);
  const crossOrigin = await beginRoute.POST(new Request("https://pln.example/api/portfolio/imports", { method: "POST", headers: { "Content-Type": "application/json", "oai-authenticated-user-id": owner, origin: "https://other.example" }, body: "{}" }));
  assert.equal(crossOrigin.status, 403);
});

test("Independent sections preserve totals, paginated ranking order and the immutable selected position", async f => {
  const source = [
    record(2, { GRUPO: "A100", VENDIDO: "100", FATURADO: "0", SALDO: "100", UNITARIO: "1", VALOR_SALDO: "100", VALOR_FATURADO: "0" }),
    record(3, { GRUPO: "B100", VENDIDO: "10", FATURADO: "0", SALDO: "10", UNITARIO: "20", VALOR_SALDO: "200", VALOR_FATURADO: "0" }),
    record(4, { GRUPO: "C100", VENDIDO: "50", FATURADO: "0", SALDO: "50", UNITARIO: "3", VALOR_SALDO: "150", VALOR_FATURADO: "0" }),
  ];
  const first = await f.imported(source, { asOfDate: "2026-11-10" });
  const meta = await f.store.getPortfolioSection(owner, { section: "meta" });
  assert.equal(meta.section, "meta"); assert.equal(meta.snapshot.id, first.id); assert.equal(meta.snapshots.length, 1);
  const context = { snapshotId: meta.snapshot.id };
  const summary = await f.store.getPortfolioSection(owner, { ...context, section: "summary" });
  assert.equal(summary.totals.balanceQuantity, 160); assert.equal(summary.totals.balanceValueCents, 45000);
  assert.equal(summary.months[0].balanceQuantity, 160); assert.deepEqual(summary.snapshots, []);
  const byValue = await f.store.getPortfolioSection(owner, { ...context, section: "ranking", dimension: "reference", metric: "value", rankPageSize: 1 });
  assert.equal(byValue.ranking.total, 3); assert.equal(byValue.ranking.items[0].key, "B100");
  const byQuantity = await f.store.getPortfolioSection(owner, { ...context, section: "ranking", dimension: "reference", metric: "quantity", rankPageSize: 1 });
  assert.equal(byQuantity.ranking.total, 3); assert.equal(byQuantity.ranking.items[0].key, "A100");
  const next = await f.store.getPortfolioSection(owner, { ...context, section: "ranking", dimension: "reference", metric: "quantity", rankPageSize: 1, rankPage: 2 });
  assert.equal(next.ranking.items[0].key, "C100"); assert.equal(next.ranking.page, 2);
  const last = await f.store.getPortfolioSection(owner, { ...context, section: "ranking", dimension: "reference", rankPageSize: 1, rankPage: 4 });
  assert.equal(last.ranking.total, 3); assert.deepEqual(last.ranking.items, []);
  const rows = await f.store.getPortfolioSection(owner, { ...context, section: "rows", pageSize: 2, page: 2 });
  assert.equal(rows.rows.items.length, 1); assert.equal(rows.rows.total, 3);
  const facets = await f.store.getPortfolioSection(owner, { ...context, section: "facets" });
  assert.equal(facets.facets.references.length, 3);
  const second = await f.imported([record(2)], { asOfDate: "2026-11-11" });
  const latest = await f.store.getPortfolioSection(owner, { section: "meta" });
  assert.equal(latest.snapshot.id, second.id); assert.equal(latest.snapshots.length, 2);
  assert.equal((await f.store.getPortfolioSection(owner, { ...context, section: "summary" })).totals.balanceQuantity, 160);
  assert.equal((await f.store.getPortfolioSection(owner, { snapshotId: latest.snapshot.id, section: "summary" })).totals.balanceQuantity, 4);
  await rejectsStatus(() => f.store.getPortfolioSection(other, { ...context, section: "summary" }), 404);
});

test("Cached reads distinguish dimensions with equal bindings and return independent values", async f => {
  const snapshot = await f.imported([
    record(2, { CODIGO_EMPRESA: "4", ART: "3", GRUPO: "COMPANY-FOUR" }),
    record(3, { CODIGO_EMPRESA: "12", ART: "4", GRUPO: "ARTICLE-FOUR", VENDIDO: "20", FATURADO: "16", VALOR_FATURADO: "160" }),
  ]);
  const selected = { snapshotId: snapshot.id };
  const company = await f.store.getPortfolioSection(owner, { ...selected, section: "summary", company: "4" });
  const article = await f.store.getPortfolioSection(owner, { ...selected, section: "summary", article: "4" });
  assert.equal(company.totals.soldQuantity, 12); assert.equal(article.totals.soldQuantity, 20);
  const companyRows = await f.store.getPortfolioSection(owner, { ...selected, section: "rows", company: "4" });
  const articleRows = await f.store.getPortfolioSection(owner, { ...selected, section: "rows", article: "4" });
  assert.equal(companyRows.rows.items[0].reference, "COMPANY-FOUR"); assert.equal(articleRows.rows.items[0].reference, "ARTICLE-FOUR");
  company.totals.soldQuantity = 999;
  assert.equal((await f.store.getPortfolioSection(owner, { ...selected, section: "summary", company: "4" })).totals.soldQuantity, 12);
});

test("Search keeps literal substring semantics for long terms and SQL pattern characters", async f => {
  const longName = "CLIENTE" + "X".repeat(100);
  await f.imported([record(2, { NOME_CLIENTE: longName, PEDIDO_CLIENTE: "PEDIDO_100%" }), record(3)]);
  assert.equal((await f.store.getPortfolioSection(owner, { section: "summary", q: longName.toLowerCase() })).totals.rowCount, 1);
  assert.equal((await f.store.getPortfolioSection(owner, { section: "rows", q: "PEDIDO_100%" })).rows.total, 1);
  assert.equal((await f.store.getPortfolioSection(owner, { section: "summary", q: "_100%" })).totals.rowCount, 1);
  assert.equal((await f.store.getPortfolioSection(owner, { section: "summary", q: "%does-not-exist_" })).totals.rowCount, 0);
  await rejectsStatus(() => f.store.getPortfolioSection(owner, { section: "unknown" }), 400);
  await rejectsStatus(() => f.store.getPortfolioSection(owner, { section: "ranking", dimension: "unknown" }), 400);
  await rejectsStatus(() => f.store.getPortfolioSection(owner, { section: "ranking", metric: "unknown" }), 400);
  await rejectsStatus(() => f.store.getPortfolioSection(owner, { section: "ranking", rankPageSize: 101 }), 400);
  await rejectsStatus(() => f.store.getPortfolioSection(owner, { section: "ranking", rankPage: 0 }), 400);
});

let failed = 0;
for (const { name, run } of tests) {
  const f = fixture();
  try { await run(f); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}`, error); }
  finally { f.close(); }
}

if (process.env.PORTFOLIO_TEST_CSV) {
  const f = fixture();
  try {
    const started = Date.now();
    const bytes = fs.readFileSync(process.env.PORTFOLIO_TEST_CSV);
    let decoded;
    try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { decoded = new TextDecoder("windows-1252").decode(bytes); }
    const parsed = f.parser.parsePortfolioCsv(decoded);
    assert.equal(parsed.errorCount, 0);
    assert.equal(parsed.records.length, 38526);
    const imported = await f.imported(parsed.records, { headers: parsed.headers, encoding: "Windows-1252" });
    const queryStarted = performance.now();
    const regular = await f.store.getPortfolioDashboard(owner);
    const dashboardMs = Math.round(performance.now() - queryStarted);
    const saldos = await f.store.getPortfolioDashboard(owner, { scope: "saldos" });
    assert.equal(regular.totals.rowCount, 38071); assert.equal(regular.totals.soldQuantity, 1607842); assert.equal(regular.totals.invoicedQuantity, 1276217); assert.equal(regular.totals.balanceQuantity, 331625);
    assert.equal(regular.totals.soldValueCents, 3684638365); assert.equal(regular.totals.invoicedValueCents, 2890486245); assert.equal(regular.totals.balanceValueCents, 794152120);
    assert.equal(saldos.totals.rowCount, 441);
    assert.equal((await f.store.getPortfolioDashboard(owner, { year: "2027" })).totals.rowCount, 14);
    assert.equal(regular.months.reduce((sum, month) => sum + month.soldValueCents, 0), regular.totals.soldValueCents);
    const repeat = await f.begin(parsed.records, { headers: parsed.headers, encoding: "Windows-1252" });
    assert.equal(repeat.status.alreadyImported, true); assert.equal(repeat.status.snapshot.id, imported.id);
    console.log(`PASS private CSV full-volume import and totals (${parsed.records.length} rows; ${Date.now()-started}ms; full dashboard ${dashboardMs}ms)`);
  } catch (error) { failed++; console.error("FAIL private CSV full-volume import", error); }
  finally { f.close(); }
}
if (failed) process.exitCode = 1;
else console.log(`All ${tests.length} portfolio store tests passed.`);
