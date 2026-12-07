import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const require = name => name.startsWith(".") ? load(path.resolve(path.dirname(filename), name) + ".ts") : nativeRequire(name);
  new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const { createReceivablesWorkbook, createReceivablesPdf, validateReceivablesReport } = load("lib/receivables-export-document.ts");
const { collectReceivablesReport } = load("lib/receivables-export.ts");
const snapshot = (kind, id) => ({ kind, id, fileName: `${kind}-teste.csv`, asOfDate: "2026-11-19", status: "complete" });
const context = { base: snapshot("base", "base-1"), selection: snapshot("selection", "selection-1"), baseId: "base-1", selectionId: "selection-1", revision: 2, today: "2026-11-19" };
const titles = Array.from({ length: 57 }, (_, index) => ({
  sourceRow: index + 2, titleKey: `4|C${1000 + index}-01|30`, companyCode: "4", companyName: "Empresa teste Ltda.", companyAlias: "PLN teste", companyAliasKey: "pln teste", note: index === 0 ? "000001" : String(index + 1), noteKey: String(index + 1), duplicata: `C${1000 + index}-01`, duplicataKey: `C${1000 + index}-01`, titleType: "30 - NEGOCIACAO DE PEDIDO", titleTypeKey: "30", clientDocument: "00000000000001", clientName: index === 0 ? "=SUM(A1:A2)" : "Cliente de validação e distribuição de vestuário Ltda.", economicGroupCode: "0", economicGroup: "Cliente de validação", economicGroupKey: `client:${index}`, groupIsClient: true, representative: "Representante teste", order: "1000", customerOrder: "A&B <teste>", carrier: "000 - .", position: "00 - NAO DEFINIDO", issuedOn: "2026-11-01", dueOn: "2026-12-05", extendedDueOn: "", effectiveDueOn: "2026-12-05", originalCents: 12345 + index, balanceCents: 123 + index, cancellationCode: "0", cancellationReason: "", canceled: false, searchText: "", selected: true, status: "future",
}));
const total = titles.reduce((sum, title) => sum + title.balanceCents, 0);
const report = { view: "titles", monthLabel: "Dezembro de 2026", context, filters: { month: "2026-12", scope: "selected" }, filterLabels: ["Empresa: PLN teste", "Grupo: Cliente de validação"], titles, totalCents: total, titleCount: titles.length };
const original = JSON.stringify(report);
const bytes = await createReceivablesWorkbook(report);
assert.equal(JSON.stringify(report), original, "Exports cannot alter the selection or source dataset");
const workbook = unzipSync(bytes), worksheet = strFromU8(workbook["xl/worksheets/sheet2.xml"]);
assert.ok(worksheet.includes('<c r="C6" s="0" t="inlineStr"><is><t xml:space="preserve">000001</t>'), "Note number with leading zeros must remain a string");
assert.ok(worksheet.includes("=SUM(A1:A2)"));
assert.ok(!worksheet.includes("<f>"), "Imported text must never become an Excel formula");
assert.ok(worksheet.includes('<c r="O6" s="2"><v>1.23</v></c>'), "Integer cents must export to exact decimal currency");
assert.ok(worksheet.includes("A&amp;B &lt;teste&gt;"));
assert.ok(worksheet.includes('<pane ySplit="5"'), "Headers stay visible when scrolling");
assert.equal((worksheet.match(/<row /g) || []).length, 62, "All filtered titles, not only the current page, must be present");
const assets = { regular: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-Regular.ttf"))), bold: new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-SemiBold.ttf"))) };
const pdf = await createReceivablesPdf(report, assets), document = await PDFDocument.load(pdf);
assert.ok(document.getPageCount() > 2, "Long descriptions paginate without losing data");
assert.equal(document.getPages()[0].getWidth(), 841.89);
assert.throws(() => validateReceivablesReport({ ...report, totalCents: total + 1 }), /concilia/);
assert.throws(() => validateReceivablesReport({ ...report, titles: [titles[0], titles[0]], titleCount: 2, totalCents: 246 }), /repetiu/);
const cancel = new AbortController(); cancel.abort();
await assert.rejects(createReceivablesWorkbook(report, { signal: cancel.signal }));

