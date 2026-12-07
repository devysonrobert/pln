import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const localRequire = specifier => { assert.ok(specifier.startsWith("."), "Pure simulation cannot import network, DB or platform modules"); return load(path.resolve(path.dirname(filename), specifier + ".ts")); };
  new vm.Script(`(function(require,module,exports){\n${source}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports); return module.exports;
}
const { simulateFiscalDocument: simulate, createFiscalSimulationExport, serializeFiscalSimulation, FiscalSimulationError } = load("lib/fiscal-simulation.ts");
const { FISCAL_SIMULATION_TAX_CODES } = load("lib/fiscal-simulation-types.ts");
const input = (changes = {}) => ({ direction: "outgoing", company: { legalName: "Empresa sintética de teste", crt: 3, taxRegime: "lucro_real", state: "SP" }, items: [{ id: "item-one", name: "Peça sintética", quantity: "2", unitPriceCents: 1250 }], taxes: [], ...changes });
const item = changes => ({ id: "one", name: "Peça", quantity: "1", unitPriceCents: 100, ...changes });
const reject = (value, pathIncludes) => assert.throws(() => simulate(value), error => error instanceof FiscalSimulationError && error.issues[0].path.includes(pathIncludes));
let passed = 0;
function test(name, run) { try { run(); passed++; console.log(`OK ${name}`); } catch (error) { console.error(`FAIL ${name}`); throw error; } }

test("basic total applies item/document discounts and independent document additions", () => {
  const result = simulate(input({ items: [item({ quantity: "2", unitPriceCents: 1000, discountCents: 100 }), item({ id: "two", quantity: "1", unitPriceCents: 500 })], discountCents: 200, freightCents: 100, insuranceCents: 50, otherExpensesCents: 75 }));
  assert.equal(result.totals.itemsGrossCents, 2500); assert.equal(result.totals.itemDiscountCents, 100); assert.equal(result.totals.itemsNetCents, 2400); assert.equal(result.totals.basicDocumentCents, 2425);
});
test("decimal quantity uses exact fixed precision and half-up cents", () => {
  assert.equal(simulate(input({ items: [item({ quantity: "0,125", unitPriceCents: 100 })] })).items[0].grossCents, 13);
  assert.equal(simulate(input({ items: [item({ quantity: "1.005", unitPriceCents: 100 })] })).items[0].grossCents, 101);
  reject(input({ items: [item({ quantity: "1.0001" })] }), "quantity");
  for (const quantity of ["0", "-1", "1e2", "1,000.000", "  ", 1]) reject(input({ items: [item({ quantity })] }), "quantity");
});
test("explicit zero prices are allowed but cannot carry a positive discount", () => {
  assert.equal(simulate(input({ items: [item({ quantity: "2", unitPriceCents: 0 })] })).totals.basicDocumentCents, 0);
  reject(input({ items: [item({ unitPriceCents: 0, discountCents: 1 })] }), "discountCents");
});
test("tax base and rate never default from price or company tax label", () => {
  const result = simulate(input()); assert.equal(result.taxes.length, 12); assert.equal(result.totals.configuredTaxCount, 0); assert.equal(result.totals.informationalTaxCents, 0);
  assert.ok(result.taxes.every(row => !row.configured && row.baseCents === null && row.ratePercent === null && row.amountCents === null));
  reject(input({ taxes: [{ code: "icms", baseCents: 2500 }] }), "taxes.icms");
  reject(input({ taxes: [{ code: "icms", ratePercent: "18" }] }), "taxes.icms");
});
test("all twelve separate tax groups calculate only manual base times rate", () => {
  const result = simulate(input({ taxes: FISCAL_SIMULATION_TAX_CODES.map(code => ({ code, baseCents: 12345, ratePercent: "1,2345" })) }));
  assert.equal(result.totals.configuredTaxCount, 12); assert.ok(result.taxes.every(row => row.amountCents === 152)); assert.equal(result.totals.informationalTaxCents, 1824);
  assert.equal(result.totals.basicDocumentCents, 2500, "Informational taxes must never be added to product price");
});
test("zero rate and zero base remain explicit configured values", () => {
  const result = simulate(input({ taxes: [{ code: "cbs", baseCents: 1000, ratePercent: "0" }, { code: "ibs_uf", baseCents: 0, ratePercent: "0.1" }] }));
  assert.equal(result.totals.configuredTaxCount, 2); assert.equal(result.taxes.find(t => t.code === "cbs").amountCents, 0); assert.equal(result.taxes.find(t => t.code === "ibs_uf").baseCents, 0);
});
test("rates reject negative, excess precision, non-decimal and over 100 percent", () => {
  for (const ratePercent of ["-1", "100.0001", "1.00001", "1e2", "Infinity", 18]) reject(input({ taxes: [{ code: "icms", baseCents: 100, ratePercent }] }), "ratePercent");
  assert.equal(simulate(input({ taxes: [{ code: "icms", baseCents: 100, ratePercent: "100" }] })).totals.informationalTaxCents, 100);
});
test("money requires safe integer cents and checks all computed overflows", () => {
  for (const unitPriceCents of [-1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "100"]) reject(input({ items: [item({ unitPriceCents })] }), "unitPriceCents");
  reject(input({ items: [item({ unitPriceCents: Number.MAX_SAFE_INTEGER, quantity: "2" })] }), "grossCents");
  reject(input({ items: [item({ unitPriceCents: Number.MAX_SAFE_INTEGER }), item({ id: "two" })] }), "total bruto");
  reject(input({ items: [item({ unitPriceCents: Number.MAX_SAFE_INTEGER })], freightCents: 1 }), "total básico");
  reject(input({ taxes: [{ code: "icms", baseCents: Number.MAX_SAFE_INTEGER, ratePercent: "100" }, { code: "ipi", baseCents: 1, ratePercent: "100" }] }), "soma informativa");
});
test("largest safe amount is preserved without floating-point arithmetic", () => {
  const result = simulate(input({ items: [item({ unitPriceCents: Number.MAX_SAFE_INTEGER })], taxes: [{ code: "icms", baseCents: Number.MAX_SAFE_INTEGER, ratePercent: "100" }] }));
  assert.equal(result.totals.basicDocumentCents, Number.MAX_SAFE_INTEGER); assert.equal(result.totals.informationalTaxCents, Number.MAX_SAFE_INTEGER);
});
test("empty/repeated items, taxes and invalid directions reject", () => {
  reject(input({ items: [] }), "items"); reject(input({ items: [item({}), item({})] }), "items"); reject(input({ direction: "other" }), "direction");
  reject(input({ taxes: [{ code: "icms" }, { code: "icms" }] }), "code"); reject(input({ taxes: [{ code: "invented" }] }), "code");
  reject(input({ items: Array.from({ length: 201 }, (_, index) => item({ id: String(index) })) }), "items");
});
test("discounts cannot make items or document subtotal negative", () => {
  reject(input({ items: [item({ discountCents: 101 })] }), "discountCents"); reject(input({ discountCents: 2501, freightCents: 9999 }), "discountCents");
  assert.equal(simulate(input({ discountCents: 2500 })).totals.basicDocumentCents, 0);
});
test("classification codes preserve zeros and validate format without semantic claims", () => {
  const metadata = { ncm: "00000000", cfop: "0000", cest: "0000000", originCode: "0", icmsCst: "00", ipiCst: "00", ipiEnquadramento: "000", pisCst: "00", cofinsCst: "00", ibsCbsCst: "000", cClassTrib: "000000" };
  const result = simulate(input({ items: [item(metadata)] })); assert.equal(result.items[0].cClassTrib, "000000"); assert.equal(result.items[0].ncm, "00000000");
  for (const key of Object.keys(metadata)) reject(input({ items: [item({ [key]: "x" })] }), key);
  assert.equal(result.fiscalValidity.taxEntitlementValidated, false);
});
test("operation context validates date, states, municipalities and purposes 1 through 6", () => {
  for (const purpose of ["1", "2", "3", "4", "5", "6"]) assert.equal(simulate(input({ context: { operationDate: "2026-11-27", originState: "SP", destinationState: "SC", originMunicipalityCode: "3550308", purpose, taxpayerStatus: "unknown", finalConsumer: null } })).input.context.purpose, purpose);
  for (const context of [{ operationDate: "2026-02-30" }, { destinationState: "ZZ" }, { purpose: "7" }, { finalConsumer: "yes" }, { taxpayerStatus: "" }]) reject(input({ context }), "context");
});
test("CRT 3 does not silently infer or change the independently declared profile", () => {
  reject(input({ company: { legalName: "Teste", crt: 3 } }), "company"); reject(input({ company: { legalName: "Teste", crt: 1, taxRegime: "lucro_real" } }), "company");
  const result = simulate(input()); assert.ok(result.disclosures.some(message => message.includes("Regime Normal") && message.includes("separadamente")));
});
test("input is not mutated and exports round-trip with full non-fiscal disclosures", () => {
  const original = input({ taxes: [{ code: "difal", baseCents: 10000, ratePercent: "6" }] }), before = JSON.stringify(original), result = simulate(original);
  assert.equal(JSON.stringify(original), before); assert.equal(result.totals.basicDocumentCents, 2500);
  const exported = createFiscalSimulationExport(original), parsed = JSON.parse(serializeFiscalSimulation(original)); assert.deepEqual(parsed, exported);
  assert.equal(exported.documentType, "SIMULATION_NOT_NFE"); assert.ok(exported.simulation.disclosures.some(s => s.includes("homologação"))); assert.ok(exported.simulation.disclosures.some(s => s.includes("DIFAL oficial")));
  assert.ok(Object.values(exported.simulation.fiscalValidity).every(value => value === false));
  assert.deepEqual(simulate(exported.simulation.input), result);
});
console.log(`${passed}/15 fiscal simulation tests passed`);
