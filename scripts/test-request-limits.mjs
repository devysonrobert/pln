import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
function load(relative, dependencies = {}) {
  const filename = path.join(root, relative), module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new vm.Script(`(function(require,module,exports){${source}\n})`, { filename }).runInThisContext()(name => dependencies[name] ?? require(name), module, module.exports);
  return module.exports;
}
const auth = load("lib/catalog-auth.ts");
const { CatalogError, readJson, readRequestText, readMultipart, apiResult } = auth;
const encoder = new TextEncoder(), endpoint = "https://example.invalid/api/import";
let passed = 0;
async function test(name, action) { await action(); passed++; console.log(`PASS ${name}`); }
function request(body, headers = {}) { return new Request(endpoint, { method: "POST", body, headers, duplex: "half" }); }

await test("UTF-8 byte limits apply exactly, independently of string length", async () => {
  const data = JSON.stringify({ label: "Confecção 🧵" }), length = encoder.encode(data).byteLength;
  assert.equal((await readJson(request(data), { maxBytes: length })).label, "Confecção 🧵");
  await assert.rejects(readJson(request(data), { maxBytes: length - 1 }), error => error instanceof CatalogError && error.status === 413);
  await assert.rejects(readJson(request(JSON.stringify({ label: "é".repeat(1_000_000) }))), error => error.status === 413);
});
await test("oversized streamed requests stop consumption without Content-Length", async () => {
  let pulls = 0, canceled = false;
  const stream = new ReadableStream({ pull(c) { pulls++; c.enqueue(new Uint8Array(64)); if (pulls === 1000) c.close(); }, cancel() { canceled = true; } });
  await assert.rejects(readRequestText(request(stream), { maxBytes: 100 }), error => error.status === 413);
  assert.ok(canceled); assert.ok(pulls < 10, `read too many parts: ${pulls}`);
});
await test("declared size and origin are checked before reading", async () => {
  let reads = 0;
  const declared = request("{}", { "Content-Length": "5000" });
  declared.body.getReader = () => { reads++; throw new Error("must not read"); };
  await assert.rejects(readJson(declared, { maxBytes: 100 }), error => error.status === 413);
  const foreign = request("{}", { Origin: "https://other.invalid" });
  foreign.body.getReader = () => { reads++; throw new Error("must not read"); };
  await assert.rejects(readJson(foreign), error => error.status === 403);
  assert.equal(reads, 0);
});
await test("malformed JSON and non-object payloads stay validation errors", async () => {
  for (const value of ["{", "null", "[]", '"text"']) await assert.rejects(readJson(request(value)), error => error.status === 400);
});
await test("multipart bodies preserve files and enforce streamed size", async () => {
  const form = new FormData(); form.append("file", new Blob([new Uint8Array(1024)], { type: "image/png" }), "sample.png"); form.append("view", "frente");
  const valid = await readMultipart(request(form), { maxBytes: 4096 });
  assert.equal(valid.get("file").size, 1024); assert.equal(valid.get("view"), "frente");
  await assert.rejects(readMultipart(request(form), { maxBytes: 500 }), error => error instanceof CatalogError && error.status === 413);
  await assert.rejects(readMultipart(request("bad multipart", { "Content-Type": "multipart/form-data; boundary=missing" }), { maxBytes: 4096 }), error => error.status === 400);
});
await test("generic errors are traceable and never log SQL, search or client data", async () => {
  const logs = [], before = console.error; console.error = (...args) => logs.push(args);
  try {
    const result = await apiResult(async () => { throw new Error("PRIVATE_SQL parameters", { cause: new Error("SQLITE_BUSY PRIVATE_CLIENT") }); });
    const body = await result.json();
    assert.equal(result.status, 503); assert.equal(body.retryable, true);
    assert.equal(body.requestId, result.headers.get("X-PLN-Request-Id"));
    assert.match(result.headers.get("Cache-Control"), /private, no-store/);
    assert.ok(!JSON.stringify([logs, body]).includes("PRIVATE_"));
    const duplicate = await apiResult(async () => { throw new Error("wrapper", { cause: new Error("UNIQUE constraint failed: PRIVATE_TABLE") }); });
    assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).code, "duplicate_identity");
  } finally { console.error = before; }
});
await test("binary responses retain metadata and receive diagnostics", async () => {
  const response = await apiResult(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png", ETag: "test" } }));
  assert.equal(response.headers.get("Content-Type"), "image/png"); assert.equal(response.headers.get("ETag"), "test");
  assert.ok(response.headers.get("X-PLN-Request-Id")); assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
});
await test("MCP applies the same streaming limit and masks unexpected failures", async () => {
  const mcp = load("app/mcp/route.ts", {
    "@/lib/catalog-auth": auth,
    "@/lib/catalog-mcp": { mcpTools: [{ name: "test" }], callCatalogTool: async () => { throw new Error("PRIVATE_CUSTOMER and internals"); } },
    "@/lib/catalog-mcp-view": { catalogViewHtml: "", catalogViewUri: "test://catalog", siteUrl: "https://example.invalid" },
  });
  const oversized = await mcp.POST(request(JSON.stringify({ jsonrpc: "2.0", method: "initialize", padding: "é".repeat(80_000) })));
  assert.equal(oversized.status, 413);
  const response = await mcp.POST(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "test" } }), { "oai-authenticated-user-id": "test-owner" }));
  const body = await response.json(); assert.equal(body.result.isError, true); assert.ok(!JSON.stringify(body).includes("PRIVATE_"));
});
console.log(`${passed}/${passed} request limits and safe diagnostics scenarios passed.`);
