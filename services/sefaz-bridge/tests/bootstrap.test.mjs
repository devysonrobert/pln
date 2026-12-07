import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, randomBytes, privateDecrypt, createDecipheriv, constants } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { sealActivation, activationHeader, EXPECTED_URL, PROJECT_ID, validateBridgeKey } from "../scripts/bootstrap/activation.mjs";
import { execute, assertDatabase, secretVersionNumber, readSecretVersion, assertRuntimeProjectBindings, verifyDeployment } from "../scripts/bootstrap/bootstrap.mjs";
import { zipFiles } from "../scripts/package-bootstrap.mjs";

const pair = generateKeyPairSync("rsa", { modulusLength: 3072 });
const publicPem = pair.publicKey.export({ type: "spki", format: "pem" });
const ownerScope = "a1".repeat(32);

function open(envelope, override = {}) {
  const value = { ...envelope, ...override };
  const header = activationHeader(value.publicKeyFingerprintSha256, value.secretVersion, value.createdAt, value.ownerScope);
  Object.assign(header, Object.fromEntries(Object.keys(override).filter(key => key in header).map(key => [key, override[key]])));
  const aad = Buffer.from(JSON.stringify(header));
  const key = privateDecrypt({ key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256", oaepLabel: aad }, Buffer.from(value.encryption.wrappedKey, "base64"));
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.encryption.iv, "base64"));
    decipher.setAAD(aad); decipher.setAuthTag(Buffer.from(value.encryption.tag, "base64"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.encryption.ciphertext, "base64")), decipher.final()]).toString());
  } finally { key.fill(0); }
}

test("activation envelope roundtrips only with the recipient key and binds deployment metadata", () => {
  const raw = Buffer.from(randomBytes(32).toString("base64")), envelope = sealActivation(raw, publicPem, "7", undefined, ownerScope);
  const serialized = JSON.stringify(envelope);
  assert(!serialized.includes(raw.toString())); assert(!serialized.includes("PRIVATE KEY"));
  const payload = open(envelope);
  assert.equal(payload.bridgeKeyBase64, raw.toString()); assert.equal(payload.projectId, PROJECT_ID); assert.equal(payload.expectedUrl, EXPECTED_URL); assert.equal(payload.secretVersion, "7");
  assert.equal(payload.schema, "pln-fiscal-bootstrap-v2"); assert.equal(payload.ownerScope, ownerScope);
  for (const changed of [{ secretVersion: "8" }, { projectId: "other-project" }, { expectedUrl: "https://example.invalid" }, { ownerScope: "b2".repeat(32) }, { siteId: "other-site" }]) assert.throws(() => open(envelope, changed));
  const tampered = structuredClone(envelope); const cipher = Buffer.from(tampered.encryption.ciphertext, "base64"); cipher[0] ^= 1; tampered.encryption.ciphertext = cipher.toString("base64"); assert.throws(() => open(tampered));
  raw.fill(0);
});

test("an existing key is resealed unchanged with fresh randomized ciphertext", () => {
  const raw = Buffer.from(randomBytes(32).toString("base64")), one = sealActivation(raw, publicPem, "1", undefined, ownerScope), two = sealActivation(raw, publicPem, "1", undefined, ownerScope);
  assert.notEqual(one.encryption.ciphertext, two.encryption.ciphertext); assert.notEqual(one.encryption.wrappedKey, two.encryption.wrappedKey);
  assert.equal(open(one).bridgeKeyBase64, open(two).bridgeKeyBase64); raw.fill(0);
});

test("invalid key material and mismatched database are rejected", () => {
  for (const raw of [Buffer.alloc(0), Buffer.from("secret"), Buffer.from(`${randomBytes(32).toString("base64")}\n`)]) assert.throws(() => validateBridgeKey(raw));
  const database = { name: `projects/${PROJECT_ID}/databases/(default)`, locationId: "southamerica-east1", type: "FIRESTORE_NATIVE", databaseEdition: "STANDARD" };
  assert.doesNotThrow(() => assertDatabase(database));
  for (const extra of [{ locationId: "us-central1" }, { type: "DATASTORE_MODE" }, { databaseEdition: "ENTERPRISE" }, { name: "projects/other/databases/(default)" }]) assert.throws(() => assertDatabase({ ...database, ...extra }));
  assert.equal(secretVersionNumber({ name: `projects/123/secrets/PLN_FISCAL_BRIDGE_KEY_V1/versions/2`, state: "ENABLED" }), "2");
  assert.throws(() => secretVersionNumber({ name: `projects/123/secrets/PLN_FISCAL_BRIDGE_KEY_V1/versions/2`, state: "DISABLED" }));
});

test("subprocesses never use shell expansion or expose secret stdout/stderr on failure", () => {
  const secret = "DO-NOT-DISCLOSE-SYNTHETIC-SECRET";
  let invocation;
  const runner = (command, args, options) => { invocation = { command, args, options }; return { status: 1, stdout: Buffer.from(secret), stderr: Buffer.from(`PERMISSION_DENIED ${secret}`) }; };
  assert.throws(() => execute("gcloud", ["secrets", "versions", "access", "1"], { input: Buffer.from(secret), runner }), error => error.message.includes("PERMISSION_DENIED") && !error.message.includes(secret));
  assert.equal(invocation.options.shell, false); assert(!invocation.args.includes(secret)); assert.equal(invocation.options.env.DEBUG, undefined);
  assert.throws(() => execute("gcloud", ["secrets", "describe", "NAME"], { allowNotFound: true, runner }), /PERMISSION_DENIED/);
  assert.equal(execute("gcloud", ["secrets", "describe", "NAME"], { allowNotFound: true, runner: () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from("NOT_FOUND") }) }), null);
});

