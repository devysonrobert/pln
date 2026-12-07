import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const sourceFile = new URL("../lib/fiscal-pln-presets.ts", import.meta.url);
const catalog = new URL("../lib/fiscal-pln-cfop-catalog.ts", import.meta.url);
const source = readFileSync(sourceFile, "utf8").replace('"./fiscal-pln-cfop-catalog"', JSON.stringify(catalog.href));
const bundle = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { FISCAL_PRESET_ROWS: rows, filterPlnFiscalPresets: filter, RTC_BASELINES: rtc } = await import("data:text/javascript;base64," + Buffer.from(bundle).toString("base64"));

test("all 56 scenarios get meaningful labels and review checkpoints", () => {
  assert.equal(rows.length, 56);
  assert(rows.every(row => row.label && row.review && row.scope));
  assert.equal(new Set(rows.map(row => row.cfop)).size, 22);
});
test("not a single preset can enable emission or apply taxes", () => {
  assert(rows.every(row => row.emissionEnabled === false && row.taxRuleStatus === "pending_fiscal_validation"));
  assert(rows.every(row => !("activeTaxRates" in row)));
});
test("historical values restricted to observations, not shared across destinations", () => {
  assert.equal(filter("", "", true).length, 3);
  assert.equal(filter("6.101", "MG", false)[0].sampleDescription, null);
  assert.match(filter("6.101", "ES", false)[0].sampleDescription, /7%/);
});
test("filters accept dotted CFOP, unaccented words and exact UF", () => {
  assert.equal(filter("6.101", "", false).length, 23);
  assert.equal(filter("amostra gratis", "RS", false).length, 1);
  assert.equal(filter("6101", "AP", false).length, 0);
  assert.equal(filter("6101", "MG", true).length, 0);
});
test("flags two inconsistent benefit samples without defaulting to alternatives", () => {
  assert.equal(rows.filter(row => row.alert).length, 2);
  assert.match(filter("5101", "SP", false)[0].alert, /consumidor final/);
  assert.match(filter("6911", "RS", false)[0].alert, /Áreas de Livre Comércio/);
});
test("2026 baseline is not copied into 2027 and CBS unknown is never treated as zero", () => {
  assert.equal(rtc[0].through, "2026-12-31");
  assert.equal(rtc[0].cbsPercent, 0.9);
  assert.equal(rtc[1].from, "2027-01-01");
  assert.equal(rtc[1].cbsPercent, null);
  assert.equal(rtc[1].ibsCityPercent, 0.05);
});
