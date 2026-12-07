import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, randomBytes, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import forge from "node-forge";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireNative = createRequire(import.meta.url);
const NOW = new Date("2026-11-27T12:00:00Z");
export const SYNTHETIC_CERTIFICATE_CNPJ = "11222333000181";
const keyCache = new Map();
function keyPair(bits = 2048, keyName = "default") {
  const cacheId = `${bits}:${keyName}`;
  if (!keyCache.has(cacheId)) {
    const pair = generateKeyPairSync("rsa", { modulusLength: bits, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    keyCache.set(cacheId, { privateKey: forge.pki.privateKeyFromPem(pair.privateKey), publicKey: forge.pki.publicKeyFromPem(pair.publicKey) });
  }
  return keyCache.get(cacheId);
}
const node = (type, value, constructed = false, tagClass = 0) => forge.asn1.create(tagClass, type, constructed, value);
const seq = values => node(16, values, true);
const explicit = value => node(0, [value], true, 128);
const oid = value => node(6, forge.asn1.oidToDer(value).getBytes());
const integer = value => node(2, forge.asn1.integerToDer(value).getBytes());
const serialize = value => Uint8Array.from(Buffer.from(forge.asn1.toDer(value).getBytes(), "binary"));
const parse = value => forge.asn1.fromDer(Buffer.from(value).toString("binary"), { strict: true, decodeBitStrings: false, maxDepth: 32 });

/** Public helper for local workerd tests. Synthetic/self-signed; never a trusted ICP-Brasil credential. */
export function createSyntheticPkcs12Fixture(options = {}) {
  const password = options.password ?? " senha sintetica 123 ";
  const cnpj = options.cnpj ?? SYNTHETIC_CERTIFICATE_CNPJ;
  const pair = keyPair(options.bits ?? 2048, options.keyName ?? "default");
  const certPair = options.mismatchKey ? keyPair(2048, "mismatch") : pair;
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = certPair.publicKey;
  certificate.serialNumber = "0123456789abcdef";
  certificate.validity.notBefore = options.notBefore ?? new Date("2026-01-01T00:00:00Z");
  certificate.validity.notAfter = options.notAfter ?? new Date("2027-12-31T23:59:59Z");
  certificate.setSubject([{ name: "commonName", value: "EMPRESA SINTÉTICA DE TESTES", valueTagClass: forge.asn1.Type.UTF8 }, { name: "countryName", value: "BR" }]);
  certificate.setIssuer([{ name: "commonName", value: "AUTORIDADE LOCAL FICTÍCIA — SEM CONFIANÇA ICP", valueTagClass: forge.asn1.Type.UTF8 }]);
  const otherName = node(0, [oid("2.16.76.1.3.3"), explicit(node(options.cnpjStringType ?? 4, cnpj))], true, 128);
  const extensions = [{ name: "basicConstraints", cA: Boolean(options.ca), critical: true }];
  if (!options.missingUsage) extensions.push({ name: "keyUsage", digitalSignature: options.signing !== false, keyEncipherment: true, critical: true });
  if (!options.missingCnpj) extensions.push({ id: "2.5.29.17", value: forge.asn1.toDer(seq(options.duplicateCnpj ? [otherName, otherName] : [otherName])).getBytes() });
  certificate.setExtensions(extensions);
  certificate.sign(certPair.privateKey, forge.md.sha256.create());
  const certificateDer = serialize(forge.pki.certificateToAsn1(certificate));
  const pbePassword = (options.algorithm ?? "aes256").startsWith("aes") ? forge.util.encodeUtf8(password) : password;
  const pfx = forge.pkcs12.toPkcs12Asn1(options.omitPrivateKey ? null : pair.privateKey, options.duplicateCertificate ? [certificate, certificate] : certificate, pbePassword, {
    algorithm: options.algorithm ?? "aes256", count: options.iterations ?? 2048, saltSize: 16,
    useMac: options.useMac !== false, generateLocalKeyId: true, friendlyName: "LOCAL SYNTHETIC TEST ONLY",
  });
  // The forge writer shares one string between PBES2 and PKCS#12 MAC. Repair
  // the MAC password representation when UTF-8 PBES2 bytes differ from UTF-16.
  const pfxBytes = pbePassword !== password && options.useMac !== false ? replaceAuthSafe(pfx, readAuthSafe(pfx), password, options.iterations ?? 2048) : serialize(pfx);
  return { pfxBytes, password, expectedCnpj: cnpj, now: NOW, certificateDer, certificate };
}

/** Independent OpenSSL fixture verifies actual PKCS#12 interoperability/Unicode encoding. */
export function createOpenSslPkcs12Fixture({ password = " café ç ", legacy = false } = {}) {
  const fixture = createSyntheticPkcs12Fixture();
  const folder = fs.mkdtempSync(path.join(tmpdir(), "pln-pfx-synthetic-"));
  try {
    fs.writeFileSync(path.join(folder, "key.pem"), forge.pki.privateKeyToPem(keyPair().privateKey), { mode: 0o600 });
    fs.writeFileSync(path.join(folder, "certificate.pem"), forge.pki.certificateToPem(fixture.certificate), { mode: 0o600 });
    const algorithms = legacy ? ["-legacy", "-certpbe", "PBE-SHA1-RC2-40", "-keypbe", "PBE-SHA1-3DES"] : ["-certpbe", "AES-256-CBC", "-keypbe", "AES-256-CBC"];
    execFileSync("openssl", ["pkcs12", "-export", "-inkey", path.join(folder, "key.pem"), "-in", path.join(folder, "certificate.pem"), "-out", path.join(folder, "fixture.pfx"), "-iter", "2048", "-macalg", "SHA256", "-passout", "stdin", ...algorithms], { input: password + "\n", stdio: ["pipe", "pipe", "pipe"] });
    return { ...fixture, password, pfxBytes: Uint8Array.from(fs.readFileSync(path.join(folder, "fixture.pfx"))) };
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

export function loadCertificateCrypto() {
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const localRequire = name => {
      if (!name.startsWith(".")) return requireNative(name);
      return load(path.resolve(path.dirname(filename), `${name}.ts`));
    };
    new vm.Script(`(function(require,module,exports){\n${compiled}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports);
    return module.exports;
  }
  return load(path.join(root, "lib/fiscal-certificate-crypto.ts"));
}

function replaceAuthSafe(pfx, authSafe, password, macCount = 2048) {
  const content = forge.asn1.toDer(authSafe).getBytes();
  pfx.value[1].value[1].value[0].value = content;
  const salt = forge.random.getBytesSync(16), digest = forge.md.sha256.create();
  const macKey = forge.pbe.generatePkcs12Key(password, forge.util.createBuffer(salt), 3, macCount, 32, digest);
  const mac = forge.hmac.create(); mac.start(digest, macKey); mac.update(content);
  pfx.value[2] = seq([seq([seq([oid("2.16.840.1.101.3.4.2.1"), node(5, "")]), node(4, mac.getMac().getBytes())]), node(4, salt), integer(macCount)]);
  return serialize(pfx);
}
function readAuthSafe(pfx) { return parse(Buffer.from(pfx.value[1].value[1].value[0].value, "binary")); }
function readSafe(content) { return parse(Buffer.from(content.value[1].value[0].value, "binary")); }
function changeShroudedKey(fixture, transform, { encryptContainer = false } = {}) {
  const pfx = parse(fixture.pfxBytes), authSafe = readAuthSafe(pfx);
  const contentIndex = authSafe.value.findIndex(content => readSafe(content).value.some(bag => forge.asn1.derToOid(bag.value[0].value) === forge.pki.oids.pkcs8ShroudedKeyBag));
  const safe = readSafe(authSafe.value[contentIndex]);
  transform(safe);
  if (encryptContainer) {
    const encrypted = forge.pki.encryptPrivateKeyInfo(safe, fixture.password, { algorithm: "aes256", count: 2048, saltSize: 16, prfAlgorithm: "sha256" });
    authSafe.value[contentIndex] = seq([oid(forge.pki.oids.encryptedData), explicit(seq([integer(0), seq([oid(forge.pki.oids.data), encrypted.value[0], node(0, encrypted.value[1].value, false, 128)])]))]);
  } else authSafe.value[contentIndex].value[1].value[0].value = forge.asn1.toDer(safe).getBytes();
  return replaceAuthSafe(pfx, authSafe, fixture.password);
}

async function runTests() {
  const { validateFiscalPkcs12: validate, encryptFiscalCertificate: encrypt, decryptFiscalCertificate: decrypt, fiscalCertificateRequestDigest: digest, FiscalCertificateCryptoError, FISCAL_PKCS12_CRYPTO_LIMITS: limits } = loadCertificateCrypto();
  let cases = 0;
  async function test(name, fn) { await fn(); cases++; console.log(`OK ${name}`); }
  const fixture = createSyntheticPkcs12Fixture();
  const check = f => validate(f.pfxBytes, f.password, f.expectedCnpj, f.now);
  const rejects = (run, code) => assert.rejects(run, error => error instanceof FiscalCertificateCryptoError && (Array.isArray(code) ? code.includes(error.code) : error.code === code));

  await test("PFX sintético válido: identidade, chave e fingerprint sem afirmar confiança ICP", async () => {
    const result = await check(fixture);
    assert.equal(result.certificateCnpj, fixture.expectedCnpj); assert.equal(result.keyBits, 2048);
    assert.equal(result.fingerprintSha256, createHash("sha256").update(fixture.certificateDer).digest("hex"));
    assert.equal(result.keyPairVerified, true); assert.equal(result.chainTrust, "not_checked");
    assert.equal(result.revocationStatus, "not_checked"); assert.equal(result.sefazConnected, false);
    assert.ok(!JSON.stringify(result).includes(fixture.password));
  });
  await test("senha incorreta e arquivo alterado falham na integridade", async () => {
    await rejects(() => validate(fixture.pfxBytes, "senha-errada", fixture.expectedCnpj, NOW), "PFX_PASSWORD_OR_INTEGRITY");
    const pfx = parse(fixture.pfxBytes); pfx.value[2].value[0].value[1].value = "\x00".repeat(20);
    await rejects(() => check({ ...fixture, pfxBytes: serialize(pfx) }), "PFX_PASSWORD_OR_INTEGRITY");
  });
  await test("CNPJ divergente e SAN ausente/ambíguo são rejeitados", async () => {
    await rejects(() => validate(fixture.pfxBytes, fixture.password, "67116226000123", NOW), "PFX_CNPJ_MISMATCH");
    await rejects(() => check(createSyntheticPkcs12Fixture({ missingCnpj: true })), "PFX_CNPJ_MISSING");
    await rejects(() => check(createSyntheticPkcs12Fixture({ duplicateCnpj: true })), "PFX_CNPJ_MISSING");
  });
  await test("CNPJ formatado da empresa e CNPJ alfanumérico preservados", async () => {
    assert.equal((await validate(fixture.pfxBytes, fixture.password, "11.222.333/0001-81", NOW)).certificateCnpj, fixture.expectedCnpj);
    assert.equal((await check(createSyntheticPkcs12Fixture({ cnpj: "12ABC34501DE35", cnpjStringType: 12 }))).certificateCnpj, "12ABC34501DE35");
  });
  await test("validade vencida e futura são rejeitadas", async () => {
    await rejects(() => check(createSyntheticPkcs12Fixture({ notAfter: new Date("2026-11-01T00:00:00Z") })), "PFX_EXPIRED");
    await rejects(() => check(createSyntheticPkcs12Fixture({ notBefore: new Date("2026-12-01T00:00:00Z") })), "PFX_NOT_YET_VALID");
    await rejects(() => validate(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.certificate.validity.notAfter), "PFX_EXPIRED");
  });
  await test("CA, chave pública isolada, chave divergente e certificado ambíguo são rejeitados", async () => {
    await rejects(() => check(createSyntheticPkcs12Fixture({ ca: true })), "PFX_CA_CERTIFICATE");
    await rejects(() => check(createSyntheticPkcs12Fixture({ omitPrivateKey: true })), "PFX_PRIVATE_KEY_MISSING");
    await rejects(() => check(createSyntheticPkcs12Fixture({ mismatchKey: true })), "PFX_KEY_PAIR_MISMATCH");
    await rejects(() => check(createSyntheticPkcs12Fixture({ duplicateCertificate: true })), "PFX_KEY_PAIR_MISMATCH");
  });
  await test("keyUsage sem assinatura e RSA fraco são rejeitados", async () => {
    await rejects(() => check(createSyntheticPkcs12Fixture({ signing: false })), "PFX_CERTIFICATE_USAGE");
    await rejects(() => check(createSyntheticPkcs12Fixture({ missingUsage: true })), "PFX_INVALID");
    await rejects(() => check(createSyntheticPkcs12Fixture({ bits: 1024 })), "PFX_RSA_REQUIRED");
  });
  await test("RSA 4096, PBE 3DES e senha vazia interoperam", async () => {
    assert.equal((await check(createSyntheticPkcs12Fixture({ bits: 4096 }))).keyBits, 4096);
    assert.equal((await check(createSyntheticPkcs12Fixture({ algorithm: "3des" }))).keyPairVerified, true);
    assert.equal((await check(createSyntheticPkcs12Fixture({ password: "" }))).keyPairVerified, true);
  });
  await test("OpenSSL AES/PBKDF2 e RC2/3DES: senha Unicode e espaços preservados", async () => {
    for (const legacy of [false, true]) {
      const fixture = createOpenSslPkcs12Fixture({ legacy });
      assert.equal((await check(fixture)).keyPairVerified, true);
      await rejects(() => check({ ...fixture, password: fixture.password.trim() }), "PFX_PASSWORD_OR_INTEGRITY");
    }
  });
  await test("MAC ausente é rejeitado", () => rejects(() => check(createSyntheticPkcs12Fixture({ useMac: false })), "PFX_MAC_REQUIRED"));
  await test("MAC com zero, negativo e custo excessivo é rejeitado antes de derivação", async () => {
    for (const count of [0, -1, limits.kdfIterations + 1]) {
      const pfx = parse(fixture.pfxBytes); pfx.value[2].value[2] = integer(count);
      const original = forge.pbe.generatePkcs12Key; let calls = 0;
      forge.pbe.generatePkcs12Key = (...args) => { calls++; return original(...args); };
      try { await rejects(() => check({ ...fixture, pfxBytes: serialize(pfx) }), ["PFX_KDF_LIMIT", "PFX_INVALID"]); assert.equal(calls, 0); }
      finally { forge.pbe.generatePkcs12Key = original; }
    }
  });
  await test("KDF da chave bloqueado antes de getCipher", async () => {
    const changed = changeShroudedKey(fixture, safe => { safe.value[0].value[1].value[0].value[0].value[1].value[0].value[1].value[1] = integer(limits.kdfIterations + 1); });
    const original = forge.pbe.getCipher; let calls = 0;
    forge.pbe.getCipher = (...args) => { calls++; return original(...args); };
    try { await rejects(() => check({ ...fixture, pfxBytes: changed }), "PFX_KDF_LIMIT"); assert.equal(calls, 0); }
    finally { forge.pbe.getCipher = original; }
  });
  await test("KDF interno em container cifrado tem teto agregado antes da segunda derivação", async () => {
    const changed = changeShroudedKey(fixture, safe => { safe.value[0].value[1].value[0].value[0].value[1].value[0].value[1].value[1] = integer(limits.kdfIterations); }, { encryptContainer: true });
    const original = forge.pbe.getCipher; let calls = 0;
    forge.pbe.getCipher = (...args) => { calls++; return original(...args); };
    try { await rejects(() => check({ ...fixture, pfxBytes: changed }), "PFX_KDF_LIMIT"); assert.equal(calls, 1); }
    finally { forge.pbe.getCipher = original; }
  });
  await test("SafeContents cifrado e MAC SHA-256 válidos interoperam", async () => {
    const changed = changeShroudedKey(fixture, () => {}, { encryptContainer: true });
    assert.equal((await check({ ...fixture, pfxBytes: changed })).keyPairVerified, true);
  });
  await test("segunda chave é rejeitada", async () => {
    const changed = changeShroudedKey(fixture, safe => { safe.value.push(safe.value[0]); });
    await rejects(() => check({ ...fixture, pfxBytes: changed }), "PFX_AMBIGUOUS_KEY");
  });
  await test("arquivo grande, senha longa, ASN.1 profundo e lixo final são rejeitados", async () => {
    await rejects(() => validate(new Uint8Array(128 * 1024 + 1), "", fixture.expectedCnpj, NOW), "PFX_FILE_LIMIT");
    await rejects(() => validate(fixture.pfxBytes, "x".repeat(257), fixture.expectedCnpj, NOW), "PFX_PASSWORD_LIMIT");
    let deep = node(4, ""); for (let i = 0; i < 40; i++) deep = seq([deep]);
    await rejects(() => validate(serialize(deep), "", fixture.expectedCnpj, NOW), ["PFX_INVALID", "PFX_STRUCTURE_LIMIT"]);
    const trailing = new Uint8Array(fixture.pfxBytes.length + 2); trailing.set(fixture.pfxBytes);
    await rejects(() => validate(trailing, fixture.password, fixture.expectedCnpj, NOW), "PFX_INVALID");
  });
  await test("scanner bloqueia excesso de nós e comprimento indefinido antes do parser ASN.1", async () => {
    const tooMany = serialize(seq(Array.from({ length: limits.asn1Nodes + 1 }, () => node(5, ""))));
    const indefinite = Uint8Array.from([48, 128, ...new Array(32).fill(0), 0, 0]);
    const original = forge.asn1.fromDer; let calls = 0;
    forge.asn1.fromDer = (...args) => { calls++; return original(...args); };
    try {
      const { validateFiscalPkcs12, FiscalCertificateCryptoError } = loadCertificateCrypto();
      await assert.rejects(() => validateFiscalPkcs12(tooMany, "", fixture.expectedCnpj, NOW), error => error instanceof FiscalCertificateCryptoError && error.code === "PFX_STRUCTURE_LIMIT");
      await assert.rejects(() => validateFiscalPkcs12(indefinite, "", fixture.expectedCnpj, NOW), error => error instanceof FiscalCertificateCryptoError && error.code === "PFX_INVALID");
      assert.equal(calls, 0);
    } finally { forge.asn1.fromDer = original; }
  });

  const masterKey = randomBytes(32).toString("base64");
  const context = { ownerId: "synthetic-owner", companyId: "synthetic-company", companyCnpj: fixture.expectedCnpj, certificateId: "synthetic-certificate" };
  const secret = { pfxBytes: fixture.pfxBytes, password: fixture.password };
  const envelope = await encrypt(secret, context, masterKey);
  await test("envelope aleatório recupera conteúdo exato sem plaintext", async () => {
    const result = await decrypt(envelope, context, masterKey);
    assert.deepEqual(result.pfxBytes, fixture.pfxBytes); assert.equal(result.password, fixture.password);
    assert.notDeepEqual(await encrypt(secret, context, masterKey), envelope);
    const text = new TextDecoder().decode(envelope);
    assert.ok(!text.includes(fixture.password)); assert.ok(!text.includes(Buffer.from(fixture.pfxBytes).toString("base64")));
  });
  await test("aad isola proprietário, empresa, CNPJ e ID do certificado", async () => {
    for (const [field, value] of Object.entries({ ownerId: "outro-owner", companyId: "outra-empresa", companyCnpj: "67116226000123", certificateId: "outro-certificado" })) {
      await rejects(() => decrypt(envelope, { ...context, [field]: value }, masterKey), "VAULT_DECRYPTION_FAILED");
    }
  });
  await test("adulteração de cada componente cifrado falha", async () => {
    for (const field of ["wrappedKeyIv", "wrappedKey", "payloadIv", "ciphertext"]) {
      const parsed = JSON.parse(new TextDecoder().decode(envelope)), value = Buffer.from(parsed[field], "base64");
      value[0] ^= 1; parsed[field] = value.toString("base64");
      await rejects(() => decrypt(new TextEncoder().encode(JSON.stringify(parsed)), context, masterKey), "VAULT_DECRYPTION_FAILED");
    }
  });
  await test("segredo ausente/inválido não permite cifrar ou abrir", async () => {
    for (const key of ["", "valor-invalido", randomBytes(31).toString("base64"), randomBytes(33).toString("base64")]) {
      await rejects(() => encrypt(secret, context, key), "VAULT_UNAVAILABLE");
      await rejects(() => decrypt(envelope, context, key), "VAULT_UNAVAILABLE");
    }
    await rejects(() => decrypt(envelope, context, randomBytes(32).toString("base64")), "VAULT_DECRYPTION_FAILED");
  });
  await test("versão/estrutura inválida de envelope não é aceita", async () => {
    const parsed = JSON.parse(new TextDecoder().decode(envelope)); parsed.version = 2;
    await rejects(() => decrypt(new TextEncoder().encode(JSON.stringify(parsed)), context, masterKey), "VAULT_ENVELOPE_INVALID");
    await rejects(() => decrypt(new Uint8Array(limits.envelopeBytes + 1), context, masterKey), "VAULT_ENVELOPE_INVALID");
  });
  await test("HMAC de pedido é estável, sensível ao segredo e ao payload", async () => {
    const a = await digest("payload sintético com senha", masterKey);
    assert.match(a, /^[a-f0-9]{64}$/); assert.equal(a, await digest("payload sintético com senha", masterKey));
    assert.notEqual(a, await digest("payload alterado", masterKey));
    assert.notEqual(a, await digest("payload sintético com senha", randomBytes(32).toString("base64")));
    await rejects(() => digest("payload", ""), "VAULT_UNAVAILABLE");
  });
  console.log(JSON.stringify({ status: "passed", cases, syntheticOnly: true, chainTrust: "not_checked", revocationStatus: "not_checked", sefazConnected: false }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runTests().catch(error => { console.error(`FAIL ${error.code ?? error.name}: ${error.message}`); process.exitCode = 1; });
}