test("ZIP uses only explicitly supplied entries and preserves their bytes", () => {
  const files = [{ name: "preparar.sh", bytes: Buffer.from("#!/bin/bash\ntrue\n"), executable: true }, { name: "lib/index.cjs", bytes: Buffer.from("exports.test = 1;\n") }];
  const zip = zipFiles(files); let at = 0; const names = [];
  while (zip.readUInt32LE(at) === 0x04034b50) {
    const compressedSize = zip.readUInt32LE(at + 18), nameLength = zip.readUInt16LE(at + 26), extraLength = zip.readUInt16LE(at + 28);
    const name = zip.subarray(at + 30, at + 30 + nameLength).toString(); names.push(name);
    const start = at + 30 + nameLength + extraLength, decoded = inflateRawSync(zip.subarray(start, start + compressedSize));
    assert.deepEqual(decoded, files[names.length - 1].bytes); at = start + compressedSize;
  }
  assert.deepEqual(names, ["pln-sefaz-bootstrap/preparar.sh", "pln-sefaz-bootstrap/lib/index.cjs"]);
  assert.equal(zip.readUInt32LE(at), 0x02014b50); assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
});

test("successful mutations may have empty stdout; metadata reads still require JSON", () => {
  const runner = () => ({ status: 0, stdout: Buffer.alloc(0), stderr: Buffer.from("Operation finished successfully.") });
  assert.deepEqual(execute("gcloud", ["services", "enable", "firestore.googleapis.com"], { runner }), Buffer.alloc(0));
  assert.throws(() => execute("gcloud", ["firestore", "databases", "describe", "--database=(default)"], { runner, json: true }), /Resposta.*não reconhecida/);
});

test("secret access decodes the official payload.data format in memory without terminal newlines", () => {
  const raw = Buffer.from(randomBytes(32).toString("base64"));
  const read = readSecretVersion("1", (_command, args, options) => {
    assert(args.includes("--format=get(payload.data)")); assert.equal(options.env.CLOUDSDK_CORE_DISABLE_FILE_LOGGING, "true");
    return { status: 0, stdout: Buffer.from(`${raw.toString("base64")}\n`), stderr: Buffer.alloc(0) };
  });
  assert.deepEqual(read, raw); validateBridgeKey(read); raw.fill(0); read.fill(0);
});

test("preexisting broad or differently scoped runtime grants cannot be hidden by adding a narrow grant", () => {
  const base = { role: "roles/datastore.user", members: [`serviceAccount:pln-sefaz-runtime@${PROJECT_ID}.iam.gserviceaccount.com`], condition: { title: "pln-sefaz-default-db", expression: `resource.name=="projects/${PROJECT_ID}/databases/(default)"` } };
  assert.doesNotThrow(() => assertRuntimeProjectBindings({ bindings: [base] }));
  assert.doesNotThrow(() => assertRuntimeProjectBindings({ bindings: [] }));
  for (const binding of [{ ...base, condition: undefined }, { ...base, role: "roles/datastore.owner" }, { ...base, role: "roles/editor" }, { ...base, condition: { ...base.condition, expression: "true" } }]) assert.throws(() => assertRuntimeProjectBindings({ bindings: [base, binding] }));
});

test("only the pinned CLI cleanup diagnostic can proceed to independent deployment verification", () => {
  const diagnostic = "Functions successfully deployed but could not set up cleanup policy in location southamerica-east1. Pass the --force option to automatically set up a cleanup policy or run 'firebase functions:artifacts:setpolicy' to manually set up a cleanup policy.";
  const runner = () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from(diagnostic) });
  assert.deepEqual(execute("npx", ["firebase-tools@15.37.0", "deploy"], { runner, allowCleanupPending: true }), { cleanupPending: true });
  assert.throws(() => execute("npx", ["firebase-tools@15.37.0", "deploy"], { runner }));
  assert.throws(() => execute("npx", ["firebase-tools@15.37.0", "deploy"], { allowCleanupPending: true, runner: () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from(`Functions deploy had errors\n${diagnostic}`) }) }));
  assert.throws(() => execute("npx", ["firebase-tools@15.37.0", "deploy"], { allowCleanupPending: true, runner: () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from("PERMISSION_DENIED") }) }));
});

test("activation requires deployed bundle identity, exact secret and bounded runtime settings", () => {
  const hash = "a".repeat(64), service = { serviceAccountEmail: `pln-sefaz-runtime@${PROJECT_ID}.iam.gserviceaccount.com`, environmentVariables: { PLN_FISCAL_BOOTSTRAP_BUNDLE_SHA256: hash }, maxInstanceCount: 2, minInstanceCount: 0, availableMemory: "512Mi", availableCpu: "1", timeoutSeconds: 60, maxInstanceRequestConcurrency: 4, secretEnvironmentVariables: [{ key: "PLN_FISCAL_BRIDGE_KEY_V1", secret: "PLN_FISCAL_BRIDGE_KEY_V1", version: "1" }] };
  const deployed = { state: "ACTIVE", environment: "GEN_2", buildConfig: { runtime: "nodejs22" }, serviceConfig: service };
  assert.doesNotThrow(() => verifyDeployment(deployed, "1", hash));
  assert.throws(() => verifyDeployment(deployed, "2", hash)); assert.throws(() => verifyDeployment(deployed, "1", "b".repeat(64)));
  for (const change of [{ maxInstanceCount: 3 }, { minInstanceCount: 1 }, { timeoutSeconds: 90 }, { availableMemory: "1Gi" }, { availableCpu: "2" }, { maxInstanceRequestConcurrency: 80 }]) assert.throws(() => verifyDeployment({ ...deployed, serviceConfig: { ...service, ...change } }, "1", hash));
});
