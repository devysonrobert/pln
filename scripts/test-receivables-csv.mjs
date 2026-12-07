import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { zipSync, strToU8 } from "fflate";

// Synthetic fixtures are committed. Real reports may be checked locally without copying private data:
// node scripts/test-receivables-csv.mjs --base /private/receivables.csv --selection /private/selection.xlsx
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function loadTs(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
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
const csv = loadTs("lib/receivables-csv.ts"), files = loadTs("lib/receivables-files.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const fixture = {
  CODIGO_EMPRESA: "04", NOME_EMPRESA: "Emissora QA Ltda", NOME_FANTASIA: "EMPRESA QA", CNPJ_CPF: "12.345.678/0001-01", NOME_CLIENTE: "Cliente QA Ltda",
  GRU_ECO: "50", GRU_ECONOMICO: "Grupo QA", REPRESENTANTE: "Representante QA", NOTAFISCAL: "001234", PEDIDOVENDA: "500", PEDIDOCLIENTE: "A-12",
  DATAEMBARQUE: "10/11/2026", DATABASEFATU: "10/11/2026", CODCANCELAMENTO: "0", DESCCODCANCELAMENTO: ".", DUPLICATA: "C1234-01", TIPOTITULO: "30 - NEGOCIACAO DE PEDIDO",
  PORTADOR: "000 - .", POSICAO: "00 - NAO DEFINIDO", DATAEMISSAO: "10/11/2026", DATAVENCTO: "05/12/2026", DATAPRORROGACAO: "07/12/2026",
  VALORDUPLICATA: "1.234,56", SALDODUPLICATA: "1.000,01", ATRASO: "-16",
};
const headers = Object.keys(fixture);
function cell(value) { const s = String(value ?? ""); return /[;"\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; }
function source(rows, columns = headers) { return columns.join(";") + "\r\n" + rows.map(row => columns.map(key => cell(row[key])).join(";")).join("\r\n") + "\r\n"; }
function row(changes = {}) { return { ...fixture, ...changes }; }
function parse(rows) { return csv.parseReceivablesCsv(source(rows)); }

test("exact monetary cents reject negative, malformed, ambiguous and overflow values", () => {
  for (const [value, expected] of [["0,29", 29], ["R$ 1.234,56", 123456], ["17.90", 1790], ["0", 0], ["90071992547409,91", Number.MAX_SAFE_INTEGER]]) assert.equal(csv.parseReceivableMoney(value), expected);
  for (const value of ["-1,00", "1.234", "12,345", "1,2,3", "90071992547409,92", "", "NaN"]) assert.throws(() => csv.parseReceivableMoney(value));
});
test("ERP title grain preserves C prefix, issuer identity, parcel and type", () => {
  const result = parse([row(), row({ DUPLICATA: "C1234-02" }), row({ CODIGO_EMPRESA: "12", NOME_FANTASIA: "OUTRA EMPRESA QA" }), row({ TIPOTITULO: "01 - BOLETO FATURAMENTO" })]);
  assert.equal(result.errorCount, 0); assert.equal(result.records.length, 4); assert.equal(result.uniqueNotes, 2); assert.equal(result.balanceCents, 400004);
  assert.equal(result.preview[0].duplicataKey, "C1234-01"); assert.equal(result.preview[0].note, "001234"); assert.equal(result.preview[0].noteKey, "1234");
  assert.equal(new Set(result.preview.map(item => item.titleKey)).size, 4);
});
test("financial duplicate keys block activation instead of doubling totals", () => {
  const result = parse([row(), row({ SALDODUPLICATA: "500,00" })]);
  assert.equal(result.errorCount, 1); assert.equal(result.duplicateRows, 1); assert.equal(result.balanceCents, 100001);
  assert.match(result.issues[0].message, /linha 2/);
});
test("missing economic groups use legal names and separate CNPJs", () => {
  const result = parse([row({ GRU_ECO: "0", GRU_ECONOMICO: "." }), row({ DUPLICATA: "C9999-01", NOTAFISCAL: "9999", CNPJ_CPF: "98.765.432/0001-99", NOME_CLIENTE: "Outro Cliente QA Ltda", GRU_ECO: "0", GRU_ECONOMICO: "" })]);
  assert.equal(result.errorCount, 0); assert.equal(result.preview[0].economicGroup, "Cliente QA Ltda"); assert.equal(result.preview[1].economicGroup, "Outro Cliente QA Ltda");
  assert.notEqual(result.preview[0].economicGroupKey, result.preview[1].economicGroupKey); assert.ok(result.preview.every(item => item.groupIsClient));
  const absentDocuments = parse([row({ GRU_ECONOMICO: ".", CNPJ_CPF: "0" }), row({ DUPLICATA: "C9998-01", NOTAFISCAL: "9998", GRU_ECONOMICO: "", CNPJ_CPF: "00000000000000", NOME_CLIENTE: "Cliente distinto QA Ltda" })]);
  assert.notEqual(absentDocuments.preview[0].economicGroupKey, absentDocuments.preview[1].economicGroupKey, "Placeholder zero documents must not merge unrelated legal names");
});
test("extension determines date when valid, otherwise original due date remains with warning", () => {
  const good = parse([row()]); assert.equal(good.preview[0].dueOn, "2026-12-05"); assert.equal(good.preview[0].effectiveDueOn, "2026-12-07");
  const invalid = parse([row({ DATAPRORROGACAO: "31/02/2026" })]); assert.equal(invalid.errorCount, 0); assert.equal(invalid.warningCount, 1); assert.equal(invalid.preview[0].effectiveDueOn, "2026-12-05");
  assert.equal(parse([row({ DATAVENCTO: "31/02/2026" })]).errorCount, 1);
});
test("weekends, closed and canceled balances stay explicit and are not reclassified as FIDC", () => {
  const result = parse([row({ DATAPRORROGACAO: "", CODCANCELAMENTO: "4", DESCCODCANCELAMENTO: "Cancelado" }), row({ DUPLICATA: "C1234-02", SALDODUPLICATA: "0", DATAPRORROGACAO: "" })]);
  assert.equal(result.errorCount, 0); assert.equal(result.preview[0].effectiveDueOn, "2026-12-05"); assert.equal(result.preview[0].canceled, true); assert.equal(result.preview[1].balanceCents, 0);
});
test("CSV trims monetary headers and excludes blank/label/currency footer rows", () => {
  const base = source([row()]).replace("VALORDUPLICATA;SALDODUPLICATA", " VALORDUPLICATA ; SALDODUPLICATA ");
  const footerValues = headers.map(header => header === "VALORDUPLICATA" ? "R$ 1.234,56" : "").join(";");
  const result = csv.parseReceivablesCsv(base + headers.map(() => "").join(";") + "\r\nTOTAL:" + ";".repeat(headers.length - 1) + "\r\n" + footerValues + "\r\n");
  assert.equal(result.errorCount, 0); assert.equal(result.totalRows, 1); assert.equal(result.skippedRows, 3); assert.equal(result.originalCents, 123456); assert.equal(result.balanceCents, 100001);
});
test("quoted CSV fields keep embedded separators, quotes and newlines", () => {
  const result = parse([row({ NOME_CLIENTE: 'Cliente; "QA"\nLtda' })]); assert.equal(result.errorCount, 0); assert.equal(result.preview[0].clientName, 'Cliente; "QA"\nLtda');
});
test("selection duplicates coalesce by company/note/optional parcel without merging issuers", () => {
  const values = [{ NOME_FANTASIA: "Empresa QA", NOTAFISCAL: "001234", DUPLICATA: "" }, { NOME_FANTASIA: "EMPRESA QA", NOTAFISCAL: "1234", DUPLICATA: "" }, { NOME_FANTASIA: "Empresa QA", NOTAFISCAL: "1234", DUPLICATA: "C1234-02" }, { NOME_FANTASIA: "Outra empresa QA", NOTAFISCAL: "1234", DUPLICATA: "" }];
  const result = csv.parseReceivablesCsv(source(values, ["NOME_FANTASIA", "NOTAFISCAL", "DUPLICATA"]), "selection");
  assert.equal(result.errorCount, 0); assert.equal(result.totalRows, 4); assert.equal(result.records.length, 4); assert.equal(result.duplicateRows, 1); assert.equal(result.uniqueNotes, 2);
  assert.deepEqual(result.selectionCompanies, [
    { inputAlias: "Empresa QA", aliasKey: "empresa qa", rowCount: 3 },
    { inputAlias: "Outra empresa QA", aliasKey: "outra empresa qa", rowCount: 1 },
  ]);
});
test("selection company inventory normalizes aliases, preserves input labels and counts all rows in the worker", async () => {
  const bytes = new TextEncoder().encode("NOME_FANTASIA;NOTAFISCAL\r\nMarca Ágil;100\r\n MARCA-AGIL ;101\r\nMarca Ágil;100\r\nOutra;100\r\n");
  const selected = await files.parseReceivablesBuffer(bytes.buffer, "selecao.csv", "selection");
  assert.deepEqual(selected.selectionCompanies, [
    { inputAlias: "Marca Ágil", aliasKey: "marca agil", rowCount: 3 },
    { inputAlias: "Outra", aliasKey: "outra", rowCount: 1 },
  ]);
  assert.equal(selected.selectionCompanies.reduce((total, item) => total + item.rowCount, 0), selected.records.length);
  assert.equal(parse([row()]).selectionCompanies, undefined, "source-base parsing does not publish a selection inventory");
});
test("chunk bounds preserve every source row in original order", () => {
  const records = Array.from({ length: 1001 }, (_, i) => ({ sourceRow: i + 2, values: row({ DUPLICATA: `QA-${i}` }) }));
  const chunks = csv.createReceivablesChunks(records); assert.equal(chunks.length, 5); assert.equal(chunks.flat().length, 1001);
  assert.deepEqual(chunks.flat().map(row => row.sourceRow), records.map(row => row.sourceRow));
});
test("worker parsing returns upload boundaries for both the full base and the independent selection", async () => {
  const bytes = new TextEncoder().encode(source(Array.from({ length: 501 }, (_, i) => row({ DUPLICATA: `QA-${i}` }))));
  const parsed = await files.parseReceivablesBuffer(bytes.buffer, "base.csv", "base");
  assert.equal(parsed.errorCount, 0); assert.deepEqual(parsed.chunkSizes, [250, 250, 1]);
  assert.equal(parsed.chunkSizes.reduce((sum, size) => sum + size, 0), parsed.records.length);
  const selectionBytes = new TextEncoder().encode("NOME_FANTASIA;NOTAFISCAL\r\nEmpresa QA;1234\r\nEmpresa QA;1235\r\n");
  const selected = await files.parseReceivablesBuffer(selectionBytes.buffer, "selecao.csv", "selection");
  assert.equal(selected.errorCount, 0); assert.deepEqual(selected.chunkSizes, [2]);
});

function xlsx(sheet, shared = "") {
  const entries = {
    "xl/workbook.xml": '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Seleção QA" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    ...(shared ? { "xl/sharedStrings.xml": `<sst>${shared}</sst>` } : {}),
  };
  return zipSync(Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, strToU8(value)])));
}
const inline = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const header = `<row r="1">${inline("A1", "NOME_FANTASIA")}${inline("B1", "NOTAFISCAL")}${inline("C1", "DUPLICATA")}</row>`;
test("XLSX supports inline/shared text, numeric invoice and omitted optional trailing cell", () => {
  const sheet = header + '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2"><v>1234</v></c></row>' + `<row r="3">${inline("A3", "Empresa &amp; QA")}${inline("B3", "1234")}${inline("C3", "C1234-02")}</row>`;
  const result = files.parseReceivablesXlsx(xlsx(sheet, "<si><t>Empresa &amp; QA</t></si>"));
  assert.equal(result.errorCount, 0); assert.equal(result.records.length, 2); assert.equal(result.preview[0].companyAlias, "Empresa & QA"); assert.equal(result.preview[0].duplicata, ""); assert.equal(result.preview[1].duplicata, "C1234-02");
});
test("XLSX rejects formulas and bad shared-string references instead of using stale cached values", () => {
  assert.throws(() => files.parseReceivablesXlsx(xlsx(header + `<row r="2">${inline("A2", "EMPRESA QA")}<c r="B2"><f>1+1</f><v>2</v></c></row>`)), /fórmula/);
  assert.throws(() => files.parseReceivablesXlsx(xlsx(header + '<row r="2"><c r="A2" t="s"><v>999</v></c><c r="B2"><v>1</v></c></row>', '<si><t>QA</t></si>')), /referência de texto inválida/);
});
test("XLSX numeric scientific notation is expanded without rounding identifier text", () => {
  const parsed = files.parseReceivablesXlsx(xlsx(header + `<row r="2">${inline("A2", "EMPRESA QA")}<c r="B2"><v>1.234E+4</v></c></row>`));
  assert.equal(parsed.preview[0].noteKey, "12340");
});

