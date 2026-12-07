import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createCipheriv, createHash, constants, generateKeyPairSync, publicEncrypt, randomBytes } from "node:crypto";
import ts from "typescript";
import { activationHeader, sealActivation } from "../services/sefaz-bridge/scripts/bootstrap/activation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), native = createRequire(import.meta.url);
export const SYNTHETIC_ACTIVATION_OWNER = "synthetic-activation-owner";
const siteId = "appgprj_6af209a2f3d48191b9c98a6be196e4ae";
export const syntheticOwnerScope = owner => createHash("sha256").update(JSON.stringify(["PLN-FISCAL-ACTIVATION", siteId, owner])).digest("hex");
let pair;
export function createActivationFixture(owner = SYNTHETIC_ACTIVATION_OWNER) {
  pair ??= generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const key = randomBytes(32).toString("base64"), vaultKey = randomBytes(32).toString("base64"), ownerScope = syntheticOwnerScope(owner);
  const envelope = sealActivation(Buffer.from(key, "ascii"), pair.publicKey, "7", "2026-11-27T12:00:00.000Z", ownerScope);
  return { owner, ownerScope, key, vaultKey, envelope, publicPem: pair.publicKey, privatePem: pair.privateKey,
    reseal: (version = "7", bridgeKey = key, scope = ownerScope) => sealActivation(Buffer.from(bridgeKey, "ascii"), pair.publicKey, version, "2026-11-27T12:00:00.000Z", scope) };
}
export function loadActivationModules(environment = {}, cryptoApi = globalThis.crypto) {
  const modules = new Map();
  const load = relative => {
    const filename = path.resolve(root, relative); if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const require = name => {
      if (name === "cloudflare:workers") return { env: environment };
      if (!name.startsWith(".") && !name.startsWith("@/")) return native(name);
      const target = name.startsWith("@/") ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      return load([target, `${target}.ts`].find(file => fs.existsSync(file) && fs.statSync(file).isFile()));
    };
    new vm.Script(`(function(require,module,exports,crypto){\n${code}\n})`, { filename }).runInThisContext()(require, module, module.exports, cryptoApi);
    return module.exports;
  };
  return { load, crypto: load("lib/fiscal-activation-crypto.ts"), types: load("lib/fiscal-activation-types.ts") };
}
// Keep custom negative fixtures independent of the production seal helper.
function craftedEnvelope(fixture, options = {}) {
  const metadata = options.metadata ?? fixture.envelope;
  const h = activationHeader(metadata.publicKeyFingerprintSha256, metadata.secretVersion, metadata.createdAt, metadata.ownerScope);
  const aad = Buffer.from(JSON.stringify(h)), key = randomBytes(32), iv = randomBytes(12);
  const plaintext = Buffer.from(options.plain ?? JSON.stringify({ ...h, bridgeKeyBase64: fixture.key }));
  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv); cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { ...h, encryption: { algorithm: "AES-256-GCM", keyWrapping: "RSA-OAEP-SHA256", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), wrappedKey: publicEncrypt({ key: fixture.publicPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256", oaepLabel: options.label ?? aad }, key).toString("base64"), ciphertext: ciphertext.toString("base64") } };
  } finally { key.fill(0); plaintext.fill(0); }
}
export async function runActivationCryptoTests() {
  const fixture = createActivationFixture(), { crypto: p } = loadActivationModules();
  const recipient = await p.loadFiscalActivationRecipient(fixture.privatePem, fixture.publicPem);
  const open = (envelope = fixture.envelope, scope = fixture.ownerScope, vault = fixture.vaultKey) => p.openFiscalActivation(envelope, recipient, scope, vault);
  const reject = run => assert.rejects(run, error => error.status === 400);
  let count = 0;
  const test = async (name, run) => { await run(); count++; console.log(`OK ${name}`); };
  await test("Node bootstrap v2 opens through WebCrypto with canonical AAD and durable recipient", async () => {
    const opened = await open(); assert.equal(opened.key, fixture.key); assert.deepEqual(opened.envelope, fixture.envelope);
    assert.equal(recipient.publicKeyPem, fixture.publicPem); assert.equal(recipient.publicKeyFingerprintSha256, fixture.envelope.publicKeyFingerprintSha256);
    assert.equal(await p.fiscalActivationOwnerScope(fixture.owner), fixture.ownerScope);
    assert.ok(!JSON.stringify(fixture.envelope).includes(fixture.key));
  });
  await test("owner/site/project/function/URL/schema context cannot be transferred or changed", async () => {
    await reject(() => open(fixture.envelope, syntheticOwnerScope("another-owner")));
    for (const patch of [{ siteId: "another-site" }, { ownerScope: syntheticOwnerScope("another-owner") }, { projectId: "another-project" }, { region: "us-central1" }, { functionName: "authorizeInvoice" }, { expectedUrl: fixture.envelope.expectedUrl + "?target=evil" }, { schema: "pln-fiscal-bootstrap-v1" }, { secretName: "PLN_FISCAL_VAULT_KEY_V1" }]) await reject(() => open({ ...fixture.envelope, ...patch }));
  });
  await test("AAD, OAEP label, authentication tag and ciphertext are all mandatory", async () => {
    await reject(() => open({ ...fixture.envelope, createdAt: "2026-11-27T12:00:01.000Z" }));
    await reject(() => open({ ...fixture.envelope, secretVersion: "8" }));
    await reject(() => open(craftedEnvelope(fixture, { label: Buffer.from("wrong label") })));
    for (const field of ["iv", "tag", "wrappedKey", "ciphertext"]) {
      const bytes = Buffer.from(fixture.envelope.encryption[field], "base64"); bytes[0] ^= 1;
      await reject(() => open({ ...fixture.envelope, encryption: { ...fixture.envelope.encryption, [field]: bytes.toString("base64") } }));
    }
  });
  await test("plaintext must repeat the exact authenticated header and contain only one bridge key", async () => {
    const h = activationHeader(fixture.envelope.publicKeyFingerprintSha256, "7", fixture.envelope.createdAt, fixture.ownerScope);
    for (const plain of [JSON.stringify({ ...h, region: "us-central1", bridgeKeyBase64: fixture.key }), JSON.stringify({ ...h, bridgeKeyBase64: fixture.key, extra: true }), JSON.stringify({ ...h, bridgeKeyBase64: fixture.key }).replace('"bridgeKeyBase64":', '"bridgeKeyBase64":"ignored","bridgeKeyBase64":')]) await reject(() => open(craftedEnvelope(fixture, { plain })));
    await reject(() => open(fixture.reseal("7", fixture.vaultKey)));
  });
  await test("JSON preflight rejects duplicate and escaped keys before parsing, arrays, invalid numbers and trailing data", async () => {
    const raw = JSON.stringify(fixture.envelope);
    for (const text of [raw.replace('"schema":', '"schema":"ignored","schema":'), raw.replace('"schema":', '"sch\\u0065ma":"ignored","schema":'), raw.replace('"iv":', '"iv":"ignored","iv":'), raw + "{}", "[]", '{"n":1e999}', '{"__proto__":{}}', '{"x":{"x":{"x":{"x":{"x":{"x":{}}}}}}}']) assert.throws(() => p.parseFiscalActivationJson(text), error => error.status === 400);
    assert.throws(() => p.parseFiscalActivationJson(" ".repeat(8193)), error => error.status === 400);
    const shuffled = Object.fromEntries(Object.entries(fixture.envelope).reverse()); assert.equal((await open(shuffled)).key, fixture.key);
  });
  await test("strict base64, RSA block length and envelope sizes reject ambiguous binary values", async () => {
    for (const [field, value] of [["iv", ""], ["iv", fixture.envelope.encryption.iv + "\n"], ["tag", Buffer.alloc(15).toString("base64")], ["wrappedKey", Buffer.alloc(383).toString("base64")], ["wrappedKey", Buffer.alloc(385).toString("base64")], ["ciphertext", Buffer.alloc(2049).toString("base64")]]) await reject(() => open({ ...fixture.envelope, encryption: { ...fixture.envelope.encryption, [field]: value } }));
    for (const key of ["", fixture.key + "\n", fixture.key.slice(0, -1), Buffer.alloc(31).toString("base64")]) assert.equal(p.isFiscalBridgeKey(key), false);
  });
  await test("wrong or incomplete recipient fails closed without returning private material", async () => {
    await assert.rejects(() => p.loadFiscalActivationRecipient(undefined, fixture.publicPem), error => error.status === 503);
    const other = generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    await assert.rejects(() => p.loadFiscalActivationRecipient(other.privateKey, fixture.publicPem), error => error.status === 503);
    const wrong = await p.loadFiscalActivationRecipient(other.privateKey, other.publicKey);
    await reject(() => p.openFiscalActivation(fixture.envelope, wrong, fixture.ownerScope));
    assert.equal(recipient.privateKey.extractable, false);
  });
  console.log(`${count}/${count} activation crypto scenarios passed (synthetic keys only).`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runActivationCryptoTests();
