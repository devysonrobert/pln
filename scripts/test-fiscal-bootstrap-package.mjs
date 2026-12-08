import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { unzipSync } from "fflate";
import ts from "typescript";
import { readPublicBootstrapFiles } from "../services/sefaz-bridge/scripts/package-bootstrap.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url);
// The package is compared with the real bridge build, which is not committed (services/sefaz-bridge/lib is ignored).
if (!fs.existsSync(path.join(root, "services/sefaz-bridge/lib/index.cjs"))) {
  console.error("Build the fiscal bridge first: cd services/sefaz-bridge && npm ci && npm run build");
  process.exit(1);
}
const pair = generateKeyPairSync("rsa", { modulusLength: 3072 });
const publicPem = pair.publicKey.export({ type: "spki", format: "pem" });
const fingerprint = createHash("sha256").update(pair.publicKey.export({ type: "spki", format: "der" })).digest("hex");
const SITE_ID = "appgprj_6af209a2f3d48191b9c98a6be196e4ae", ownerScope = "b2".repeat(32);
const expectedNames = ["lib/index.cjs", "package.json", "package-lock.json", "activation.mjs", "bootstrap.mjs", "preparar.sh", "firebase.json", "INSTRUCOES.txt", "provisionamento-public.pem", "manifest.json"];
const prefix = "pln-sefaz-bootstrap/";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function loader(overrides = {}) {
  const cache = new Map();
  const load = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    if (filename.endsWith(".json")) return JSON.parse(fs.readFileSync(filename, "utf8"));
    const module = { exports: {} }; cache.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const localRequire = name => {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name.endsWith(".json") ? name : `${name}.ts`));
      if (name.startsWith("@/")) return load(path.resolve(root, `${name.slice(2)}.ts`));
      return requireNative(name);
    };
    new vm.Script(`(function(require,module,exports){\n${code}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports);
    return module.exports;
  };
  return load;
}
const load = loader(), { buildFiscalBootstrapPackage } = load(path.join(root, "lib/fiscal-bootstrap-package.ts"));
const { CatalogError } = load(path.join(root, "lib/catalog-auth.ts"));

test("generated public assets match the actual built bundle, lockfile and fixed source allowlist", async () => {
  const source = await readPublicBootstrapFiles();
  const generated = JSON.parse(fs.readFileSync(path.join(root, "lib/generated/fiscal-bootstrap-assets.json"), "utf8"));
  assert.equal(generated.sourceCommit, null); assert.equal(generated.siteId, SITE_ID);
  assert.deepEqual(generated.files.map(file => file.path), expectedNames.slice(0, 8));
  for (const [index, file] of source.entries()) {
    assert.equal(generated.files[index].path, file.name);
    assert.deepEqual(Buffer.from(generated.files[index].contentBase64, "base64"), file.bytes, `Regenerate assets after changing ${file.name}`);
    assert.equal(generated.files[index].sha256, digest(file.bytes));
  }
});

test("downloadable ZIP contains only public files with matching hashes and an owner-bound manifest", async () => {
  const archive = await buildFiscalBootstrapPackage(publicPem, fingerprint, ownerScope, SITE_ID), files = unzipSync(archive.bytes);
  assert.equal(archive.filename, "pln-sefaz-bootstrap.zip"); assert.equal(archive.sha256, digest(archive.bytes));
  assert.deepEqual(Object.keys(files).sort(), expectedNames.map(name => prefix + name).sort());
  const manifest = JSON.parse(Buffer.from(files[prefix + "manifest.json"]).toString());
  assert.equal(manifest.sourceCommit, null); assert.equal(manifest.ownerScope, ownerScope); assert.equal(manifest.siteId, SITE_ID);
  assert.equal(manifest.projectId, "pln-erp---sp"); assert.equal(manifest.publicKeyFingerprintSha256, fingerprint);
  assert.equal(manifest.files.length, 9);
  for (const file of manifest.files) assert.equal(digest(files[prefix + file.path]), file.sha256, file.path);
  assert.equal(Buffer.from(files[prefix + "provisionamento-public.pem"]).toString(), publicPem);
  assert(!Object.keys(files).some(name => /(?:^|\/)\.env|\.pfx$|\.p12$|private|credentials|service-account/i.test(name)));
  for (const bytes of Object.values(files)) assert(!/-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/.test(Buffer.from(bytes).toString()));
  const instructions = Buffer.from(files[prefix + "INSTRUCOES.txt"]).toString();
  assert(instructions.includes("Importar ativação")); assert(!instructions.includes("anexe à conversa"));
  const firebase = JSON.parse(Buffer.from(files[prefix + "firebase.json"]).toString());
  assert.equal(firebase.functions.length, 1); assert.equal(firebase.functions[0].codebase, "pln-sefaz-bridge");
  assert(!("firestore" in firebase)); assert(firebase.functions[0].ignore.includes("provisionamento-public.pem"));
});

test("the actual packaged activation script produces v2 bound to the same owner and public key", async () => {
  const archive = await buildFiscalBootstrapPackage(publicPem, fingerprint, ownerScope, SITE_ID), files = unzipSync(archive.bytes);
  const script = await import(`data:text/javascript;base64,${Buffer.from(files[prefix + "activation.mjs"]).toString("base64")}`);
  const syntheticBridgeKey = Buffer.from(Buffer.alloc(32, 37).toString("base64"));
  const envelope = script.sealActivation(syntheticBridgeKey, publicPem, "1", undefined, ownerScope);
  assert.equal(envelope.schema, "pln-fiscal-bootstrap-v2"); assert.equal(envelope.siteId, SITE_ID); assert.equal(envelope.ownerScope, ownerScope);
  assert.equal(envelope.publicKeyFingerprintSha256, fingerprint);
  assert(!JSON.stringify(envelope).includes(syntheticBridgeKey.toString()));
  assert.throws(() => script.sealActivation(syntheticBridgeKey, publicPem, "1"));
  syntheticBridgeKey.fill(0);
});

test("recipient, owner and site validation rejects wrong or weak material without exposing it", async () => {
  const weak = generateKeyPairSync("rsa", { modulusLength: 2048 }), weakPem = weak.publicKey.export({ type: "spki", format: "pem" });
  const weakFingerprint = digest(weak.publicKey.export({ type: "spki", format: "der" }));
  for (const args of [[publicPem, "a".repeat(64), ownerScope, SITE_ID], [publicPem, fingerprint, "owner", SITE_ID], [publicPem, fingerprint, ownerScope, "other-site"], [weakPem, weakFingerprint, ownerScope, SITE_ID], [pair.privateKey.export({ type: "pkcs8", format: "pem" }), fingerprint, ownerScope, SITE_ID]]) {
    await assert.rejects(() => buildFiscalBootstrapPackage(...args), error => error.status === 503 && !error.message.includes("PRIVATE KEY"));
  }
});

test("same public inputs are reproducible and another owner gets a distinct context", async () => {
  const one = await buildFiscalBootstrapPackage(publicPem, fingerprint, ownerScope, SITE_ID), two = await buildFiscalBootstrapPackage(publicPem, fingerprint, ownerScope, SITE_ID), other = await buildFiscalBootstrapPackage(publicPem, fingerprint, "c3".repeat(32), SITE_ID);
  assert.equal(one.sha256, two.sha256); assert.notEqual(one.sha256, other.sha256);
});

test("package route authorizes before building and sends only a private no-store ZIP", async () => {
  let builds = 0, authorizations = 0;
  const mockRecipient = async (owner, companyId) => {
    authorizations++;
    if (owner !== "synthetic-owner" || companyId !== "synthetic-company") throw new CatalogError("Empresa não encontrada.", 404);
    return { publicKeyPem: publicPem, publicKeyFingerprintSha256: fingerprint, ownerScope, siteId: SITE_ID };
  };
  const route = loader({
    "@/lib/catalog-auth": load(path.join(root, "lib/catalog-auth.ts")),
    "@/lib/fiscal-activation-store": { getFiscalActivationPublicRecipient: mockRecipient },
    "@/lib/fiscal-bootstrap-package": { buildFiscalBootstrapPackage: async (...args) => { builds++; return buildFiscalBootstrapPackage(...args); } },
  })(path.join(root, "app/api/fiscal/activation/package/route.ts"));
  const base = "https://example.test/api/fiscal/activation/package?companyId=synthetic-company";
  assert.equal((await route.GET(new Request(base))).status, 401); assert.equal(authorizations, 0); assert.equal(builds, 0);
  const headers = { "oai-authenticated-user-id": "synthetic-owner" };
  assert.equal((await route.GET(new Request(`${base}&companyId=other`, { headers }))).status, 400); assert.equal(authorizations, 0);
  assert.equal((await route.GET(new Request(base.replace("synthetic-company", "other-company"), { headers }))).status, 404); assert.equal(builds, 0);
  const response = await route.GET(new Request(base, { headers }));
  assert.equal(response.status, 200); assert.equal(builds, 1);
  assert.equal(response.headers.get("content-type"), "application/zip"); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert(response.headers.get("content-disposition").includes("pln-sefaz-bootstrap.zip"));
  const bytes = new Uint8Array(await response.arrayBuffer()); assert.equal(digest(bytes), response.headers.get("X-PLN-Package-SHA256"));
});
