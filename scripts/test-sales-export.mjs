import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const modules = new Map();
function loadTs(relativePath) {
  const filename = path.resolve(root, relativePath);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const localRequire = specifier => {
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return nativeRequire(specifier);
    const resolved = specifier.startsWith("@/") ? path.resolve(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const candidate = [resolved, `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`].find(entry => fs.existsSync(entry) && fs.statSync(entry).isFile());
    if (!candidate) throw new Error(`Cannot resolve ${specifier} from ${filename}`);
    return loadTs(candidate);
  };
  new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}
const { calculateSalesTotals } = loadTs("lib/sales-money.ts");
const { buildSalesPdf } = loadTs("lib/sales-pdf-document.ts");
const { buildSalesCsv, loadSalesExportSnapshot } = loadTs("lib/sales-export-client.ts");
const outputDir = path.join(root, "outputs/sales-qa");
fs.mkdirSync(outputDir, { recursive: true });
const regularFont = new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-Regular.ttf")));
const boldFont = new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-SemiBold.ttf")));
const logo = new Uint8Array(await sharp(fs.readFileSync(path.join(root, "public/pln-logo.svg")), { density: 144 }).png().toBuffer());
const pdfOptions = { regularFont, boldFont, logo };
const tests = [];
function test(name, callback) { tests.push({ name, callback }); }
function line(index, overrides = {}) {
  return { id: `line-${index}`, position: index, productId: `product-${index}`, reference: `A${1341 + index}`, name: "CARECA M/C OVER", fabric: "1/2 MALHA", sizes: "P AO GG", color: index % 2 ? "OFF WHITE" : "PRETO", quantity: 100, unitPriceCents: 3590, notes: "", ...overrides };
}
function doc(lines, overrides = {}) {
  const result = {
    id: "sales-test", code: "PR-2026-TEST01", kind: "proposal", title: "Alto Verão 2027 - Seleção comercial", status: "negotiating", customerId: "customer-test", customerName: "CLIENTE DEMONSTRATIVO",
    customerSnapshot: { name: "CLIENTE DEMONSTRATIVO", document: "00.000.000/0001-00", contactName: "Maria · Compras", email: "compras@example.test", phone: "(11) 99999-0000", address: "Rua de Demonstração, 120 - São Paulo / SP", paymentTerms: "30 / 60 dias", notes: "NOTA INTERNA QUE NÃO DEVE APARECER" },
    sourceCatalogId: "catalog-test", sourceCatalogName: "DEMONSTRAÇÃO · Alto Verão 2027", sourceCatalogRevision: 3, sourceProposalId: null, convertedOrderId: null,
    validUntil: "2026-11-30", followUpOn: "2026-11-20", deliveryOn: "2026-12-10", paymentTerms: "30 / 60 dias após a confirmação do pedido.", notes: "Conferir a grade e as cores antes da confirmação. Frete informado abaixo.", discountBps: 500, shippingCents: 25000,
    revision: 4, createdAt: "2026-11-11T15:00:00.000Z", updatedAt: "2026-11-11T15:00:00.000Z", events: [], ...overrides,
  };
  result.totals = calculateSalesTotals(lines, result.discountBps, result.shippingCents);
  return result;
}
async function inspect(bytes, name) {
  const filename = path.join(outputDir, name);
  fs.writeFileSync(filename, bytes);
  const parsed = await PDFDocument.load(bytes);
  const text = execFileSync("pdftotext", ["-layout", filename, "-"], { encoding: "utf8" });
  return { filename, parsed, text };
}
function fakeFetch(document, rows, change = {}) {
  return async pathValue => {
    const url = new URL(pathValue, "https://example.test");
    if (url.pathname.endsWith("/lines")) {
      const page = Number(url.searchParams.get("page"));
      return Response.json({ items: rows.slice((page - 1) * 100, page * 100), total: rows.length, page, pageSize: 100, revision: document.revision, ...change });
    }
    return Response.json(document);
  };
}

test("PDF completo conserva totais, identidade e omite observação interna do CRM", async () => {
  const rows = [line(0), line(1, { quantity: 120 }), line(2, { quantity: 80, unitPriceCents: 3990, color: "MARINHO" }), line(3, { quantity: 140, unitPriceCents: 4290, color: "AREIA" })];
  const document = doc(rows);
  const { text, parsed } = await inspect(await buildSalesPdf(document, rows, pdfOptions), "proposta-comercial.pdf");
  assert.equal(document.totals.knownQuantity, 440);
  assert.equal(document.totals.totalCents, 1649120);
  assert.match(text, /16\.491,20/);
  assert.match(text, /854,80/);
  assert.match(text, /250,00/);
  assert.match(text, /PROPOSTA COMERCIAL/);
  assert.match(text, /CLIENTE DEMONSTRATIVO/);
  assert.match(text, /30 \/ 60 dias/);
  assert.doesNotMatch(text, /NOTA INTERNA/);
  assert.match(text, /Não é documento fiscal/);
  assert.equal(parsed.getPages().length, 1);
  assert.deepEqual(parsed.getPages()[0].getSize(), { width: 595.28, height: 841.89 });
});
test("PDF incompleto exibe subtotal parcial, sem inventar quantidade ou preço", async () => {
  const rows = [line(0, { quantity: null }), line(1, { unitPriceCents: null }), line(2, { quantity: 10, unitPriceCents: 0, color: "" })];
  const document = doc(rows, { status: "draft" });
  const { text } = await inspect(await buildSalesPdf(document, rows, pdfOptions), "proposta-pendente.pdf");
  assert.match(text, /RASCUNHO PARA CONFERÊNCIA/);
  assert.match(text, /1 linha\(s\) sem quantidade/);
  assert.match(text, /1 linha\(s\) sem preço/);
  assert.match(text, /1 linha\(s\) sem cor/);
  assert.match(text, /TOTAL A DEFINIR/);
  assert.match(text, /Subtotal parcial informado/);
  assert.match(text, /R\$ 0,00/);
});
test("Atendimento direto exporta apenas o nome livre do cliente sem exigir catálogo", async () => {
  const rows = [line(0, { quantity: 12, unitPriceCents: 3590, coverUrl: "/api/photos/example", availableColors: "Preto, Branco" })];
  const document = doc(rows, { customerId: "", customerName: "TESOURA DE OURO", customerSnapshot: { name: "TESOURA DE OURO", document: "", contactName: "", email: "", phone: "", address: "", paymentTerms: "", notes: "" },
    sourceCatalogId: null, sourceCatalogName: "", sourceCatalogRevision: null, discountBps: 0, shippingCents: 0 });
  const { text, parsed } = await inspect(await buildSalesPdf(document, rows, pdfOptions), "proposta-atendimento-direto.pdf");
  assert.match(text, /TESOURA DE OURO/); assert.match(text, /430,80/); assert.match(text, /35,90/);
  assert.doesNotMatch(text, /Catálogo:|CPF \/ CNPJ:|Contato:|undefined|null/);
  assert.equal(parsed.getPages().length, 1);
  const csv = buildSalesCsv(document, rows);
  assert.match(csv, /TESOURA DE OURO/); assert.doesNotMatch(csv, /undefined|\/api\/photos\/example/);
});
test("Pedido usa status e identificação próprios, com paginação completa", async () => {
  const rows = Array.from({ length: 52 }, (_, index) => line(index, { notes: index % 7 === 0 ? "Embalar por referência e cor." : "" }));
  const document = doc(rows, { kind: "order", status: "in_production", code: "PD-2026-TEST01", sourceProposalId: "proposal-origin" });
  const { text, parsed } = await inspect(await buildSalesPdf(document, rows, pdfOptions), "pedido-comercial.pdf");
  assert.match(text, /PEDIDO COMERCIAL/);
  assert.match(text, /Em produção/);
  assert.match(text, /A1392/);
  assert.ok(parsed.getPages().length >= 4);
  assert.ok((text.match(/REFERÊNCIA/g) || []).length >= 3);
});
test("Textos extensos e códigos contínuos quebram sem perder conteúdo", async () => {
  const rows = [line(0, { reference: "REF" + "1234567890".repeat(16), name: "Descrição com acabamento de gola reforçada ".repeat(12), notes: "Observações detalhadas da peça para conferência comercial e embalagem. ".repeat(75) + "FIM-ITEM" })];
  const document = doc(rows, { notes: "Condições complementares de acabamento e entrega. ".repeat(90) + "FIM-DOCUMENTO" });
  const { text, parsed, filename } = await inspect(await buildSalesPdf(document, rows, pdfOptions), "comercial-textos-longos.pdf");
  assert.match(text, /FIM-ITEM/);
  assert.match(text, /FIM-DOCUMENTO/);
  assert.ok(parsed.getPages().length >= 3);
  const bounds = execFileSync("python3", ["-c", "import sys,pdfplumber,json\nissues=[]\nwith pdfplumber.open(sys.argv[1]) as pdf:\n for i,p in enumerate(pdf.pages):\n  for c in p.chars:\n   if c['x0'] < 38 or c['x1'] > p.width-38 or c['top'] < 25 or c['bottom'] > p.height-20: issues.append([i+1,c['text'],c['x0'],c['top'],c['x1'],c['bottom']])\nprint(json.dumps(issues))", filename], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(bounds), []);
});
test("PDF rejeita revisão inconsistente e respeita cancelamento", async () => {
  const rows = [line(0)];
  const document = doc(rows);
  const changed = structuredClone(document); changed.totals.totalCents++;
  await assert.rejects(buildSalesPdf(changed, rows, pdfOptions), /totais do documento mudaram/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(buildSalesPdf(document, rows, { ...pdfOptions, signal: controller.signal }), error => error.name === "AbortError");
});
test("CSV neutraliza fórmulas, preserva ausências e preço zero", () => {
  const rows = [line(0, { reference: "=HYPERLINK(\"bad\")", name: "  +SUM(1;2)", notes: "@ação\nSegunda linha", quantity: null, unitPriceCents: 0 }), line(1, { quantity: 10, unitPriceCents: null })];
  const csv = buildSalesCsv(doc(rows, { status: "draft" }), rows);
  assert.ok(csv.startsWith("\ufeff"));
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('"\'  +SUM(1;2)"'));
  assert.ok(csv.includes('"\'@ação\nSegunda linha"'));
  assert.ok(csv.includes('"";"0,00";"";"BRL"'));
  assert.ok(csv.includes('"10";"";"";"BRL"'));
  assert.doesNotMatch(csv, /NOTA INTERNA/);
});
test("Exportação percorre todas as páginas e preserva mais de cem linhas", async () => {
  const rows = Array.from({ length: 201 }, (_, index) => line(index));
  const document = doc(rows);
  const progress = [];
  const result = await loadSalesExportSnapshot(document, { fetcher: fakeFetch(document, rows), onProgress: value => progress.push(value.done) });
  assert.equal(result.length, 201);
  assert.deepEqual(progress, [100, 200, 201]);
  assert.equal(result[200].id, "line-200");
});
test("Exportação rejeita revisão alterada, página vazia e linhas repetidas", async () => {
  const rows = Array.from({ length: 101 }, (_, index) => line(index));
  const document = doc(rows);
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher: fakeFetch(document, rows, { revision: document.revision + 1 }) }), /revisão do documento mudou/);
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher: fakeFetch(document, rows, { items: [] }) }), /página incompleta/);
  const duplicate = [...rows]; duplicate[1] = { ...duplicate[1], id: duplicate[0].id };
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher: fakeFetch(document, duplicate) }), /sequência de itens mudou/);
});
test("Exportação recusa documento alterado depois da última página", async () => {
  const rows = [line(0)]; const document = doc(rows); const original = fakeFetch(document, rows);
  const fetcher = async value => String(value).includes("/lines?") ? original(value) : Response.json({ ...document, revision: document.revision + 1 });
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher }), /atualizado durante a exportação/);
});
test("Exportação mantém as 10.200 linhas e o CSV completo sem truncar", async () => {
  const rows = Array.from({ length: 10_200 }, (_, index) => line(index, { reference: `REF${Math.floor(index / 51)}` }));
  const document = doc(rows);
  const result = await loadSalesExportSnapshot(document, { fetcher: fakeFetch(document, rows) });
  assert.equal(result.length, 10_200);
  assert.equal(result.at(-1).id, "line-10199");
  const csv = buildSalesCsv(document, result);
  assert.equal(csv.trim().split("\r\n").length, 10_201);
  assert.equal(document.totals.referenceCount, 200);
});
test("Exportação repete uma falha transitória de rede sem duplicar linhas", async () => {
  const rows = [line(0)]; const document = doc(rows); const normal = fakeFetch(document, rows);
  let attempts = 0;
  const fetcher = async value => { attempts++; if (attempts === 1) throw new TypeError("Network interrupted"); return normal(value); };
  const result = await loadSalesExportSnapshot(document, { fetcher });
  assert.equal(result.length, 1);
  assert.equal(attempts, 3);
});
test("Exportação trata sessão expirada e não espera fetch travado indefinidamente", async () => {
  const rows = [line(0)]; const document = doc(rows);
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher: async () => Response.json({ error: "Unauthorized" }, { status: 401 }) }), /sessão expirou/);
  await assert.rejects(loadSalesExportSnapshot(document, { fetcher: () => new Promise(() => {}), requestTimeoutMs: 15 }), error => error.name === "TimeoutError");
  const controller = new AbortController();
  const work = loadSalesExportSnapshot(document, { fetcher: () => new Promise(() => {}), signal: controller.signal });
  controller.abort();
  await assert.rejects(work, error => error.name === "AbortError");
});

let failures = 0;
for (const { name, callback } of tests) {
  try { await callback(); console.log(`✓ ${name}`); }
  catch (error) { failures++; console.error(`✗ ${name}\n`, error); }
}
console.log(`${tests.length - failures}/${tests.length} testes de exportação comercial passaram.`);
if (failures) process.exitCode = 1;
