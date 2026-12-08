import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { File } from "node:buffer";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Synthetic fixtures only. Private CSVs/oracles can be supplied without copying them into the repo:
// node scripts/test-portfolio-csv.mjs [--file /path/report.csv] [--audit /path/audit.json]
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function loadTs(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const require = specifier => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const base = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const candidate = [base, base + ".ts", base + ".tsx", base + ".js"].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    if (!candidate) throw new Error(`Cannot resolve ${specifier} from ${filename}`);
    return loadTs(candidate);
  };
  new vm.Script("(function(require,module,exports){\n" + js + "\n})", { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}

const csv = loadTs("lib/portfolio-csv.ts");
const { PORTFOLIO_LIMITS } = loadTs("lib/portfolio-types.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const base = {
  ART: "01", ARTIGO: "Camiseta", CANC: "0", CNPJ: "00000000000000", CODIGO_EMPRESA: "4",
  COL: "84", COLECAO: "Coleção QA 2026", COR: "QA001", DEP: "555", EMISSAO: "20/12/2025",
  ENTREGA: "19/08/2026", FANTASIA: "Loja QA", FATURADO: "4", GRUPO: "A100@", GRUPO_ECONOMICO: "Grupo QA",
  LIN: "1", LINHA: "Linha QA", NARRATIVA: "Produto de teste", NOME_CLIENTE: "Cliente QA", NOME_COR: "Café",
  NOME_EMPRESA: "Empresa QA", NOME_GRUPO: "Camiseta QA", NOME_REGIAO: "Sul", NOME_REPRESENTANTE: "Representante QA",
  PEDIDO: "000123", PEDIDO_CLIENTE: "PC-01", PERIODO: "QA", PRODUTO: "A100@.S.QA001", REGIAO: "1", REP: "1",
  RESERVADO: "2", SALDO: "6", SITUACAO: "0 - Liberado", TAM: "S", TIPO: "555 - Outros", UF: "SC",
  UNITARIO: "17,90", VENDIDO: "10", VALOR_SALDO: "107,40", VALOR_FATURADO: "71,60",
};
const headers = Object.keys(base);
const row = (changes = {}) => ({ ...base, ...changes });
function cell(value, delimiter = ";") {
  const text = String(value ?? "");
  return text.includes(delimiter) || /["\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}
function source(rows, { delimiter = ";", columns = headers, bom = "", newline = "\r\n" } = {}) {
  return bom + columns.map(value => cell(value, delimiter)).join(delimiter) + newline
    + rows.map(record => columns.map(key => cell(record[key], delimiter)).join(delimiter)).join(newline) + newline;
}
const parsed = changes => csv.parsePortfolioCsv(source([row(changes)]));
const validated = record => csv.validatePortfolioSourceRecord(record);
function assertBlocked(changes, expected) {
  const result = parsed(changes);
  assert.equal(result.errorCount, 1);
  assert.equal(result.records.length, 0);
  assert.equal(result.totalRows, 1);
  assert.ok(result.issues.some(issue => issue.severity === "error" && expected.test(issue.message)));
}

test("the delivery date controls year/month and exact cents retain the ERP figures", () => {
  const result = parsed();
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 0);
  assert.deepEqual(result.years, [2026]);
  const item = result.preview[0];
  assert.equal(item.emissionDate, "2025-12-20");
  assert.equal(item.deliveryDate, "2026-08-19");
  assert.equal(item.deliveryYear, 2026);
  assert.equal(item.deliveryMonth, 8);
  assert.equal(item.soldValueCents, 17900);
  assert.equal(item.invoicedValueCents, 7160);
  assert.equal(item.balanceValueCents, 10740);
  assert.equal(item.reservedQuantity, 2);
  assert.equal(item.balanceQuantity, 6, "Reserved pieces are already contained in the balance");
  assert.equal(item.orderCode, "000123");
  assert.equal(item.articleCode, "01");
  assert.equal(item.clientDocument, "00000000000000");
});

test("monetary parsing is exact, including large safe values and cent fractions", () => {
  for (const [input, expected] of [["17,90", 1790], ["0,29", 29], ["17.90", 1790], ["1.234,56", 123456], ["R$ 0,01", 1], ["0", 0], ["90071992547409,91", Number.MAX_SAFE_INTEGER]]) {
    assert.equal(csv.parsePortfolioNumber(input, 2), expected, input);
  }
  assert.equal(csv.parsePortfolioNumber("1000", 0), 1000);
  assert.equal(csv.parsePortfolioNumber("1.000,00", 0), 1000);
  const result = parsed({ VENDIDO: "3", FATURADO: "1", SALDO: "2", UNITARIO: "0,29", VALOR_FATURADO: "0,29", VALOR_SALDO: "0,58" });
  assert.equal(result.totals.soldValueCents, 87);
  assert.equal(result.warningCount, 0);
});

test("fractional pieces, negative/scientific values, ambiguous grouping and precision overflow are rejected", () => {
  for (const input of ["1,5", "-1", "1e3", "NaN", "Infinity", "", "1 23", "9007199254740992", "1.000"]) {
    assert.throws(() => csv.parsePortfolioNumber(input, 0), undefined, input);
  }
  for (const input of ["0,001", "-0,01", "1e3", "12,34.56", "90071992547409,92", "1.000"]) {
    assert.throws(() => csv.parsePortfolioNumber(input, 2), undefined, input);
  }
  assertBlocked({ VENDIDO: "1,5" }, /VENDIDO/);
  assertBlocked({ SALDO: "-1" }, /SALDO/);
  assertBlocked({ UNITARIO: "0,001" }, /UNITARIO/);
  assertBlocked({ VENDIDO: "9007199254740991", UNITARIO: "2" }, /precisão/);
});

test("calendar validation rejects impossible dates without local-time rollover", () => {
  assert.equal(csv.parsePortfolioDate("29/02/2024"), "2024-02-29");
  assert.equal(csv.parsePortfolioDate("2026-12-31"), "2026-12-31");
  for (const input of ["29/02/2026", "31/04/2026", "00/01/2026", "01/13/2026", "01/01/1899", "01/01/2201", "", "2026-02-30"]) {
    assert.throws(() => csv.parsePortfolioDate(input), undefined, input);
  }
  assertBlocked({ ENTREGA: "31/04/2026" }, /ENTREGA/);
  assertBlocked({ ENTREGA: "" }, /ENTREGA/);
  assertBlocked({ EMISSAO: "data inválida" }, /EMISSAO/);
  assert.equal(parsed({ EMISSAO: "" }).errorCount, 0, "An absent optional emission date is allowed");
});

test("BOM, quoted separators, escaped quotes and physical source-line numbers survive CSV reading", () => {
  const result = csv.parsePortfolioCsv(source([
    row({ NARRATIVA: 'Frente; coleção, verão\r\nCostas e "detalhe"' }), row({ PEDIDO: "000124" }),
  ], { bom: "\uFEFF" }));
  assert.equal(result.errorCount, 0);
  assert.equal(result.preview[0].description, 'Frente; coleção, verão\nCostas e "detalhe"');
  assert.deepEqual(result.records.map(record => record.sourceRow), [2, 4]);
  assert.equal(result.headers[0], "ART");
});

test("comma and tab delimiters preserve quoted decimal commas", () => {
  for (const delimiter of [",", "\t"]) {
    const result = csv.parsePortfolioCsv(source([row({ NARRATIVA: "Detalhe, café; verão" })], { delimiter }));
    assert.equal(result.delimiter, delimiter);
    assert.equal(result.errorCount, 0);
    assert.equal(result.totals.soldValueCents, 17900);
    assert.equal(result.preview[0].description, "Detalhe, café; verão");
  }
});

test("unclosed quotes, unescaped quotes and characters after closing quotes block parsing", () => {
  const valid = source([row({ NARRATIVA: "QA_MARKER" })]);
  for (const invalid of ['"texto', 'texto"inválido', '"texto"inválido']) {
    assert.throws(() => csv.parsePortfolioCsv(valid.replace("QA_MARKER", invalid)), /aspas/);
  }
});

test("missing/duplicate headers, empty input and wrong-width records cannot silently import", () => {
  assert.throws(() => csv.parsePortfolioCsv(""), /vazio/);
  assert.throws(() => csv.parsePortfolioCsv(source([])), /apenas o cabeçalho/);
  assert.throws(() => csv.parsePortfolioCsv(source([row()], { columns: headers.filter(key => key !== "ENTREGA") })), /ENTREGA/);
  assert.throws(() => csv.parsePortfolioCsv(source([row()], { columns: [...headers, "ART"] })), /repetidos/);
  const wrongWidth = csv.parsePortfolioCsv(source([row()]).trimEnd() + ";extra\r\n");
  assert.equal(wrongWidth.errorCount, 1);
  assert.equal(wrongWidth.records.length, 0);
  assert.match(wrongWidth.issues[0].message, /colunas/);
});

test("invalid controls and overlong fields are blocking row errors", () => {
  assertBlocked({ NARRATIVA: "Texto\u0001inválido" }, /NARRATIVA/);
  assertBlocked({ GRUPO: "A".repeat(81) }, /GRUPO/);
  assert.throws(() => parsed({ NARRATIVA: "A".repeat(PORTFOLIO_LIMITS.cellLength + 1) }), /tamanho permitido/);
});

test("SALDOS is separate after whitespace/accent normalization without hiding other collections", () => {
  const result = csv.parsePortfolioCsv(source([
    row({ COL: "49", COLECAO: "  SÁLDOS  " }),
    row({ PEDIDO: "000124", COLECAO: "Saldos especiais" }),
    row({ PEDIDO: "000125", COL: "49", COLECAO: "Outra coleção" }),
    row({ PEDIDO: "000126", ENTREGA: "10/05/2027" }),
  ]));
  assert.deepEqual(result.years, [2026, 2027]);
  assert.equal(result.scopes.saldos.rowCount, 1);
  assert.equal(result.scopes.saldos.soldQuantity, 10);
  assert.equal(result.scopes.regular.rowCount, 3);
  assert.equal(result.scopes.regular.soldQuantity, 30);
  assert.equal(result.records.length, 4, "Parsing preserves all years; the dashboard applies the selected year");
});

test("identical occurrences and repeated order/SKU lines are preserved while order counts remain distinct", () => {
  const result = csv.parsePortfolioCsv(source([
    row(), row(), row({ VENDIDO: "5", FATURADO: "0", SALDO: "5", VALOR_FATURADO: "0", VALOR_SALDO: "89,50" }),
    row({ CODIGO_EMPRESA: "12" }),
  ]));
  assert.equal(result.records.length, 4);
  assert.deepEqual(result.records.map(record => record.sourceRow), [2, 3, 4, 5]);
  assert.deepEqual(result.records[0].values, result.records[1].values);
  assert.equal(result.totals.soldQuantity, 35);
  assert.equal(result.totals.soldValueCents, 62650);
  assert.equal(result.totals.orderCount, 2, "Equal order numbers in different companies remain distinct");
  assert.equal(result.totals.referenceCount, 1);
  assert.equal(result.duplicateRowCount, 1, "Only the second identical occurrence is reported");
  const repeat = result.issues.find(issue => /idêntica/.test(issue.message));
  assert.equal(repeat?.severity, "warning");
  assert.equal(repeat?.row, 3);
  assert.match(repeat.message, /linha 2/);
});

test("a clean CSV reports no repeated lines", () => {
  const result = csv.parsePortfolioCsv(source([row(), row({ PEDIDO: "000124" })]));
  assert.equal(result.duplicateRowCount, 0);
  assert.equal(result.warningCount, 0);
});

test("ERP reconciliation discrepancies warn and preserve supplied values instead of rewriting them", () => {
  const result = parsed({ SALDO: "7", VALOR_SALDO: "99,99", VALOR_FATURADO: "70" });
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 3);
  assert.ok(result.issues.every(issue => issue.severity === "warning"));
  assert.equal(result.preview[0].balanceQuantity, 7);
  assert.equal(result.preview[0].balanceValueCents, 9999);
  assert.equal(result.preview[0].invoicedValueCents, 7000);
});

test("source codes and unknown economic groups retain raw values for audit", () => {
  const result = parsed({ GRUPO_ECONOMICO: ".", COR: "QA001", NOME_COR: "," });
  assert.equal(result.preview[0].raw.GRUPO_ECONOMICO, ".");
  assert.equal(result.preview[0].economicGroup, "Grupo não informado");
  assert.equal(result.preview[0].colorCode, "QA001");
  assert.equal(result.errorCount, 0);
  assert.ok(result.issues.some(issue => /cor/.test(issue.message)));
});

test("search spans all source fields, ignores accents and keeps date expressions together", () => {
  const result = csv.parsePortfolioCsv(source([
    row({ ERP_EXTRA: "Palavraexclusiva" }),
    row({ PEDIDO: "000124", ENTREGA: "01/02/2026", NARRATIVA: "19 azul 08 amarelo 2026", ERP_EXTRA: "Outra" }),
  ], { columns: [...headers, "ERP_EXTRA"] }));
  const rows = result.records.map(validated);
  const matches = query => rows.filter(item => csv.portfolioSearchTerms(query).every(term => item.searchText.includes(term)));
  assert.deepEqual(csv.portfolioSearchTerms("19/08/2026 café"), ["19 08 2026", "cafe"]);
  assert.deepEqual(csv.portfolioSearchTerms("2026-08-19 café café"), ["2026 08 19", "cafe"]);
  assert.equal(matches("19/08/2026").length, 1, "Separate 19, 08 and 2026 elsewhere do not match a date expression");
  assert.equal(matches("2026-08-19").length, 1);
  assert.equal(matches("cafe palavraexclusiva").length, 1);
  assert.equal(matches("a100@").length, 2);
  assert.equal(matches("a100#").length, 0);
});

test("UTF-8 BOM and Windows-1252 accents, smart quotes and euro characters decode correctly", async () => {
  const value = "Edição “Café” — preço €";
  const text = source([row({ NARRATIVA: value })]);
  const utf8 = await csv.readPortfolioFile(new File(["\uFEFF" + text], "synthetic-utf8.csv"));
  assert.equal(utf8.encoding, "UTF-8");
  assert.equal(utf8.preview[0].description, value);
  const special = new Map([["€", 0x80], ["“", 0x93], ["”", 0x94], ["—", 0x97]]);
  const bytes = Uint8Array.from([...text].map(char => {
    if (special.has(char)) return special.get(char);
    assert.ok(char.codePointAt(0) <= 255, "Fixture character must have an explicit Windows-1252 encoding");
    return char.codePointAt(0);
  }));
  const cp1252 = await csv.readPortfolioFile(new File([bytes], "synthetic-cp1252.CSV"));
  assert.equal(cp1252.encoding, "Windows-1252");
  assert.equal(cp1252.preview[0].description, value);
  assert.equal(cp1252.fileHash, createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual(cp1252.totals, utf8.totals);
});

test("wrong file types, empty files and oversized files are rejected before reading", async () => {
  await assert.rejects(csv.readPortfolioFile(new File(["x"], "wrong.xlsx")), /CSV/);
  await assert.rejects(csv.readPortfolioFile(new File([], "empty.csv")), /50 MB/);
  await assert.rejects(csv.readPortfolioFile({ name: "large.csv", size: PORTFOLIO_LIMITS.fileBytes + 1, arrayBuffer() { throw new Error("must not read"); } }), /50 MB/);
});

test("more than 10,000 portfolio occurrences survive parsing and bounded ordered chunks", () => {
  const result = csv.parsePortfolioCsv(source(Array.from({ length: 10001 }, () => row())));
  assert.equal(result.errorCount, 0);
  assert.equal(result.records.length, 10001);
  assert.equal(result.totals.soldQuantity, 100010);
  const chunks = csv.createPortfolioChunks(result.records);
  assert.ok(chunks.every(chunk => chunk.length > 0 && chunk.length <= PORTFOLIO_LIMITS.chunkRows));
  assert.deepEqual(chunks.flat().map(record => record.sourceRow), result.records.map(record => record.sourceRow));
  assert.equal(chunks.at(-1).at(-1).sourceRow, 10002);
});

test("chunk byte limits count UTF-8 bytes and preserve the last partial chunk", () => {
  const values = { ...base, ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`EXTRA_${i}`, "ç".repeat(4000)])) };
  const records = Array.from({ length: 5 }, (_, i) => ({ sourceRow: i + 2, values }));
  const chunks = csv.createPortfolioChunks(records);
  assert.ok(chunks.length > 1);
  assert.deepEqual(chunks.flat(), records);
  assert.ok(chunks.every(chunk => Buffer.byteLength(JSON.stringify(chunk), "utf8") <= PORTFOLIO_LIMITS.chunkBytes));
});