const matrix = { month: "2026-12", weeks: [{ key: "2026-12-01", label: "01–06", from: "2026-12-01", to: "2026-12-06" }, { key: "2026-12-07", label: "07–13", from: "2026-12-07", to: "2026-12-13" }, { key: "2026-12-14", label: "14–20", from: "2026-12-14", to: "2026-12-20" }, { key: "2026-12-21", label: "21–27", from: "2026-12-21", to: "2026-12-27" }, { key: "2026-12-28", label: "28–31", from: "2026-12-28", to: "2026-12-31" }], rows: Array.from({ length: 22 }, (_, i) => ({ groupKey: String(i), group: `Grupo de validação ${i + 1}`, isClient: i % 2 === 0, weeks: [10000 + i, 20000 + i, 30000 + i, 0, 0], totalCents: 60000 + i * 3, titleCount: 3 })), totals: [], totalCents: 0, groupCount: 22, titleCount: 66, page: 1, pageSize: 50 };
matrix.totals = matrix.weeks.map((_, i) => matrix.rows.reduce((sum, row) => sum + row.weeks[i], 0)); matrix.totalCents = matrix.totals.reduce((a, b) => a + b, 0);
const matrixReport = { ...report, view: "matrix", titles: undefined, matrix, totalCents: matrix.totalCents, titleCount: matrix.titleCount };
const matrixPdf = await createReceivablesPdf(matrixReport, assets), matrixXlsx = await createReceivablesWorkbook(matrixReport);
assert.ok((await PDFDocument.load(matrixPdf)).getPageCount() >= 2);

const oldFetch = globalThis.fetch; let requests = [];
try {
  globalThis.fetch = async url => {
    const p = new URL(String(url), "https://example.test").searchParams; requests.push(p);
    assert.equal(p.get("baseId"), "base-1"); assert.equal(p.get("selectionId"), "selection-1"); assert.equal(p.get("asOfDate"), "2026-11-19");
    const page = Number(p.get("page"));
    return Response.json({ rows: titles.slice((page - 1) * 20, page * 20), total: titles.length, balanceCents: total, originalCents: 0, page, pageSize: 20 });
  };
  const collected = await collectReceivablesReport({ view: "titles", format: "xlsx", context, filters: { month: "2026-12" }, monthLabel: "Dezembro de 2026" }, new AbortController().signal);
  assert.equal(collected.titles.length, 57); assert.equal(requests.length, 3);
  requests = [];
  globalThis.fetch = async url => {
    const p = new URL(String(url), "https://example.test").searchParams;
    assert.equal(p.get("selectionId"), "none", "An empty selection must stay pinned even if a new list is activated");
    return Response.json({ rows: [], total: 0, balanceCents: 0, originalCents: 0, page: 1, pageSize: 500 });
  };
  await collectReceivablesReport({ view: "titles", format: "xlsx", context: { ...context, selection: null, selectionId: null }, filters: {}, monthLabel: "Todos" }, new AbortController().signal);
} finally { globalThis.fetch = oldFetch; }
const output = path.join(root, "outputs/receivables-qa"); fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, "receivables-titles.pdf"), pdf); fs.writeFileSync(path.join(output, "receivables-titles.xlsx"), bytes);
fs.writeFileSync(path.join(output, "receivables-matrix.pdf"), matrixPdf); fs.writeFileSync(path.join(output, "receivables-matrix.xlsx"), matrixXlsx);
console.log(JSON.stringify({ passed: true, titleCount: titles.length, titlePages: document.getPageCount(), matrixGroups: matrix.groupCount, files: output }));
