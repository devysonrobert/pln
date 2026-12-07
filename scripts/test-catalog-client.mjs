import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const filename = path.join(root, "lib/catalog-client.ts");
const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function fixture(fetch) {
  const durations = [], timers = new Set(), module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, fetch, Headers, FormData, AbortController, DOMException, Error,
    setTimeout: (callback, duration) => { durations.push(duration); const id = setTimeout(() => { timers.delete(id); callback(); }, 25); timers.add(id); return id; },
    clearTimeout: id => { clearTimeout(id); timers.delete(id); },
  });
  new vm.Script(source, { filename }).runInContext(context);
  return { api: module.exports.api, durations, timers };
}
const tests = [], test = (name, run) => tests.push({ name, run });
const never = () => new Promise(() => {});

test("a caller's signal keeps a deadline until a stalled response body settles", async () => {
  let signal;
  const f = fixture(async (_url, init) => { signal = init.signal; return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: never }; });
  const caller = new AbortController();
  await assert.rejects(f.api("/api/colors", { signal: caller.signal }), /demorou mais/);
  assert.notEqual(signal, caller.signal); assert.equal(signal.aborted, true); assert.equal(caller.signal.aborted, false);
  assert.deepEqual(f.durations, [30_000]); assert.equal(f.timers.size, 0);
});

test("stalled headers are bounded and a request is never automatically retried", async () => {
  let calls = 0;
  const f = fixture(() => { calls++; return never(); });
  await assert.rejects(f.api("/api/import", { method: "POST", body: "{}" }), /demorou mais/);
  assert.equal(calls, 1); assert.equal(f.timers.size, 0);
});

test("explicit cancellation stays AbortError and an already canceled request never starts", async () => {
  let calls = 0;
  const f = fixture(() => { calls++; return never(); });
  const caller = new AbortController();
  const pending = f.api("/api/products", { signal: caller.signal }); caller.abort();
  await assert.rejects(pending, { name: "AbortError" }); assert.equal(calls, 1);
  await assert.rejects(f.api("/api/products", { signal: caller.signal }), { name: "AbortError" });
  assert.equal(calls, 1); assert.equal(f.timers.size, 0);
});

test("successful JSON preserves payloads and removes cancellation listeners", async () => {
  let signal, initSeen;
  const f = fixture(async (_url, init) => { signal = init.signal; initSeen = init; return Response.json({ rows: [1, 2], total: 2 }); });
  const caller = new AbortController();
  assert.deepEqual(await f.api("/api/products", { signal: caller.signal, method: "POST", body: "{}" }), { rows: [1, 2], total: 2 });
  caller.abort(); assert.equal(signal.aborted, false); assert.equal(f.timers.size, 0);
  assert.equal(initSeen.headers.get("content-type"), "application/json"); assert.equal(initSeen.credentials, "same-origin"); assert.equal(initSeen.cache, "no-store");
});

test("a login page or invalid JSON cannot become a false successful empty result", async () => {
  const html = fixture(async () => new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }));
  await assert.rejects(html.api("/api/colors"), /servidor não retornou os dados esperados/);
  const broken = fixture(async () => new Response('{"rows":', { headers: { "content-type": "application/json" } }));
  await assert.rejects(broken.api("/api/products"), /incompleta ou inválida/);
  assert.equal(html.timers.size, 0); assert.equal(broken.timers.size, 0);
});

test("HTTP errors retain actionable server messages and do not retry a mutation", async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; return Response.json({ error: "Revisão alterada. Atualize os dados." }, { status: 409 }); });
  await assert.rejects(f.api("/api/catalogs/1", { method: "PATCH", body: "{}" }), /Revisão alterada/); assert.equal(calls, 1);
  const auth = fixture(async () => new Response("Sign in", { status: 401, headers: { "content-type": "text/html" } }));
  await assert.rejects(auth.api("/api/products"), /Entre com sua conta ChatGPT/);
  const unavailable = fixture(async () => new Response("Unavailable", { status: 503 }));
  await assert.rejects(unavailable.api("/api/products"), /Não foi possível concluir/);
});

test("file upload keeps its longer timeout and its generated multipart boundary", async () => {
  let headers;
  const f = fixture(async (_url, init) => { headers = init.headers; return Response.json({ added: true }); });
  const form = new FormData(); form.set("view", "frente");
  await f.api("/api/products/1/photos", { method: "POST", body: form });
  assert.deepEqual(f.durations, [120_000]); assert.equal(headers.has("content-type"), false); assert.equal(f.timers.size, 0);
  const empty = fixture(async () => new Response(null, { status: 204 }));
  assert.equal(await empty.api("/api/empty"), undefined);
});

for (const { name, run } of tests) { await run(); console.log(`PASS ${name}`); }
console.log(`${tests.length} transport regression tests passed.`);
