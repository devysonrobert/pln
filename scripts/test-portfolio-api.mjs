import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const require = name => load(path.resolve(path.dirname(filename), name + ".ts"));
  new vm.Script(`(function(require,module,exports){${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const { portfolioApiResult } = load("lib/portfolio-api.ts");
const { CatalogError } = load("lib/catalog-auth.ts");
const request = new Request("https://example.invalid/api/portfolio?section=rows&q=PRIVATE_SEARCH_VALUE");
const logs = [];
const previous = console.error;
console.error = (...args) => logs.push(args);
try {
  const success = await portfolioApiResult(request, async () => ({ rows: { total: 38 } }));
  assert.equal(success.status, 200);
  assert.match(success.headers.get("Cache-Control"), /private, no-store/);
  assert.match(success.headers.get("Server-Timing"), /^portfolio;dur=\d+$/);
  assert.ok(success.headers.get("X-PLN-Request-Id"));
  assert.equal((await success.json()).rows.total, 38);

  const unauthorized = await portfolioApiResult(request, async () => { throw new CatalogError("Acesso não autorizado.", 401); });
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error, "Acesso não autorizado.");
  assert.equal(logs.length, 0, "Expected access errors must not become operational failures");

  const transient = await portfolioApiResult(request, async () => {
    throw new Error("D1_ERROR", { cause: new Error("database overloaded while querying customer PRIVATE_CUSTOMER_VALUE") });
  });
  const transientBody = await transient.json();
  assert.equal(transient.status, 503);
  assert.equal(transientBody.code, "database_busy");
  assert.equal(transientBody.retryable, true);
  assert.equal(transientBody.requestId, transient.headers.get("X-PLN-Request-Id"));
  assert.equal(logs[0][1].section, "rows");
  assert.equal(logs[0][1].requestId, transientBody.requestId);

  const schema = await portfolioApiResult(request, async () => { throw new Error("D1_ERROR: no such table: PRIVATE_TABLE_NAME"); });
  const schemaBody = await schema.json();
  assert.equal(schema.status, 500);
  assert.equal(schemaBody.code, "database_schema");
  assert.equal(schemaBody.retryable, false);
  assert.ok(!JSON.stringify([logs, transientBody, schemaBody]).includes("PRIVATE_"), "Search terms, customer values, and raw SQL/schema errors must not leak into logs or responses");
  assert.equal(logs.length, 2);
  console.log("PASS: successful sections remain private, access errors preserve status, transient database failures are traceable, and diagnostics do not leak business data.");
} finally { console.error = previous; }
