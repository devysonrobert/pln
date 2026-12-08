import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Synthetic NF-e fixtures: fictitious CNPJs, signature-shaped text (not real signatures), no real data.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url);
const owner = "tax-synthetic-owner", other = "tax-synthetic-other";
function dv(value) { let total = 0, weight = 2; for (let i = value.length - 1; i >= 0; i--) { total += (value.charCodeAt(i) - 48) * weight; weight = weight === 9 ? 2 : weight + 1; } const d = 11 - total % 11; return d >= 10 ? 0 : d; }
function makeCnpj(seed) { const first = seed + dv(seed); return first + dv(first); }
const pln = makeCnpj("112223330001"), client = makeCnpj("445556660001"), supplier = makeCnpj("778889990001");
const TOT = { vBC: "1000.00", vICMS: "180.00", vICMSDeson: "0.00", vFCP: "0.00", vBCST: "0.00", vST: "0.00", vFCPST: "0.00", vFCPSTRet: "0.00", vProd: "1000.00", vFrete: "0.00", vSeg: "0.00", vDesc: "0.00", vII: "0.00", vIPI: "50.00", vIPIDevol: "0.00", vPIS: "16.50", vCOFINS: "76.00", vOutro: "0.00", vNF: "1050.00" };
function makeXml({ issuer = pln, recipient = client, number = 1, day = "2026-11-03", tpNF = "1", finNFe = "1", totals = {}, items = [["5101", "1000.00"]], drop = [] } = {}) {
  const head = `35${day.slice(2, 4)}${day.slice(5, 7)}${issuer}55001${String(number).padStart(9, "0")}112345678`, key = head + dv(head);
  const t = { ...TOT, ...totals }; for (const name of drop) delete t[name];
  const tot = Object.entries(t).map(([k, v]) => `<${k}>${v}</${k}>`).join("");
  const det = items.map(([cfop, value, tax], i) => `<det nItem="${i + 1}"><prod><cProd>${i + 1}</cProd>${tax?.ncm ? `<NCM>${tax.ncm}</NCM>` : ""}<CFOP>${cfop}</CFOP><vProd>${value}</vProd>${tax?.desc ? `<vDesc>${tax.desc}</vDesc>` : ""}</prod>${tax ? `<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vICMS>${tax.icms ?? "0.00"}</vICMS></ICMS00></ICMS><PIS><PISAliq><CST>${tax.pis ?? "01"}</CST><vPIS>0.00</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>${tax.pis ?? "01"}</CST><vCOFINS>0.00</vCOFINS></COFINSAliq></COFINS></imposto>` : ""}</det>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00"><ide><cUF>35</cUF><cNF>12345678</cNF><mod>55</mod><serie>1</serie><nNF>${number}</nNF><dhEmi>${day}T09:00:00-03:00</dhEmi><tpNF>${tpNF}</tpNF><tpEmis>1</tpEmis><cDV>${key.at(-1)}</cDV><tpAmb>1</tpAmb><finNFe>${finNFe}</finNFe></ide><emit><CNPJ>${issuer}</CNPJ><xNome>EMITENTE FICTICIO</xNome></emit><dest><CNPJ>${recipient}</CNPJ><xNome>DESTINATARIO FICTICIO</xNome></dest>${det}<total><ICMSTot>${tot}</ICMSTot></total><cobr><dup><nDup>001</nDup><dVenc>2026-12-27</dVenc><vDup>${t.vNF ?? "1.00"}</vDup></dup></cobr></infNFe><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI="#NFe${key}"><DigestValue>dGVzdA==</DigestValue></Reference></SignedInfo><SignatureValue>dGVzdA==</SignatureValue></Signature></NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${key}</chNFe><dhRecbto>${day}T09:01:00-03:00</dhRecbto><nProt>135260000000001</nProt><digVal>dGVzdA==</digVal><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
function fixture() {
  const sql = new DatabaseSync(":memory:"); sql.exec("PRAGMA foreign_keys=ON");
  for (const name of fs.readdirSync(path.join(root, "drizzle")).filter(n => n.endsWith(".sql")).sort()) sql.exec(fs.readFileSync(path.join(root, "drizzle", name), "utf8"));
  class Statement {
    constructor(query, values = []) { this.query = query; this.values = values; }
    bind(...values) { assert.ok(values.length <= 100, "D1 bound parameter limit"); return new Statement(this.query, values); }
    execute() { return { results: sql.prepare(this.query).all(...this.values).map(r => ({ ...r })), success: true, meta: {} }; }
    async all() { return this.execute(); } async first() { return this.execute().results[0] ?? null; } async run() { return this.execute(); }
  }
  const database = { prepare: q => new Statement(q), async batch(statements) { sql.exec("BEGIN"); try { const r = statements.map(s => s.execute()); sql.exec("COMMIT"); return r; } catch (e) { sql.exec("ROLLBACK"); throw e; } } };
  const modules = new Map(), objects = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const localRequire = name => {
      if (name === "cloudflare:workers") return { env: { DB: database, BUCKET: { get: async key => objects.has(key) ? { text: async () => objects.get(key) } : null } } };
      if (!name.startsWith(".") && !name.startsWith("@/")) return requireNative(name);
      const p = name.startsWith("@/") ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      return load([p, `${p}.ts`].find(f => fs.existsSync(f) && fs.statSync(f).isFile()));
    };
    new vm.Script(`(function(require,module,exports){\n${compiled}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports); return module.exports;
  }
  const finance = load("lib/finance-store.ts"), store = load("lib/fiscal-tax-store.ts"), extract = load("lib/fiscal-tax-extract.ts"), credit = load("lib/fiscal-tax-credit.ts");
  const importXml = (xml, direction, actor = owner) => finance.executeFinanceCommand(actor, { requestId: crypto.randomUUID(), action: "import_xml", xml, direction, companyCnpj: pln }).then(r => r.document);
  const createCompany = async () => { const fiscal = load("lib/fiscal-store.ts"); await fiscal.executeFiscalCommand(owner, { requestId: crypto.randomUUID(), action: "create_company", cnpj: pln, legalName: "EMPRESA FICTICIA LTDA", tradeName: "", state: "SP" }); };
  // Cofre de Notas: the row and its XML in "R2", as lib/fiscal-vault-store.ts writes them.
  const vaultXml = async (xml, { flow, status = "authorized", environment = "production", issuer = supplier, key, issuedOn = "2026-11-10", actor = owner } = {}) => {
    const sha = (await import("node:crypto")).createHash("sha256").update(xml).digest("hex"), objectKey = "vault/" + sha;
    objects.set(objectKey, xml);
    sql.prepare(`INSERT INTO fiscal_vault_documents (owner_id,id,company_cnpj,doc_type,doc_key,number,series,issued_at,issued_on,environment,flow,issuer_doc,issuer_name,total_cents,status,source,object_key,xml_sha256,xml_bytes,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(actor, crypto.randomUUID(), pln, "nfe", key, "1", "1", issuedOn + "T09:00:00-03:00", issuedOn, environment, flow, issuer, "FICTICIO", 100, status, "upload", objectKey, sha, xml.length, actor, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");
  };
  return { sql, store, extract, credit, importXml, createCompany, vaultXml, objects };
}
let count = 0;
async function test(name, run) { const f = fixture(); try { await run(f); count++; console.log(`OK ${name}`); } catch (e) { console.error(`FAIL ${name}`); throw e; } finally { f.sql.close(); } }

await test("extrator copia os totais e CFOPs do XML em centavos, sem recalcular", async ({ extract }) => {
  const r = extract.extractNfeTaxes(makeXml({ items: [["5101", "600.00"], ["6101", "399.99"], ["5101", "0.01"]] }));
  assert.equal(r.totals.icmsCents, 18000); assert.equal(r.totals.ipiCents, 5000); assert.equal(r.totals.pisCents, 1650); assert.equal(r.totals.cofinsCents, 7600); assert.equal(r.totals.invoiceCents, 105000);
  assert.deepEqual(r.cfops, [{ cfop: "5101", productsCents: 60001, items: 2 }, { cfop: "6101", productsCents: 39999, items: 1 }]);
  assert.equal(extract.taxFlow(pln, r), "saida"); assert.equal(extract.taxFlow(client, r), "entrada");
  assert.equal(extract.taxFlow(pln, { issuerCnpj: pln, operationType: "0" }), "entrada");
});
await test("campo obrigatório ausente vira erro explícito, nunca zero", async ({ extract }) => {
  assert.throws(() => extract.extractNfeTaxes(makeXml({ drop: ["vIPI"] })), e => e.code === "MISSING_FIELD");
  assert.throws(() => extract.extractNfeTaxes(makeXml({ totals: { vICMS: "1.5" } })), e => e.code === "INVALID_MONEY");
  assert.throws(() => extract.extractNfeTaxes(makeXml({ items: [["4101", "1.00"]] })), e => e.code === "INVALID_FIELD");
});
await test("mês por empresa: saídas, entradas, devolução, dia a dia e estimativa separadas", async f => {
  await f.importXml(makeXml({ number: 1, day: "2026-11-03" }), "receivable");
  await f.importXml(makeXml({ number: 2, day: "2026-11-03", totals: { vICMS: "0.01", vIPI: "0.00", vPIS: "0.00", vCOFINS: "0.00", vNF: "1000.00" } }), "receivable");
  await f.importXml(makeXml({ issuer: supplier, recipient: pln, number: 7, day: "2026-11-05", totals: { vICMS: "300.00", vIPI: "80.00", vNF: "1080.00" } }), "payable");
  await f.importXml(makeXml({ issuer: client, recipient: pln, number: 9, day: "2026-11-20", finNFe: "4", items: [["5202", "1000.00"]], totals: { vICMS: "18.00", vIPI: "0.00", vNF: "1000.00" } }), "payable");
  await f.importXml(makeXml({ number: 3, day: "2026-12-01" }), "receivable");
  await f.importXml(makeXml({ number: 4, day: "2026-11-10" }), "receivable", other);
  const m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.deepEqual({ ...m.coverage }, { documents: 4, extracted: 4, failed: 0, pending: 0, returns: { saida: 0, entrada: 1 }, adjustments: { saida: 0, entrada: 0 } });
  assert.equal(m.fromXml.saida.documents, 2); assert.equal(m.fromXml.saida.icmsCents, 18001); assert.equal(m.fromXml.saida.pisCents, 1650);
  assert.equal(m.fromXml.entrada.documents, 2); assert.equal(m.fromXml.entrada.icmsCents, 31800); assert.equal(m.fromXml.entrada.ipiCents, 8000);
  assert.equal(m.estimate.icmsBalanceCents, 18001 - 31800); assert.equal(m.estimate.ipiBalanceCents, 5000 - 8000);
  assert.equal(m.days.length, 30); assert.equal(m.days.find(d => d.date === "2026-11-03").saida.documents, 2);
  assert.equal(m.days.find(d => d.date === "2026-11-05").entrada.icmsCents, 30000); assert.equal(m.days.find(d => d.date === "2026-11-10").saida.documents, 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_tax_documents").get().n, 4);
  const again = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.deepEqual(again.fromXml, m.fromXml); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM fiscal_tax_documents").get().n, 4);
  const others = await f.store.getTaxMonth(other, { companyCnpj: pln, month: "2026-11" });
  assert.equal(others.coverage.documents, 1); assert.equal(others.fromXml.entrada.documents, 0);
});
await test("mês sem notas não inventa totais e XML ilegível é listado", async f => {
  const empty = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-10" });
  assert.equal(empty.coverage.documents, 0); assert.equal(empty.fromXml.saida.documents, 0);
  await f.importXml(makeXml({ number: 11, day: "2026-11-04", drop: ["vIPIDevol"] }), "receivable");
  const m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(m.coverage.failed, 1); assert.equal(m.coverage.extracted, 0); assert.equal(m.issues[0].errorCode, "MISSING_FIELD"); assert.equal(m.issues[0].number, "11");
});
await test("processa em lotes e completa nas chamadas seguintes", async f => {
  for (let n = 1; n <= 45; n++) await f.importXml(makeXml({ number: 100 + n, day: `2026-11-${String(1 + n % 28).padStart(2, "0")}` }), "receivable");
  const first = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(first.coverage.extracted, 20); assert.equal(first.coverage.pending, 25);
  await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  const last = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(last.coverage.pending, 0); assert.equal(last.fromXml.saida.icmsCents, 45 * 18000);
});
await test("parâmetros inválidos são recusados", async f => {
  for (const params of [{ companyCnpj: "", month: "2026-11" }, { companyCnpj: pln, month: "2026-13" }, { companyCnpj: pln, month: "26-11" }]) await assert.rejects(f.store.getTaxMonth(owner, params), e => e.status === 400);
});
const item = (over = {}) => ({ cfop: "6101", ncm: "52083200", productsCents: 100000, discountCents: 0, icmsCents: 12000, pisCst: "01", cofinsCst: "01", ...over });
const doc = (items, over = {}) => ({ documentId: crypto.randomUUID(), purpose: "1", issuedByCompany: false, supplierCnpj: supplier, supplierName: "TECELAGEM FICTICIA", items, ...over });
await test("crédito: base sem ICMS, alíquotas legais e arredondamento em centavos", async ({ credit }) => {
  const r = credit.estimateInputCredit([doc([item({ discountCents: 1000 })])], [{ kind: "supplier", value: supplier, category: "tecido" }]);
  assert.equal(r.baseCents, 87000); assert.equal(r.byCategory.tecido, 87000);
  assert.equal(r.pisCents, 1436); assert.equal(r.cofinsCents, 6612); // 870,00 × 1,65% = 14,355 → 14,36; × 7,6% = 66,12
  assert.equal(credit.applyRate(1, 165n), 0); assert.equal(credit.applyRate(31, 165n), 1);
});
await test("crédito: o que é ambíguo fica fora e é contado pelo motivo", async ({ credit }) => {
  const rules = [{ kind: "supplier", value: supplier, category: "aviamento" }, { kind: "ncm", value: "9606", category: "tecido" }, { kind: "cfop", value: "6102", category: "nao_insumo" }];
  const r = credit.estimateInputCredit([
    doc([item(), item({ cfop: "6902" }), item({ cfop: "3101" }), item({ pisCst: "06" }), item({ pisCst: "49", cofinsCst: "49" }), item({ ncm: "96062100" }), item({ cfop: "6102" })]),
    doc([item()], { purpose: "4" }), doc([item()], { issuedByCompany: true }), doc([item()], { supplierCnpj: client, supplierName: "SEM REGRA" }),
  ], rules);
  assert.equal(r.baseCents, 88000); assert.equal(r.byCategory.aviamento, 88000);
  // A CFOP or NCM rule that disagrees with the supplier rule is a conflict: excluded, never silently overridden.
  const expected = { shipment: 1, import: 1, no_contribution: 1, cst_other: 1, conflict: 2, not_input: 0, return_or_adjustment: 1, own_issued: 1, unclassified: 1, invalid_base: 0 };
  assert.deepEqual(Object.fromEntries(Object.entries(r.excluded).map(([k, v]) => [k, v.items])), expected);
  assert.equal(credit.estimateInputCredit([doc([item()])], [{ kind: "supplier", value: supplier, category: "nao_insumo" }]).excluded.not_input.items, 1);
  assert.deepEqual(r.suppliers.map(s => [s.cnpj, s.category]), [[supplier, "aviamento"], [client, null]]);
});
await test("crédito: regra salva por empresa entra no mês; remover volta a zero", async f => {
  await f.createCompany();
  await f.importXml(makeXml({ issuer: supplier, recipient: pln, number: 21, day: "2026-11-06", items: [["6101", "2000.00", { ncm: "52083200", icms: "240.00" }], ["6902", "500.00", { icms: "0.00" }]], totals: { vProd: "2500.00", vNF: "2500.00" } }), "payable");
  let m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(m.inputCredit.baseCents, 0); assert.equal(m.inputCredit.excluded.unclassified.baseCents, 176000); assert.equal(m.inputCredit.excluded.shipment.items, 1);
  await f.store.setCreditRule(owner, { action: "set_credit_rule", companyCnpj: pln, kind: "supplier", value: supplier, category: "tecido" });
  m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(m.inputCredit.baseCents, 176000); assert.equal(m.inputCredit.pisCents, 2904); assert.equal(m.inputCredit.cofinsCents, 13376);
  assert.equal(m.estimate.pisBalanceCents, m.fromXml.saida.pisCents - 2904);
  await assert.rejects(f.store.setCreditRule(other, { action: "set_credit_rule", companyCnpj: pln, kind: "supplier", value: supplier, category: "tecido" }), e => e.status === 404);
  await assert.rejects(f.store.setCreditRule(owner, { action: "set_credit_rule", companyCnpj: pln, kind: "cfop", value: "99", category: "tecido" }), e => e.status === 400);
  await assert.rejects(f.store.setCreditRule(owner, { action: "set_credit_rule", companyCnpj: pln, kind: "ncm", value: "52", category: "outro" }), e => e.status === 400);
  await f.store.setCreditRule(owner, { action: "set_credit_rule", companyCnpj: pln, kind: "supplier", value: supplier, category: null });
  m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(m.inputCredit.baseCents, 0); assert.equal(m.inputCredit.rules.length, 0);
});
await test("NF-e do Cofre entram no mês; a mesma chave no financeiro não conta duas vezes; canceladas e homologação ficam fora", async f => {
  const keyOf = xml => /Id="NFe(\d{44})"/.exec(xml)[1];
  const bought = makeXml({ issuer: supplier, recipient: pln, number: 70, day: "2026-11-10", tpNF: "1", items: [["5101", "1000.00", { icms: "180.00" }]] });
  const sold = makeXml({ number: 71, day: "2026-11-11" });
  const imported = makeXml({ number: 72, day: "2026-11-12" });
  await f.vaultXml(bought, { flow: "entrada", key: keyOf(bought), issuedOn: "2026-11-10" });
  await f.vaultXml(sold, { flow: "saida", issuer: pln, key: keyOf(sold), issuedOn: "2026-11-11" });
  await f.importXml(imported, "receivable");
  await f.vaultXml(imported, { flow: "saida", issuer: pln, key: keyOf(imported), issuedOn: "2026-11-12" });
  const cancelled = makeXml({ number: 73, day: "2026-11-13" }), hml = makeXml({ number: 74, day: "2026-11-14" });
  await f.vaultXml(cancelled, { flow: "saida", issuer: pln, key: keyOf(cancelled), status: "cancelled", issuedOn: "2026-11-13" });
  await f.vaultXml(hml, { flow: "saida", issuer: pln, key: keyOf(hml), environment: "homologation", issuedOn: "2026-11-14" });
  const m = await f.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(m.coverage.documents, 3); assert.equal(m.coverage.extracted, 3);
  assert.equal(m.fromXml.saida.documents, 2); assert.equal(m.fromXml.entrada.documents, 1);
  assert.equal(m.fromXml.saida.icmsCents, 36000); assert.equal(m.fromXml.entrada.icmsCents, 18000);
  // XML do Cofre adulterado no armazenamento: erro explícito, nada somado
  const g = fixture(); const broken = makeXml({ number: 80 }); await g.vaultXml(broken, { flow: "saida", issuer: pln, key: keyOf(broken), issuedOn: "2026-11-03" });
  for (const k of g.objects.keys()) g.objects.set(k, "<x/>");
  const n = await g.store.getTaxMonth(owner, { companyCnpj: pln, month: "2026-11" });
  assert.equal(n.coverage.failed, 1); assert.equal(n.fromXml.saida.documents, 0); assert.equal(n.issues[0].errorCode, "XML_MISMATCH");
  g.sql.close();
});
console.log(`${count} cenários de impostos do mês OK`);
