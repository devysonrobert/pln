import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PLN_PROFIT_REGIME, PLN_OUTBOUND_CFOP_INVENTORY as rows, findPlnOutboundCfop as find } from "../lib/fiscal-pln-cfop-catalog.ts";

test("matches all 56 pairs in source transcription", () => {
  const csv = readFileSync(new URL("../docs/fiscal-pln-cfop-matrix.csv", import.meta.url), "utf8");
  const expected = csv.trim().split(/\r?\n/).slice(1).map(l => l.split(";").slice(0,2).join(":")).sort();
  const actual = rows.map(r => r.cfop + ":" + r.uf).sort();
  assert.deepEqual(actual, expected);
});
test("56 unique pairs, 22 codes, 24 states", () => {
  assert.equal(rows.length, 56);
  assert.equal(new Set(rows.map(r => r.cfop + ":" + r.uf)).size, 56);
  assert.equal(new Set(rows.map(r => r.cfop)).size, 22);
  assert.equal(new Set(rows.map(r => r.uf)).size, 24);
});
test("correct internal versus interstate scope for the supplied rows", () => {
  assert.equal(rows.filter(r => r.uf === "SP").length, 8);
  assert(rows.every(r => r.cfop.startsWith(r.uf === "SP" ? "5" : "6")));
});
test("evidence references only exact known pairs", () => {
  assert.deepEqual(rows.filter(r => r.sampleXmlCount).map(r => [r.cfop,r.uf,r.sampleXmlCount]), [["5101","SP",3],["6101","ES",2],["6911","RS",1]]);
  assert.equal(find("6101","MG")?.evidence, "listed_only");
  assert.equal(find("6911","PB")?.sampleXmlCount, 0);
});
test("normalizes formatting without matching another code or UF", () => {
  assert.equal(find(" 6.101 ", " es ")?.sampleXmlCount, 2);
  for (const q of [["6101","AP"],["5101","ES"],["6101","SP"],["1101","SP"],["6..101","ES"],["6101","??"]]) assert.equal(find(...q), undefined);
});
test("all rules pending and no copied rates", () => {
  assert.equal(PLN_PROFIT_REGIME, "lucro_real");
  assert(Object.isFrozen(rows));
  assert(rows.every(r => Object.isFrozen(r) && r.taxRuleStatus === "pending_fiscal_validation" && !("rates" in r) && !("crt" in r)));
});