const args = process.argv.slice(2), options = {};
for (let index = 0; index < args.length; index++) {
  const key = args[index];
  if (!["--file", "--audit"].includes(key) || !args[index + 1]) throw new Error("Usage: node scripts/test-portfolio-csv.mjs [--file report.csv] [--audit independent-audit.json]");
  options[key.slice(2)] = args[++index];
}
if (options.audit && !options.file) throw new Error("--audit requires --file");

if (options.file) {
  test("the supplied private CSV agrees across decoding, parsing, occurrences and independent audit", async () => {
    const bytes = fs.readFileSync(path.resolve(options.file));
    const actual = await csv.readPortfolioFile(new File([bytes], path.basename(options.file)));
    assert.equal(actual.errorCount, 0, "The real-file validation must have no blocking errors");
    const decoded = new TextDecoder(actual.encoding === "UTF-8" ? "utf-8" : "windows-1252", { fatal: true }).decode(bytes);
    const direct = csv.parsePortfolioCsv(decoded);
    assert.equal(actual.fileHash, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(actual.totalRows, actual.records.length);
    assert.deepEqual(actual.totals, direct.totals);
    assert.deepEqual(actual.scopes, direct.scopes);
    assert.deepEqual(actual.years, direct.years);
    assert.equal(new Set(actual.records.map(record => record.sourceRow)).size, actual.records.length);
    const chunks = csv.createPortfolioChunks(actual.records);
    assert.equal(chunks.reduce((sum, chunk) => sum + chunk.length, 0), actual.records.length);
    assert.ok(chunks.every(chunk => Buffer.byteLength(JSON.stringify(chunk), "utf8") <= PORTFOLIO_LIMITS.chunkBytes));
    if (options.audit) {
      const audit = JSON.parse(fs.readFileSync(path.resolve(options.audit), "utf8"));
      assert.equal(actual.fileHash, audit.sha256, "Audit must refer to the same source bytes");
      assert.equal(actual.totalRows, audit.raw_rows);
      assert.equal(actual.encoding, audit.encoding.toLowerCase() === "cp1252" ? "Windows-1252" : audit.encoding);
      assert.equal(actual.warningCount, 0);
      const rows = actual.records.map(validated);
      const quantityFields = { soldQuantity: "VENDIDO", invoicedQuantity: "FATURADO", balanceQuantity: "SALDO", canceledQuantity: "CANC", reservedQuantity: "RESERVADO" };
      const moneyFields = { soldValueCents: "VALOR_VENDIDO_CALCULADO", invoicedValueCents: "VALOR_FATURADO", balanceValueCents: "VALOR_SALDO", canceledValueCents: "VALOR_CANCELADO_CALCULADO" };
      const cents = value => {
        const [whole, fraction = ""] = value.split(".");
        assert.ok(!fraction.slice(2).replaceAll("0", ""));
        return Number(BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, "0")));
      };
      function compare(selected, expected, label) {
        assert.equal(selected.length, expected.rows, `${label}: record count`);
        for (const [field, oracle] of Object.entries(quantityFields)) assert.equal(selected.reduce((sum, item) => sum + item[field], 0), Number(expected[oracle]), `${label}: ${field}`);
        for (const [field, oracle] of Object.entries(moneyFields)) assert.equal(selected.reduce((sum, item) => sum + item[field], 0), cents(expected[oracle]), `${label}: ${field}`);
        assert.equal(new Set(selected.map(item => JSON.stringify([item.companyCode, item.orderCode]))).size, expected.orders, `${label}: orders`);
        assert.equal(new Set(selected.map(item => item.reference)).size, expected.references, `${label}: references`);
      }
      const scopes = {
        all: rows,
        "2026_all": rows.filter(item => item.deliveryYear === 2026),
        "2026_main": rows.filter(item => item.deliveryYear === 2026 && !item.isSaldos),
        "2026_saldos": rows.filter(item => item.deliveryYear === 2026 && item.isSaldos),
        "2027_all": rows.filter(item => item.deliveryYear === 2027),
      };
      for (const [scope, selected] of Object.entries(scopes)) compare(selected, audit.filters[scope], scope);
      for (const [scope, monthly] of Object.entries(audit.monthly)) {
        for (const [month, expected] of Object.entries(monthly)) compare(scopes[scope].filter(item => item.deliveryDate.slice(0, 7) === month), expected, `${scope}/${month}`);
      }
      assert.deepEqual(actual.years, Object.keys(audit.dates.ENTREGA.years).map(Number).sort());
      assert.equal(actual.records.length - new Set(actual.records.map(record => JSON.stringify(record.values))).size, audit.duplicates.exact_all_fields.extra_records);
      for (const expected of audit.filter_oracles?.search_oracles || []) {
        const terms = csv.portfolioSearchTerms(expected.query);
        const found = scopes["2026_main"].filter(item => terms.every(term => item.searchText.includes(term)));
        assert.equal(found.length, expected.rows, "Private search oracle record count");
        for (const [field, oracle] of Object.entries(quantityFields)) if (oracle in expected) assert.equal(found.reduce((sum, item) => sum + item[field], 0), Number(expected[oracle]), `Private search oracle ${field}`);
      }
    }
    console.log(`Private CSV verified: ${actual.totalRows} records, ${actual.headers.length} columns, ${actual.encoding}, ${chunks.length} bounded chunks.`);
  });
}

let failures = 0;
for (const { name, run } of tests) {
  try { await run(); console.log("PASS " + name); }
  catch (error) { failures++; console.error("FAIL " + name); console.error(error); }
}
console.log(`${tests.length - failures}/${tests.length} portfolio CSV checks passed.`);
if (failures) process.exitCode = 1;
