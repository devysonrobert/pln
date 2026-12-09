// Mede linhas lidas/escritas do D1 por rota com o mesmo motor SQLite do D1 (Miniflare/workerd).
// Dados SINTÉTICOS no volume real da PLN (carteira ≈ 38,5 mil linhas, títulos ≈ 7 mil, produtos ≈ 7,2 mil).
// Uso:
//   node scripts/measure-d1-reads.mjs --seed            (cria a base em .wrangler/measure-d1, ~2 min)
//   node scripts/measure-d1-reads.mjs --out antes.json  (mede cada rota "a frio" e grava totais para conciliação)
//   node scripts/measure-d1-reads.mjs --compare antes.json depois.json
// Não é teste de regressão (não roda no CI); é a régua usada no PR de redução de leituras.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { Miniflare } from "miniflare";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), nativeRequire = createRequire(import.meta.url);
const args = process.argv.slice(2), flag = name => args.includes(name), value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const owner = "measure-owner";
const persist = path.join(root, ".wrangler", "measure-d1");

if (flag("--compare")) {
  const [a, b] = [value("--compare"), args[args.indexOf("--compare") + 2]].map(file => JSON.parse(fs.readFileSync(file, "utf8")));
  let diverged = 0;
  console.log("rota".padEnd(44), "antes".padStart(10), "depois".padStart(10), "  totais");
  for (const name of Object.keys(a)) {
    const same = JSON.stringify(a[name].result) === JSON.stringify(b[name]?.result);
    if (!same) diverged++;
    console.log(name.padEnd(44), String(a[name].rowsRead).padStart(10), String(b[name]?.rowsRead ?? "-").padStart(10), same ? "  iguais" : "  DIVERGEM");
  }
  process.exit(diverged ? 1 : 0);
}

if (flag("--seed")) fs.rmSync(persist, { recursive: true, force: true });
const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok') } }", d1Databases: ["DB"], d1Persist: persist });
const raw = await mf.getD1Database("DB");

let meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
const verbose = flag("--verbose");
const count = (meta, query = "") => { if (verbose) console.log("   ", String(meta?.rows_read ?? 0).padStart(8), query.replace(/\s+/g, " ").slice(0, 150));
  meter.rowsRead += Number(meta?.rows_read ?? 0); meter.rowsWritten += Number(meta?.rows_written ?? 0); meter.queries++; };
class Statement {
  constructor(query, values = []) { this.query = query; this.values = values; }
  bind(...values) { return new Statement(this.query, values); }
  inner() { return raw.prepare(this.query).bind(...this.values); }
  async all() { const r = await this.inner().all(); count(r.meta, this.query); return r; }
  async run() { const r = await this.inner().run(); count(r.meta, this.query); return r; }
  // first()/raw() do D1 não devolvem meta: mede via all() com o mesmo SQL.
  async first(key) { const row = (await this.all()).results[0]; return key ? row?.[key] ?? null : row ?? null; }
  async raw() { return (await this.all()).results.map(row => Object.values(row)); }
}
const database = {
  prepare: query => new Statement(query),
  async batch(list) { const r = await raw.batch(list.map(s => s.inner())); r.forEach((item, i) => count(item.meta, list[i].query)); return r; },
  async exec(query) { return raw.exec(query); },
};

