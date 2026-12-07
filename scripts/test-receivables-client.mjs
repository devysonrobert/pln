import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const filename = path.join(root, "lib/receivables-query-client.ts");
const module = { exports: {} };
const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new vm.Script(`(function(module,exports){${source}\n})`, { filename }).runInThisContext()(module, module.exports);
const { ReceivablesQueryClient } = module.exports;
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
function fixture(options) {
  const client = new ReceivablesQueryClient(options), starts = [], ready = [], errors = [], waiting = new Map();
  const request = (slot, key, force = false) => client.request({
    slot, key, force,
    load: signal => { const value = deferred(); starts.push({ slot, key, signal }); waiting.set(key, value); return value.promise; },
    onData: data => ready.push({ slot, key, data }), onError: error => errors.push({ slot, key, error }),
  });
  const finish = async (key, data = { key }) => { assert.ok(waiting.has(key), `Request ${key} has not started`); waiting.get(key).resolve(data); await tick(); };
  return { client, starts, ready, errors, request, waiting, finish };
}
const tests = [], test = (name, run) => tests.push({ name, run });

test("dashboard, title drawer and history share the two-request budget", async () => {
  const f = fixture();
  f.request("facets", "facets"); f.request("history", "history"); f.request("matrix", "matrix"); f.request("summary", "summary"); f.request("detail", "detail");
  await tick(); assert.deepEqual(f.starts.map(x => x.key), ["summary", "matrix"]);
  await f.finish("summary"); assert.equal(f.starts.at(-1).key, "detail");
  await f.finish("matrix"); assert.equal(f.starts.at(-1).key, "facets");
  await f.finish("detail"); assert.equal(f.starts.at(-1).key, "history");
  await f.finish("facets"); await f.finish("history"); f.client.dispose();
});
test("a rapid client search delivers only its latest financial result", async () => {
  const f = fixture(); f.request("titles", "client-a"); await tick();
  f.request("titles", "client-ab"); f.request("titles", "client-abc");
  await f.finish("client-a", { balanceCents: 99999 }); assert.equal(f.ready.length, 0);
  assert.deepEqual(f.starts.map(x => x.key), ["client-a", "client-abc"]);
  await f.finish("client-abc", { balanceCents: 1200 }); assert.equal(f.ready[0].data.balanceCents, 1200); f.client.dispose();
});
test("activating a new base/selection pair invalidates both old panels", async () => {
  const f = fixture(); f.request("summary", "base1-selection1-summary"); f.request("matrix", "base1-selection1-matrix"); await tick();
  f.client.invalidate(); f.request("summary", "base2-selection1-summary"); f.request("matrix", "base2-selection1-matrix");
  await f.finish("base1-selection1-summary", { balanceCents: 100 }); await f.finish("base1-selection1-matrix", { totalCents: 100 });
  assert.equal(f.ready.length, 0);
  await f.finish("base2-selection1-summary", { balanceCents: 200 }); await f.finish("base2-selection1-matrix", { totalCents: 200 });
  assert.equal(f.ready.length, 2); assert.ok(f.ready.every(x => x.key.includes("base2-selection1"))); f.client.dispose();
});
test("selection revisions cannot reuse a cached result from a different whitelist", async () => {
  const f = fixture(); f.request("summary", "base1-none"); await tick(); await f.finish("base1-none", { balanceCents: 0 });
  f.request("summary", "base1-selection1"); await tick(); assert.equal(f.starts.length, 2); await f.finish("base1-selection1", { balanceCents: 300 });
  f.request("summary", "base1-selection2"); await tick(); assert.equal(f.starts.length, 3); await f.finish("base1-selection2", { balanceCents: 200 });
  assert.equal(f.ready.at(-1).data.balanceCents, 200); f.client.dispose();
});
test("a failed detail query leaves dashboard results available", async () => {
  const f = fixture(); f.request("detail", "detail"); f.request("summary", "summary"); f.request("matrix", "matrix"); await tick();
  await f.finish("summary"); await f.finish("matrix"); f.waiting.get("detail").reject(new Error("Tempo excedido")); await tick();
  assert.deepEqual(f.errors.map(x => x.slot), ["detail"]); assert.deepEqual(f.ready.map(x => x.slot), ["summary", "matrix"]); f.client.dispose();
});
test("leaving a tab drops its queued work without starting another stale query", async () => {
  const f = fixture(); f.request("summary", "summary"); f.request("matrix", "matrix"); f.request("history", "history"); await tick();
  f.client.cancel("history"); await f.finish("summary"); await f.finish("matrix"); assert.equal(f.starts.length, 2); f.client.dispose();
});
for (const { name, run } of tests) { await run(); console.log("PASS " + name); }
console.log(`${tests.length}/${tests.length} receivables client checks passed.`);
