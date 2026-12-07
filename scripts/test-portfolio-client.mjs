import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const filename = path.join(root, "lib/portfolio-query-client.ts");
const module = { exports: {} };
const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new vm.Script(`(function(module,exports){${source}\n})`, { filename }).runInThisContext()(module, module.exports);
const { PortfolioQueryClient } = module.exports;
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
function fixture(options) {
  const client = new PortfolioQueryClient(options), starts = [], ready = [], errors = [], waiting = new Map();
  const request = (slot, key, force = false) => client.request({
    slot, key, force,
    load: signal => { const value = deferred(); starts.push({ slot, key, signal }); waiting.set(key, value); return value.promise; },
    onData: data => ready.push({ slot, key, data }), onError: error => errors.push({ slot, key, error }),
  });
  const finish = async (key, data = { key }) => { assert.ok(waiting.has(key), `Request ${key} has not started`); waiting.get(key).resolve(data); await tick(); };
  return { client, starts, ready, errors, request, waiting, finish };
}
const tests = [], test = (name, run) => tests.push({ name, run });

test("at most two independent sections run, with summary and rows first", async () => {
  const f = fixture();
  f.request("facets", "facets"); f.request("ranking", "ranking"); f.request("rows", "rows"); f.request("summary", "summary");
  await tick(); assert.deepEqual(f.starts.map(x => x.key), ["summary", "rows"]);
  await f.finish("summary"); assert.deepEqual(f.starts.map(x => x.key), ["summary", "rows", "ranking"]);
  await f.finish("rows"); assert.equal(f.starts.at(-1).key, "facets");
  await f.finish("ranking"); await f.finish("facets"); f.client.dispose();
});

test("fast searches keep one active query per section and only the final pending term", async () => {
  const f = fixture(); f.request("summary", "a"); await tick();
  f.request("summary", "a1"); f.request("summary", "a14"); f.request("summary", "a1483");
  await tick(); assert.deepEqual(f.starts.map(x => x.key), ["a"]);
  await f.finish("a"); assert.deepEqual(f.ready, []); assert.deepEqual(f.starts.map(x => x.key), ["a", "a1483"]);
  await f.finish("a1483"); assert.deepEqual(f.ready.map(x => x.key), ["a1483"]); f.client.dispose();
});

test("a failed photo/rows section does not prevent summary or ranking results", async () => {
  const f = fixture(); f.request("rows", "rows"); f.request("summary", "summary"); f.request("ranking", "ranking"); await tick();
  f.waiting.get("rows").reject(new Error("Foto indisponível")); await tick();
  await f.finish("summary"); await f.finish("ranking");
  assert.deepEqual(f.errors.map(x => x.slot), ["rows"]); assert.deepEqual(f.ready.map(x => x.slot), ["summary", "ranking"]); f.client.dispose();
});

test("returning to an already loaded filter reuses its short-lived cache", async () => {
  const f = fixture(); f.request("summary", "a1483"); await tick(); await f.finish("a1483", { total: 38 });
  f.request("summary", "a1018"); await tick();
  f.request("summary", "a1483"); assert.equal(f.ready.at(-1).data.total, 38);
  await f.finish("a1018"); assert.equal(f.ready.at(-1).key, "a1483"); assert.equal(f.starts.length, 2); f.client.dispose();
});

test("a duplicated request uses one fetch and publishes to the latest subscriber", async () => {
  const f = fixture(); f.request("rows", "page-1"); await tick(); f.request("rows", "page-1"); await tick();
  assert.equal(f.starts.length, 1); await f.finish("page-1"); assert.equal(f.ready.length, 1); f.client.dispose();
});

test("refresh rejects an old response and refetches the same snapshot and filter", async () => {
  const f = fixture(); f.request("summary", "snapshot-1-summary"); await tick();
  f.client.invalidate(); f.request("summary", "snapshot-1-summary"); await tick();
  assert.equal(f.starts.length, 1); await f.finish("snapshot-1-summary", { old: true });
  assert.equal(f.ready.length, 0); assert.equal(f.starts.length, 2);
  await f.finish("snapshot-1-summary", { fresh: true }); assert.deepEqual(f.ready[0].data, { fresh: true });
  f.client.invalidate(); f.request("summary", "snapshot-1-summary"); await tick(); assert.equal(f.starts.length, 3);
  await f.finish("snapshot-1-summary", { refreshedAgain: true }); f.client.dispose();
});

test("cache is scoped to the mounted client, expires, and respects the entry cap", async () => {
  let now = 100;
  const f = fixture({ now: () => now, ttl: 50, maxEntries: 1 });
  f.request("rows", "one"); await tick(); await f.finish("one");
  f.request("rows", "two"); await tick(); await f.finish("two");
  f.request("rows", "one"); await tick(); assert.equal(f.starts.length, 3); await f.finish("one");
  now = 200; f.request("rows", "one"); await tick(); assert.equal(f.starts.length, 4); await f.finish("one");
  const other = fixture(); other.request("rows", "one"); await tick(); assert.equal(other.starts.length, 1); await other.finish("one");
  f.client.dispose(); other.client.dispose();
});

test("oversized responses remain usable without exceeding the cache budget", async () => {
  const f = fixture({ maxBytes: 80 }); f.request("facets", "many"); await tick(); await f.finish("many", { payload: "x".repeat(100) });
  assert.equal(f.ready.length, 1); f.request("facets", "many"); await tick(); assert.equal(f.starts.length, 2);
  await f.finish("many"); f.client.dispose();
});

test("canceling a queued section removes it without discarding other work", async () => {
  const f = fixture(); f.request("summary", "summary"); f.request("rows", "rows"); f.request("ranking", "ranking"); await tick();
  f.client.cancel("ranking"); await f.finish("summary"); await f.finish("rows");
  assert.deepEqual(f.starts.map(x => x.key), ["summary", "rows"]); f.client.dispose();
});

test("unmount aborts active fetches and ignores late success or failure", async () => {
  const f = fixture(); f.request("summary", "summary"); f.request("rows", "rows"); await tick();
  f.client.dispose(); assert.ok(f.starts.every(x => x.signal.aborted));
  f.waiting.get("summary").resolve({ total: 999 }); f.waiting.get("rows").reject(new Error("aborted")); await tick();
  assert.equal(f.ready.length, 0); assert.equal(f.errors.length, 0);
});

for (const { name, run } of tests) { await run(); console.log("PASS " + name); }
console.log(`${tests.length}/${tests.length} portfolio client queue checks passed.`);