function loader() {
  const modules = new Map();
  return function load(relative) {
    const filename = path.resolve(root, relative);
    if (modules.has(filename)) return modules.get(filename).exports;
    const loaded = { exports: {} }; modules.set(filename, loaded);
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const require = s => {
      if (s === "cloudflare:workers") return { env: { DB: database } };
      if (!s.startsWith(".") && !s.startsWith("@/")) return nativeRequire(s);
      const p = s.startsWith("@/") ? path.resolve(root, s.slice(2)) : path.resolve(path.dirname(filename), s);
      return load([p, `${p}.ts`, `${p}.mjs`].find(x => fs.existsSync(x) && fs.statSync(x).isFile()));
    };
    new vm.Script(`(function(require,module,exports){${source}\n})`, { filename }).runInThisContext()(require, loaded, loaded.exports);
    return loaded.exports;
  };
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = days => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const br = iso => iso.split("-").reverse().join("/");
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
let seedState = 12345;
const rnd = n => { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState % n; };

async function seed() {
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) {
    for (const statement of fs.readFileSync(path.join(root, "drizzle", name), "utf8").split("--> statement-breakpoint")) if (statement.trim()) await raw.prepare(statement).run();
  }
  const load = loader(), portfolio = load("lib/portfolio-store.ts"), receivables = load("lib/receivables-store.ts");
  const collections = ["VERAO 2027", "INVERNO 2026", "ALTO VERAO 2027", "BASICOS", "SALDOS"];
  const carteira = Array.from({ length: 38_526 }, (_, i) => {
    const group = rnd(420), ref = `A${1000 + rnd(850)}`, month = 1 + rnd(12), year = 2026 + (rnd(4) === 0 ? 1 : 0), sold = 1 + rnd(40), inv = rnd(sold + 1);
    return { sourceRow: i + 2, values: {
      ART: String(rnd(30)), ARTIGO: `ARTIGO ${rnd(30)}`, CANC: "0", CNPJ: `cliente-${group}`, CODIGO_EMPRESA: rnd(3) ? "4" : "012", COL: "84",
      COLECAO: collections[rnd(collections.length)], COR: `PL${rnd(60)}`, DEP: "555", EMISSAO: "01/10/2025",
      ENTREGA: `${String(1 + rnd(28)).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`, FANTASIA: `Loja ${group}`, FATURADO: String(inv),
      GRUPO: ref, GRUPO_ECONOMICO: `GRUPO ${group}`, LIN: "4", LINHA: "ADULTO", NARRATIVA: "PECA", NOME_CLIENTE: `Cliente ${group} Ltda`,
      NOME_COR: `COR ${rnd(60)}`, NOME_EMPRESA: "EMPRESA TESTE LTDA", NOME_GRUPO: "PECA", NOME_REGIAO: "NACIONAL", NOME_REPRESENTANTE: `${String(rnd(30)).padStart(5, "0")} - REP ${rnd(30)}`,
      PEDIDO: String(40000 + rnd(9000)), PEDIDO_CLIENTE: "PC", PERIODO: "2556", PRODUTO: `${ref}.M.PL1`, REGIAO: "0", REP: "1", RESERVADO: "0",
      SALDO: String(sold - inv), SITUACAO: "0 - Liberado", TAM: "M", TIPO: "555 - Outros", UF: "SP", UNITARIO: "50", VENDIDO: String(sold),
      VALOR_SALDO: String((sold - inv) * 50), VALOR_FATURADO: String(inv * 50),
    } };
  });
  const input = { fileName: "carteira.csv", fileHash: await digest("carteira-sintetica"), totalRows: carteira.length, chunkCount: Math.ceil(carteira.length / 250), asOfDate: today, encoding: "UTF-8", headers: Object.keys(carteira[0].values) };
  meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
  const started = await portfolio.beginPortfolioImport(owner, input);
  for (let i = 0; i < input.chunkCount; i++) await portfolio.putPortfolioImportChunk(owner, started.snapshot.id, i, { records: carteira.slice(i * 250, (i + 1) * 250) });
  await portfolio.commitPortfolioImport(owner, started.snapshot.id);
  console.log("importação da carteira:", meter);

  const titulos = Array.from({ length: 7_006 }, (_, i) => {
    const group = rnd(380), note = 1000 + Math.floor(i / 3), company = note % 3 ? "4" : "12", balance = rnd(8) === 0 ? 0 : 100 + rnd(500_000);
    return { sourceRow: i + 2, values: {
      CODIGO_EMPRESA: company, NOME_EMPRESA: "Emissora Teste", NOME_FANTASIA: company === "4" ? "EMISSORA" : "OUTRA", CNPJ_CPF: `1234567800${String(group).padStart(4, "0")}`,
      NOME_CLIENTE: `Cliente ${group} Ltda`, GRU_ECO: String(group), GRU_ECONOMICO: `GRUPO ${group}`, REPRESENTANTE: `REP ${rnd(30)}`, NOTAFISCAL: String(note),
      PEDIDOVENDA: "55", PEDIDOCLIENTE: "PC", DATAEMISSAO: br(shift(-200)), DATAVENCTO: br(shift(-150 + rnd(330))), DATAPRORROGACAO: "",
      CODCANCELAMENTO: rnd(40) === 0 ? "9" : "0", DESCCODCANCELAMENTO: "", DUPLICATA: `${note}-${i % 3 + 1}`, TIPOTITULO: "01 - BOLETO FATURAMENTO",
      PORTADOR: "000 - .", POSICAO: "00 - NAO DEFINIDO", VALORDUPLICATA: `${Math.floor((balance + 1000) / 100)},00`, SALDODUPLICATA: `${Math.floor(balance / 100)},${String(balance % 100).padStart(2, "0")}`,
    } };
  });
  async function importTitulos(records, kind) {
    const context = await receivables.getReceivablesContext(owner);
    const start = { kind, fileName: `${kind}.csv`, fileHash: await digest(`${kind}-sintetico`), asOfDate: today, encoding: "UTF-8", headers: Object.keys(records[0].values), totalRows: records.length, chunkCount: Math.ceil(records.length / 250), expectedRevision: context.revision };
    const staging = await receivables.beginReceivablesImport(owner, start);
    for (let i = 0; i < start.chunkCount; i++) await receivables.putReceivablesChunk(owner, staging.snapshot.id, i, { records: records.slice(i * 250, (i + 1) * 250) });
    const fresh = await receivables.getReceivablesContext(owner);
    return receivables.commitReceivablesImport(owner, staging.snapshot.id, { expectedRevision: fresh.revision });
  }
  meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
  await importTitulos(titulos, "base");
  console.log("importação da base de títulos:", meter);
  // Lista da carteira simples: ~1.200 notas acompanhadas (por nome fantasia + nota).
  const notes = [...new Set(titulos.map(t => `${t.values.NOME_FANTASIA}|${t.values.NOTAFISCAL}`))].filter(() => rnd(2) === 0).slice(0, 1200);
  meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
  await importTitulos(notes.map((key, i) => { const [fantasia, nota] = key.split("|"); return { sourceRow: i + 2, values: { NOME_FANTASIA: fantasia, NOTAFISCAL: nota } }; }), "selection");
  console.log("importação da seleção:", meter);

  const products = [];
  for (let i = 0; i < 7_208; i++) products.push(raw.prepare("INSERT INTO products(id, owner_id, reference, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(`p${i}`, owner, `R${i}`, today, today));
  for (let i = 0; i < products.length; i += 500) await raw.batch(products.slice(i, i + 500));
  const photos = [];
  for (let i = 0; i < 5_000; i++) photos.push(raw.prepare("INSERT INTO photos(id, owner_id, product_id, filename, view, mime, size, sha256, object_key, created_at) VALUES (?, ?, ?, 'f.jpg', 'frente', 'image/jpeg', 1, ?, ?, ?)").bind(`ph${i}`, owner, `p${i}`, `h${i}`, `k${i}`, today));
  for (let i = 0; i < photos.length; i += 500) await raw.batch(photos.slice(i, i + 500));
  console.log("base sintética pronta em", persist);
}

const month = today.slice(0, 7), [year, mm] = month.split("-");
const scenarios = {
  "GET /api/stats": l => l("lib/catalog-store.ts").getStats(owner),
  "GET /api/catalogs": l => l("lib/catalog-store.ts").listCatalogs(owner),
  "GET /api/sales/dashboard": l => l("lib/sales-store.ts").getSalesDashboard(owner),
  "GET /api/portfolio summary (Início)": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "summary", scope: "regular", year, month: String(Number(mm)) }),
  "GET /api/portfolio meta": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "meta", year }),
  "GET /api/portfolio summary (Carteira)": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "summary", year }),
  "GET /api/portfolio facets": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "facets", year }),
  "GET /api/portfolio ranking": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "ranking", year }),
  "GET /api/portfolio rows": l => l("lib/portfolio-store.ts").getPortfolioSection(owner, { section: "rows", year }),
  "GET /api/finance summary receivable": l => l("lib/finance-store.ts").getFinanceSection(owner, "summary", { direction: "receivable", month }),
  "GET /api/finance summary payable": l => l("lib/finance-store.ts").getFinanceSection(owner, "summary", { direction: "payable", month }),
  "GET /api/receivables context": l => l("lib/receivables-store.ts").getReceivablesSection(owner, "context", {}),
  "GET /api/receivables summary (Início)": l => l("lib/receivables-store.ts").getReceivablesSection(owner, "summary", { month }),
  "GET /api/receivables facets": l => l("lib/receivables-store.ts").getReceivablesSection(owner, "facets", {}),
  "GET /api/receivables matrix": l => l("lib/receivables-store.ts").getReceivablesSection(owner, "matrix", {}),
  "GET /api/receivables titles": l => l("lib/receivables-store.ts").getReceivablesSection(owner, "titles", {}),
  "GET /api/dashboard facets": l => l("lib/dashboard-store.ts").getDashboardSection(owner, { section: "facets" }),
  "GET /api/dashboard overview": l => l("lib/dashboard-store.ts").getDashboardSection(owner, { section: "overview" }),
  "GET /api/dashboard overview finScope=all": l => l("lib/dashboard-store.ts").getDashboardSection(owner, { section: "overview", finScope: "all" }),
  "GET /api/dashboard rows commercial": l => l("lib/dashboard-store.ts").getDashboardSection(owner, { section: "rows", source: "commercial" }),
  "GET /api/dashboard rows finance": l => l("lib/dashboard-store.ts").getDashboardSection(owner, { section: "rows", source: "finance" }),
};