let countPassed = 0;
for (const { name, run } of tests) { await run(); countPassed++; process.stdout.write(`PASS ${name}\n`); }
const flag = name => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : null; };
const basePath = flag("--base"), selectionPath = flag("--selection");
if (basePath) {
  const buffer = fs.readFileSync(basePath); const parsed = await files.parseReceivablesBuffer(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), path.basename(basePath), "base");
  assert.equal(parsed.errorCount, 0); assert.equal(parsed.totalRows, 2208); assert.equal(parsed.records.length, 2208); assert.equal(parsed.uniqueNotes, 896); assert.equal(parsed.skippedRows, 3); assert.equal(parsed.balanceCents, 886174137); assert.equal(parsed.originalCents, 886174137);
  const titles = parsed.records.map(csv.validateReceivableSourceRecord), fallback = titles.filter(item => item.groupIsClient);
  assert.equal(fallback.length, 8); assert.equal(new Set(fallback.map(item => item.economicGroupKey)).size, 4); assert.equal(fallback.reduce((sum, item) => sum + item.balanceCents, 0), 4886300);
  process.stdout.write(`PASS private base: ${parsed.records.length} titles, ${parsed.uniqueNotes} notes, exact cents ${parsed.balanceCents}, ${new Set(fallback.map(item => item.economicGroupKey)).size} legal-name groups\n`);
}
if (selectionPath) {
  const buffer = fs.readFileSync(selectionPath); const parsed = await files.parseReceivablesBuffer(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), path.basename(selectionPath), "selection");
  assert.equal(parsed.errorCount, 0); assert.equal(parsed.records.length, 2208); assert.equal(parsed.uniqueNotes, 896); assert.equal(parsed.duplicateRows, 1312);
  process.stdout.write(`PASS private selection: ${parsed.totalRows} rows, ${parsed.uniqueNotes} unique notes, ${parsed.duplicateRows} duplicate rows\n`);
}
process.stdout.write(`Receivables parser checks passed: ${countPassed} synthetic tests.\n`);
