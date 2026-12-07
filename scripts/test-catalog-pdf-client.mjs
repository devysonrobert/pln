import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import ts from "typescript";

// Network and canvas are deterministic adapters here; the actual PDF renderer,
// fonts and document serialization run unchanged. Browser download is separate QA.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const modules = new Map();
function loadTs(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = specifier => {
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return nativeRequire(specifier);
    const resolved = specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
    const target = [resolved, resolved + ".ts", resolved + ".tsx", resolved + ".js"].find(value => fs.existsSync(value) && fs.statSync(value).isFile());
    if (!target) throw new Error("Missing module: " + specifier);
    return loadTs(target);
  };
  new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename }).runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}

const pngBytes = fs.readFileSync(path.join(root, "public/pln-logo-original.png"));
// Use the existing renderer's valid JPEG fixture, which remains embedded in its test.
const regression = fs.readFileSync(path.join(root, "scripts/test-catalog-pdf.mjs"), "utf8");
const jpegMatch = regression.match(/Buffer\.from\("(\/9j\/[^\"]+)"/);
assert.ok(jpegMatch, "The PDF regression image fixture must be present");
const validJpeg = Buffer.from(jpegMatch[1], "base64");
globalThis.window = { location: { origin: "https://pln-preview.test" }, setTimeout, clearTimeout };
globalThis.Image = class {
  naturalWidth = 800;
  naturalHeight = 1200;
  onload = null;
  onerror = null;
  set src(value) { if (value) setImmediate(() => this.onload?.()); }
};
globalThis.document = {
  createElement(type) {
    assert.equal(type, "canvas");
    return { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob(callback, mime) { callback(new Blob([mime === "image/png" ? pngBytes : validJpeg], { type: mime })); } };
  },
};
const { generateCatalogPdf } = loadTs("lib/catalog-pdf-client.ts");
function fixture() {
  const photos = ["front", "back"].map((id, index) => ({ id, productId: "product-1", filename: id + ".jpg", view: index ? "costas" : "frente", url: "/api/photos/" + id, size: 100 }));
  return { id: "catalog-1", revision: 3, name: "CATALOGO ANTES", client: "Cliente de teste", notes: "", itemCount: 1, coverUrl: photos[0].url, createdAt: "2026-11-10T12:00:00Z", updatedAt: "2026-11-10T12:00:00Z", items: [{ id: "product-1", reference: "0042@", name: "Peça de teste", category: "", fabric: "", colors: "", sizes: "", collection: "", notes: "", photoCount: 2, photos, coverUrl: photos[0].url, createdAt: "2026-11-10T12:00:00Z", updatedAt: "2026-11-10T12:00:00Z", variations: [{ color: "Preto", quantity: 120, notes: "" }] }] };
}

function installFetch(photoHandler) {
  const counts = new Map();
  globalThis.fetch = async (url, init) => {
    const pathname = new URL(url).pathname;
    counts.set(pathname, (counts.get(pathname) || 0) + 1);
    if (pathname.startsWith("/api/photos/")) return photoHandler(pathname, counts.get(pathname), init);
    const file = pathname.startsWith("/fonts/") ? path.join(root, "public", pathname) : path.join(root, "public/pln-logo.svg");
    return new Response(fs.readFileSync(file), { headers: { "content-type": pathname.startsWith("/fonts/") ? "font/ttf" : "image/svg+xml" } });
  };
  return counts;
}
const photoResponse = () => new Response(validJpeg, { headers: { "content-type": "image/jpeg" } });
const options = () => ({ signal: new AbortController().signal, onProgress() {} });
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("A transient 503 is retried once and does not become a missing photo", async () => {
  const counts = installFetch((url, count) => url.endsWith("front") && count === 1 ? new Response("", { status: 503 }) : photoResponse());
  const result = await generateCatalogPdf(fixture(), options());
  assert.equal(counts.get("/api/photos/front"), 2);
  assert.equal(counts.get("/api/photos/back"), 1);
  assert.equal(result.missingPhotos.length, 0);
  assert.match(Buffer.from(result.bytes.subarray(0, 5)).toString(), /%PDF-/);
});

test("A 404 is not retried and remains visible in the completed result", async () => {
  const counts = installFetch(url => url.endsWith("front") ? new Response("", { status: 404 }) : photoResponse());
  const result = await generateCatalogPdf(fixture(), options());
  assert.equal(counts.get("/api/photos/front"), 1);
  assert.deepEqual(result.missingPhotos, [{ reference: "0042@", url: "/api/photos/front" }]);
});

test("Authentication failures stop generation instead of making a partial success", async () => {
  for (const response of [new Response("", { status: 401 }), new Response("", { status: 403 }), new Response("<html>Login</html>", { headers: { "content-type": "text/html" } })]) {
    const counts = installFetch(() => response);
    await assert.rejects(generateCatalogPdf(fixture(), options()), /sessão expirou/);
    assert.equal(counts.get("/api/photos/front"), 1);
    assert.equal(counts.has("/api/photos/back"), false);
  }
});

test("The export uses the initial immutable snapshot when caller state changes", async () => {
  const catalog = fixture();
  installFetch(() => { catalog.name = "CATALOGO DEPOIS"; catalog.items[0].variations[0].quantity = 999; return photoResponse(); });
  const result = await generateCatalogPdf(catalog, options());
  const file = path.join(root, "outputs/pdf-qa/client-snapshot.pdf");
  fs.writeFileSync(file, result.bytes);
  const text = execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8" });
  assert.ok(text.includes("CATALOGO ANTES"));
  assert.ok(!text.includes("CATALOGO DEPOIS"));
  assert.ok(text.includes("120 peças"));
  assert.ok(!text.includes("999 peças"));
});

test("Removed selected photos are reported without fetching a replacement", async () => {
  const catalog = fixture();
  catalog.items[0].selectedPhotoIds = ["removed"];
  const counts = installFetch(photoResponse);
  const result = await generateCatalogPdf(catalog, options());
  assert.deepEqual(result.missingPhotos, [{ reference: "0042@", url: "/api/photos/removed" }]);
  assert.ok(![...counts.keys()].some(key => key.startsWith("/api/photos/")));
});

test("Cancellation aborts generation and does not continue loading photos", async () => {
  const controller = new AbortController();
  const counts = installFetch(() => { controller.abort(); return photoResponse(); });
  await assert.rejects(generateCatalogPdf(fixture(), { ...options(), signal: controller.signal }), error => error.name === "AbortError");
  assert.equal(counts.get("/api/photos/front"), 1);
  assert.equal(counts.has("/api/photos/back"), false);
});

test("Large image encodings are optimized with bounded quality before embedding", async () => {
  const originalDocument = globalThis.document;
  const qualities = [];
  let imageAttempts = 0;
  globalThis.document = { createElement() {
    return { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob(callback, mime, quality) {
      if (mime === "image/png") { callback(new Blob([pngBytes], { type: mime })); return; }
      imageAttempts++;
      qualities.push(quality);
      callback(new Blob([imageAttempts < 3 ? new Uint8Array(600_000) : validJpeg], { type: mime }));
    } };
  } };
  try {
    installFetch(photoResponse);
    const result = await generateCatalogPdf(fixture(), options());
    assert.ok(qualities.length >= 3);
    assert.ok(qualities.every(value => value >= .66 && value <= .86));
    assert.equal(result.missingPhotos.length, 0);
  } finally { globalThis.document = originalDocument; }
});

test("An image encoder that never completes cannot leave the operation pending forever", async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement() {
    return { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob(callback, mime) {
      if (mime === "image/png") callback(new Blob([pngBytes], { type: mime }));
    } };
  } };
  try {
    installFetch(photoResponse);
    await assert.rejects(generateCatalogPdf(fixture(), { ...options(), timeouts: { totalMs: 1000, imageMs: 1000 } }), error => error.name === "TimeoutError");
  } finally { globalThis.document = originalDocument; }
});

let failed = 0;
for (const { name, fn } of tests) {
  try { await fn(); console.log("PASS " + name); }
  catch (error) { failed++; console.error("FAIL " + name); console.error(error); }
}
console.log(`${tests.length - failed}/${tests.length} PDF client tests passed.`);
if (failed) process.exitCode = 1;