// Ids aleatórios e instantes mudam a cada carga sintética: ficam fora da comparação de totais.
const volatile = new Set(["id", "snapshotId", "baseId", "selectionId", "parentId", "createdAt", "committedAt", "updatedAt"]);
const stable = value => JSON.parse(JSON.stringify(value, (key, v) => volatile.has(key) ? undefined : v));

if (flag("--seed")) await seed();
else {
  const out = {};
  const only = value("--only");
  for (const [name, run] of Object.entries(scenarios)) {
    if (only && !name.includes(only)) continue;
    meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
    let result;
    try { result = stable(await run(loader())); } catch (error) { result = { error: String(error?.message ?? error) }; }
    const cold = { ...meter };
    // Segunda chamada em outro isolate (sem cache em memória): mostra o efeito de cache persistente.
    meter = { rowsRead: 0, rowsWritten: 0, queries: 0 };
    try { await run(loader()); } catch { /* mesma falha da primeira chamada */ }
    out[name] = { ...cold, repeatRowsRead: meter.rowsRead, repeatRowsWritten: meter.rowsWritten, result };
    console.log(name.padEnd(44), String(cold.rowsRead).padStart(9), "lidas", String(cold.rowsWritten).padStart(6), "escritas", String(cold.queries).padStart(3), "consultas | repetição:", meter.rowsRead, "lidas");
  }
  const total = Object.values(out).reduce((s, r) => s + r.rowsRead, 0);
  console.log("TOTAL (1ª chamada de cada rota)".padEnd(44), total);
  if (value("--out")) fs.writeFileSync(value("--out"), JSON.stringify(out, null, 1));
}
await mf.dispose();
