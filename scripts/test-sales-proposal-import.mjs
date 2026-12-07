import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { zipSync, unzipSync, strToU8 } from "fflate";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url), modules = new Map();
function loadTs(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const testModule = { exports: {} }; modules.set(filename, testModule);
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = specifier => {
    if (specifier.endsWith("sales-proposal-reader.worker?worker")) return function ProposalParserWorker() { return new globalThis.Worker(); };
    if (!specifier.startsWith(".")) return nativeRequire(specifier);
    return loadTs(path.resolve(path.dirname(filename), specifier + ".ts"));
  };
  new vm.Script(`(function(require,module,exports){\n${compiled}\n})`, { filename }).runInThisContext()(localRequire, testModule, testModule.exports);
  return testModule.exports;
}
const parser = loadTs("lib/sales-proposal-import.ts");
const reader = loadTs("lib/sales-proposal-reader-client.ts");
const tests = [], test = (name, run) => tests.push({ name, run });
const header = "Cliente;Título da proposta;Referência;Cor;Quantidade;Preço unitário;Observação";
const minimalHeader = "Referência;Quantidade;Preço unitário";
const product = (reference = "0042", colors = "Preto;Branco;Azul-Marinho") => ({ id: reference, reference, colors, name: "Camisa", category: "", fabric: "", sizes: "", collection: "", notes: "", createdAt: "", updatedAt: "", photoCount: 0, coverUrl: null });
const validate = row => parser.validateProposalRow(row, product(row.reference));
const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const textBuffer = value => buffer(new TextEncoder().encode(value));
const xml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const column = index => index < 26 ? String.fromCharCode(65 + index) : `${column(Math.floor(index / 26) - 1)}${column(index % 26)}`;
function workbook(sheets, options = {}) {
  const files = {
    "xl/workbook.xml": strToU8(`<workbook><sheets>${sheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships>${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}</Relationships>`),
  };
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex++) {
    const sheet = sheets[sheetIndex];
    const rows = sheet.rows.map((values, rowIndex) => `<row r="${rowIndex + 1}">${values.map((value, index) => {
      if (value === null || value === undefined) return "";
      const address = `${column(index)}${rowIndex + 1}`;
      if (typeof value === "object") {
        const formula = value.formula === undefined ? "" : `<f>${xml(value.formula)}</f>`;
        return `<c r="${address}" t="${value.type ?? "n"}">${formula}<v>${xml(value.raw ?? "")}</v></c>`;
      }
      return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join("")}</row>`).join("");
    files[`xl/worksheets/sheet${sheetIndex + 1}.xml`] = strToU8(sheet.xml ?? `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  }
  if (options.shared) files["xl/sharedStrings.xml"] = strToU8(`<sst>${options.shared.map(text => `<si><t>${xml(text)}</t></si>`).join("")}</sst>`);
  Object.assign(files, options.files);
  return buffer(zipSync(files));
}
const xlsx = (rows, options = {}) => workbook([{ name: "Proposta", rows }], options);
const xlsxHeaders = header.split(";");
function zipOffsets(bytes, name) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22;
  let offset = view.getUint32(end + 16, true);
  for (let index = 0; index < view.getUint16(end + 10, true); index++) {
    const length = view.getUint16(offset + 28, true), found = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + length));
    if (found === name) return { central: offset, local: view.getUint32(offset + 42, true), view };
    offset += 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  throw new Error(`Missing fixture entry ${name}`);
}

test("template is BOM UTF-8 and a valid empty proposal template", () => {
  const template = parser.proposalCsvTemplate();
  assert.equal(template, `\uFEFF${header}\r\n`);
  const parsed = parser.parseProposalCsv(template);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.rows.length, 0);
  assert.deepEqual(parsed.metadata, { customerName: "", title: "" });
});
test("CSV preserves leading zeros, suffixes, quoted separators, quotes and physical source lines", () => {
  const parsed = parser.parseProposalCsv(`\uFEFF\n${header}\r\nLoja A;Inverno;0042;Preto;1.200;1.234,56;"  Olá; comprador\r\nDiz ""sim""  "\r\n;;b1018@;Branco;2;10.50;\r\n;;B4006#;Preto;1;10.500;`);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].sourceRow, 3); assert.equal(parsed.rows[1].sourceRow, 5);
  assert.equal(parsed.rows[0].reference, "0042"); assert.equal(parsed.rows[1].reference, "B1018@"); assert.equal(parsed.rows[2].reference, "B4006#");
  assert.equal(parsed.rows[0].notes, '  Olá; comprador\nDiz "sim"  ');
  assert.deepEqual(validate(parsed.rows[0]), { errors: [], warnings: [], quantity: 1200, unitPriceCents: 123456 });
  assert.equal(validate(parsed.rows[1]).unitPriceCents, 1050);
  assert.equal(validate(parsed.rows[2]).unitPriceCents, 1050000);
});
test("comma/tab CSV and accented, underscored, reordered aliases work", () => {
  for (const delimiter of [",", "\t"]) {
    const parsed = parser.parseProposalCsv(["preco_unitario", "Ref.", "Qtd", "Obs", "Cor"].join(delimiter) + "\n" + ['"R$ 35,90"', "0042", "12", "Ação", "Preto"].join(delimiter));
    assert.deepEqual(parsed.errors, []); assert.equal(parsed.rows[0].reference, "0042");
    assert.equal(validate(parsed.rows[0]).unitPriceCents, 3590); assert.equal(parsed.rows[0].notes, "Ação");
  }
});
test("metadata accepts blank repeats and equivalent case/spacing, rejects mixed clients/titles", () => {
  const parsed = parser.parseProposalCsv(`${header}\n Loja  A ; Inverno 2027 ;0042;Preto;2;15;\nloja a;inverno 2027;0042;Branco;1;20;\n;;0042;Preto;1;10;`);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.metadata.customerName, "Loja  A"); assert.equal(parsed.metadata.title, "Inverno 2027");
  const mixed = parser.parseProposalCsv(`${header}\nLoja A;Verão;0042;;;;\nLoja B;Inverno;0042;;;;`);
  assert.equal(mixed.errors.filter(error => error.includes("difere")).length, 2);
  assert.match(parser.parseProposalCsv(`${header}\n${"a".repeat(201)};;0042;;;;`).errors.join(" "), /200/);
});
test("blank values remain null and unknown/empty colors are warnings, while explicit free price remains zero", () => {
  const rows = parser.parseProposalCsv(`${minimalHeader}\n0042;;\n0042;2;0`).rows;
  const blank = validate(rows[0]);
  assert.equal(blank.quantity, null); assert.equal(blank.unitPriceCents, null); assert.equal(blank.warnings.length, 3); assert.deepEqual(blank.errors, []);
  assert.equal(validate(rows[1]).unitPriceCents, 0);
  const unknown = validate({ ...rows[1], color: "Verde" });
  assert.deepEqual(unknown.errors, []); assert.match(unknown.warnings.join(" "), /não confirmada/);
});
test("invalid values are recalculated after editing and structural errors remain explicit", () => {
  const row = parser.parseProposalCsv(`${minimalHeader}\n0042;-2;-30`).rows[0];
  assert.deepEqual(row.errors, []); assert.equal(validate(row).errors.length, 2);
  assert.deepEqual(validate({ ...row, quantityText: "2", unitPriceText: "30" }).errors, []);
  for (const value of ["0", "-1", "1,5", "1e3", "Infinity", "9007199254740992"]) assert.ok(validate({ ...row, quantityText: value }).errors.length > 0, value);
  for (const value of ["-1", "1,234", "1.234,567", "abc", "1e3"]) assert.ok(validate({ ...row, quantityText: "1", unitPriceText: value }).errors.length > 0, value);
  assert.ok(parser.validateProposalRow({ ...row, quantityText: "1", unitPriceText: "10" }).errors.some(error => error.includes("não encontrada")));
  for (const text of ['0042;1;"30', '0042;1;"30"x', "0042;1;30;extra"]) assert.ok(parser.parseProposalCsv(`${minimalHeader}\n${text}`).rows[0].errors.length > 0);
});
test("required and repeated headers block; optional unknown columns warn without prototype-key collisions", () => {
  assert.match(parser.parseProposalCsv("Referência;Cor\n0042;Preto").errors.join(" "), /Quantidade.*Preço unitário/);
  assert.match(parser.parseProposalCsv("Referência;Ref;Quantidade;Preço unitário\n0042;0042;1;10").errors.join(" "), /mais de uma vez/);
  const parsed = parser.parseProposalCsv(`${minimalHeader};constructor;Extra\n0042;1;10;x;y`);
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.warnings.length, 1); assert.match(parsed.warnings[0], /constructor, Extra/);
});
test("10,000 rows are fully read; excess rows/columns/cell text are rejected without truncation", () => {
  const rows = Array.from({ length: 10_000 }, (_, index) => `A${index};1;10`).join("\n");
  const start = performance.now(), parsed = parser.parseProposalCsv(`${minimalHeader}\n${rows}`);
  assert.equal(parsed.rows.length, 10_000); assert.equal(parsed.rows.at(-1).reference, "A9999");
  console.log(`  10,000 CSV rows: ${(performance.now() - start).toFixed(1)} ms`);
  assert.throws(() => parser.parseProposalCsv(`${minimalHeader}\n${rows}\nEXTRA;1;10`), /10\.000.*sem truncar/);
  assert.throws(() => parser.parseProposalCsv(`${minimalHeader}\n${Array(65).fill("1").join(";")}`), /64 colunas/);
  assert.throws(() => parser.parseProposalCsv(`${minimalHeader};${Array(62).fill("Extra").join(";")}\n0042;1;10`), /64 colunas/);
  const wideHeader = `${minimalHeader};${Array(20).fill("Extra".repeat(50)).join(";")}`;
  assert.deepEqual(parser.parseProposalCsv(`${wideHeader}\n0042;1;10`).errors, []);
  assert.throws(() => parser.parseProposalCsv(`${minimalHeader};Observação\n0042;1;10;${"x".repeat(4001)}`), /4\.000/);
});
test("buffer validates size/type, preserves UTF-8 and warns for Windows-1252", async () => {
  const utf = await parser.parseProposalBuffer(textBuffer(`${header}\nJoão;Coleção;0042;Preto;1;10;Ação`), "ação.CSV");
  assert.deepEqual(utf.warnings, []); assert.equal(utf.metadata.customerName, "João"); assert.equal(utf.format, "CSV");
  const legacyText = `${minimalHeader}\n0042;1;10`, legacy = Uint8Array.from([...legacyText].map(char => char.charCodeAt(0)));
  const decoded = await parser.parseProposalBuffer(buffer(legacy), "legado.csv");
  assert.match(decoded.warnings.join(" "), /Windows-1252/); assert.deepEqual(decoded.errors, []);
  await assert.rejects(parser.parseProposalBuffer(new ArrayBuffer(0), "vazio.csv"), /vazio/);
  await assert.rejects(parser.parseProposalBuffer(new ArrayBuffer(5 * 1024 * 1024 + 1), "grande.csv"), /5 MiB/);
  await assert.rejects(parser.parseProposalBuffer(textBuffer("a"), "errado.xls"), /CSV ou XLSX/);
  await assert.rejects(parser.parseProposalBuffer(textBuffer("PKinvalid"), "falso.xlsx"), /XLSX válida/);
});
test("XLSX numeric decimals/exponents are exact and never treated as grouping; text identifiers survive", async () => {
  const parsed = await parser.parseProposalBuffer(xlsx([xlsxHeaders,
    ["Loja", "Pedido", "0042", "Preto", { raw: "1.20e3" }, { raw: "10.500" }, "Ação"],
    ["", "", "B1018@", "Branco", { raw: "1.000" }, { raw: "1.05E+1" }, ""],
    ["", "", "B4006#", "Preto", { raw: "1.001" }, { raw: "0" }, ""],
    ["", "", "0042", "Preto", { raw: "1" }, { raw: "1e-3" }, ""],
  ]), "itens.xlsx");
  assert.deepEqual(parsed.errors, []); assert.equal(parsed.sheetName, "Proposta"); assert.equal(parsed.format, "XLSX");
  assert.equal(parsed.rows[0].reference, "0042"); assert.equal(parsed.rows[1].reference, "B1018@"); assert.equal(parsed.rows[2].reference, "B4006#");
  assert.equal(validate(parsed.rows[0]).unitPriceCents, 1050); assert.equal(validate(parsed.rows[0]).quantity, 1200);
  assert.equal(validate(parsed.rows[1]).quantity, 1); assert.equal(validate(parsed.rows[1]).unitPriceCents, 1050);
  assert.equal(validate(parsed.rows[2]).quantity, null); assert.ok(validate(parsed.rows[2]).errors.length > 0);
  assert.equal(validate(parsed.rows[3]).unitPriceCents, null); assert.ok(validate(parsed.rows[3]).errors.length > 0);
});
test("XLSX shared strings, numeric references and sparse cells retain meaning", async () => {
  const shared = ["0042", "Preto", "Nota & detalhe"];
  const parsed = await parser.parseProposalBuffer(xlsx([xlsxHeaders,
    ["", "", { type: "s", raw: "0" }, { type: "s", raw: "1" }, { raw: "1" }, null, { type: "s", raw: "2" }],
    ["", "", { raw: "123e1" }, "Preto", { raw: "2" }, { raw: "0" }],
  ], { shared }), "shared.xlsx");
  assert.equal(parsed.rows[0].reference, "0042"); assert.equal(parsed.rows[0].notes, "Nota & detalhe"); assert.equal(validate(parsed.rows[0]).unitPriceCents, null);
  assert.equal(parsed.rows[1].reference, "1230"); assert.match(parsed.warnings.join(" "), /referências armazenadas como número/);
});
test("XLSX formulas and Excel errors are rejected instead of trusting cached results", async () => {
  for (const cell of [{ formula: "1+2", raw: "3" }, { formula: "", raw: "35" }, { type: "e", raw: "#VALUE!" }]) {
    await assert.rejects(parser.parseProposalBuffer(xlsx([xlsxHeaders, ["", "", "0042", "Preto", "1", cell]]), "formulas.xlsx"), /F2.*(?:fórmula.*valores|erro do Excel)/);
  }
});
test("multiple nonempty sheets are explicit errors; only instructions/empty sheets may be skipped", async () => {
  const rows = [xlsxHeaders, ["", "", "0042", "Preto", "1", "10"]];
  const parsed = await parser.parseProposalBuffer(workbook([{ name: "Como preencher", rows: [["Leia aqui"]] }, { name: "Vazia", rows: [] }, { name: "Proposta", rows }, { name: "Instruções", rows: [["Texto livre"]] }]), "modelo.xlsx");
  assert.equal(parsed.sheetName, "Proposta"); assert.equal(parsed.rows.length, 1);
  await assert.rejects(parser.parseProposalBuffer(workbook([{ name: "Proposta", rows }, { name: "Outra proposta", rows }]), "duas.xlsx"), /mais de uma aba/);
  await assert.rejects(parser.parseProposalBuffer(workbook([{ name: "Proposta", rows }, { name: "Capa", rows: [["Texto não reconhecido"]] }]), "capa.xlsx"), /mais de uma aba/);
});
test("XLSX XML bounds, column bounds, malformed shared indices and row limits fail clearly", async () => {
  await assert.rejects(parser.parseProposalBuffer(xlsx([xlsxHeaders, Array(65).fill("x")]), "wide.xlsx"), /64 colunas/);
  await assert.rejects(parser.parseProposalBuffer(xlsx([xlsxHeaders, ["", "", { type: "s", raw: "99" }]], { shared: ["0042"] }), "badstring.xlsx"), /referência de texto inválida/);
  const overRows = [xlsxHeaders, ...Array.from({ length: 10_001 }, () => ["", "", "0042", "Preto", "1", "10"])];
  await assert.rejects(parser.parseProposalBuffer(xlsx(overRows), "many.xlsx"), /10\.000.*sem truncar/);
  await assert.rejects(parser.parseProposalBuffer(xlsx([xlsxHeaders], { files: { "xl/worksheets/oversized.xml": new Uint8Array(32 * 1024 * 1024 + 1) } }), "compressed.xlsx"), /descompactada.*grande/);
});
test("truncated or malformed XML cannot silently discard the last item or workbook sheet", async () => {
  const valid = new Uint8Array(xlsx([xlsxHeaders, ["", "", "A1018", "Preto", "2", "10"], ["", "", "A1036", "Branco", "3", "20"]]));
  const sourceFiles = unzipSync(valid), sheetPath = "xl/worksheets/sheet1.xml", source = new TextDecoder().decode(sourceFiles[sheetPath]);
  const lastRow = source.indexOf('<row r="3">');
  for (const malformed of [source.slice(0, lastRow + 75), source.replace('</row></sheetData>', '</sheetData>'), source.replace('r="C3"', 'r="C3" r="C3"'), source.replace("</worksheet>", ""), source.replace("A1036", "A1036 &unknown;")]) {
    const files = { ...sourceFiles, [sheetPath]: strToU8(malformed) };
    await assert.rejects(parser.parseProposalBuffer(buffer(zipSync(files)), "truncated.xlsx"), /XML.*incompleto ou malformado/);
  }
  const files = { ...sourceFiles, "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Proposta" r:id="rId1"/>') };
  await assert.rejects(parser.parseProposalBuffer(buffer(zipSync(files)), "workbook-truncated.xlsx"), /XML.*incompleto ou malformado/);
});
test("ZIP size discrepancies and forged matching sizes/CRC fail instead of returning an XML prefix", async () => {
  const source = new Uint8Array(xlsx([xlsxHeaders, ["", "", "A1018", "Preto", "2", "10"], ["", "", "A1036", "Branco", "3", "20"]]));
  for (const mode of ["central-size", "both-sizes", "oversized-both", "both-crc"]) {
    const bytes = source.slice(), { central, local, view } = zipOffsets(bytes, "xl/worksheets/sheet1.xml");
    if (mode === "both-crc") {
      const wrong = (view.getUint32(central + 16, true) + 1) >>> 0;
      view.setUint32(central + 16, wrong, true); view.setUint32(local + 14, wrong, true);
    } else {
      const alteredSize = view.getUint32(central + 24, true) + (mode === "oversized-both" ? 10 : -120);
      view.setUint32(central + 24, alteredSize, true);
      if (mode !== "central-size") view.setUint32(local + 22, alteredSize, true);
    }
    await assert.rejects(parser.parseProposalBuffer(buffer(bytes), `${mode}.xlsx`), /integridade do XLSX/);
  }
});
test("OOXML escapes decode once for inline/shared/plain strings, preserving escaped underscore literals", async () => {
  const encoded = "Primeira_x000D_\nSegunda _x005F_x000D_ _x005F_x0041_ _x0041_ _xD83D__xDE00_";
  const expected = "Primeira\r\nSegunda _x000D_ _x0041_ A 😀";
  const parsed = await parser.parseProposalBuffer(xlsx([xlsxHeaders,
    ["", "", "0042", "Preto", "1", "10", encoded],
    ["", "", "0042", "Preto", "1", "10", { type: "s", raw: "0" }],
    ["", "", "0042", "Preto", "1", "10", { type: "str", raw: encoded }],
  ], { shared: [encoded] }), "escaped.xlsx");
  assert.deepEqual(parsed.rows.map(row => row.notes), [expected, expected, expected]);
  assert.ok(parsed.rows.every(row => validate(row).errors.length === 0));
});
test("XML comments/CDATA and greater-than in quoted attributes cannot create phantom rows", async () => {
  const source = new Uint8Array(xlsx([xlsxHeaders, ["", "", "0042", "Preto", "1", "10", "NOTA"]]));
  const files = unzipSync(source), sheetPath = "xl/worksheets/sheet1.xml";
  files[sheetPath] = strToU8(new TextDecoder().decode(files[sheetPath]).replace('<worksheet>', '<worksheet data-note="a > b"><!-- <row r="9"><c r="A9"><v>lost</v></c></row> -->').replace('>NOTA</t>', '><![CDATA[<row> & valor > teste]]></t>'));
  const parsed = await parser.parseProposalBuffer(buffer(zipSync(files)), "valid-xml.xlsx");
  assert.equal(parsed.rows.length, 1); assert.equal(parsed.rows[0].notes, "<row> & valor > teste");
});
test("the shipped XLSX template passes strict ZIP/XML validation with headers and instructions intact", async () => {
  const parsed = await parser.parseProposalBuffer(buffer(fs.readFileSync(path.join(root, "public/templates/modelo_proposta_pln.xlsx"))), "modelo_proposta_pln.xlsx");
  assert.deepEqual(parsed.errors, []); assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.rows.length, 0); assert.equal(parsed.sheetName, "Proposta");
  assert.deepEqual(parsed.metadata, { customerName: "", title: "" });
});
if (process.argv[2]) test("the real filled QA workbook preserves three references, 15 pieces and R$ 404.20", async () => {
  const parsed = await parser.parseProposalBuffer(buffer(fs.readFileSync(process.argv[2])), path.basename(process.argv[2]));
  assert.deepEqual(parsed.errors, []);
  assert.equal(new Set(parsed.rows.map(row => row.reference)).size, 3);
  assert.ok(parsed.rows.some(row => row.reference === "0042")); assert.ok(parsed.rows.some(row => row.reference === "B1018@"));
  const values = parsed.rows.map(validate);
  assert.ok(values.every(value => value.errors.length === 0));
  assert.equal(values.reduce((sum, value) => sum + value.quantity, 0), 15);
  assert.equal(values.reduce((sum, value) => sum + value.quantity * value.unitPriceCents, 0), 40420);
});
test("reader fallback returns the parser result and checks pre-aborted signals", async () => {
  const previous = globalThis.Worker;
  delete globalThis.Worker;
  try {
    const progress = [], source = `${minimalHeader}\n0042;1;10`;
    const file = { name: "proposta.csv", size: source.length, arrayBuffer: async () => textBuffer(source) };
    const result = await reader.readProposalFile(file, { onProgress: label => progress.push(label) });
    assert.equal(result.rows.length, 1); assert.equal(progress.at(-1), "Prévia pronta para revisão.");
    const controller = new AbortController(); controller.abort();
    await assert.rejects(reader.readProposalFile(file, { signal: controller.signal }), error => error.name === "AbortError");
  } finally { if (previous === undefined) delete globalThis.Worker; else globalThis.Worker = previous; }
});
test("reader cancels pending reads and active workers, ignores late results, and clears timeout/listeners", async () => {
  const previous = { Worker: globalThis.Worker, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = new Map(), workers = [];
  let nextTimer = 0;
  globalThis.setTimeout = callback => { const id = ++nextTimer; timers.set(id, callback); return id; };
  globalThis.clearTimeout = id => { timers.delete(id); };
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    terminate() { this.terminated = true; }
    postMessage(message) { this.message = message; }
  };
  try {
    let finishRead;
    const controller = new AbortController();
    const pending = reader.readProposalFile({ name: "slow.csv", size: 10, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }) }, { signal: controller.signal });
    controller.abort(); await assert.rejects(pending, error => error.name === "AbortError");
    finishRead(textBuffer("x")); await Promise.resolve(); assert.equal(workers.length, 0); assert.equal(timers.size, 0);
    const progressAbort = new AbortController();
    const progressCancelled = reader.readProposalFile({ name: "progress.csv", size: 10, arrayBuffer: async () => textBuffer("x") }, { signal: progressAbort.signal, onProgress: label => { if (label.includes("Conferindo")) progressAbort.abort(); } });
    await assert.rejects(progressCancelled, error => error.name === "AbortError");
    assert.equal(workers.length, 0); assert.equal(timers.size, 0);
    const activeAbort = new AbortController();
    const active = reader.readProposalFile({ name: "active.csv", size: 10, arrayBuffer: async () => textBuffer("x") }, { signal: activeAbort.signal });
    await Promise.resolve(); assert.equal(workers.length, 1);
    activeAbort.abort(); await assert.rejects(active, error => error.name === "AbortError");
    assert.equal(workers[0].terminated, true); assert.equal(timers.size, 0);
    workers[0].onmessage({ data: { result: { rows: [] } } });
    const timed = reader.readProposalFile({ name: "timed.csv", size: 10, arrayBuffer: async () => textBuffer("x") });
    await Promise.resolve(); [...timers.values()][0]();
    await assert.rejects(timed, /demorou/); assert.equal(workers[1].terminated, true); assert.equal(timers.size, 0);
    const success = reader.readProposalFile({ name: "ready.csv", size: 10, arrayBuffer: async () => textBuffer("x") });
    await Promise.resolve(); workers[2].onmessage({ data: { result: { rows: [] } } });
    assert.deepEqual(await success, { rows: [] }); assert.equal(workers[2].terminated, true); assert.equal(timers.size, 0);
  } finally {
    globalThis.setTimeout = previous.setTimeout; globalThis.clearTimeout = previous.clearTimeout;
    if (previous.Worker === undefined) delete globalThis.Worker; else globalThis.Worker = previous.Worker;
  }
});

let failed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}\n`, error); }
}
console.log(`${tests.length - failed}/${tests.length} proposal import tests passed`);
if (failed) process.exitCode = 1;
