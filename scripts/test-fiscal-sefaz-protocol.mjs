import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, X509Certificate, sign, verify } from "node:crypto";
import { createSecureContext } from "node:tls";
import forge from "node-forge";
import ts from "typescript";
import { createSyntheticPkcs12Fixture, createOpenSslPkcs12Fixture, loadCertificateCrypto } from "./test-fiscal-certificate-crypto.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), requireNative = createRequire(import.meta.url);
const NOW = Date.parse("2026-11-27T12:00:00.000Z");
export function loadSefazProtocol() {
  const modules = new Map();
  const load = filename => {
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const localRequire = name => name.startsWith(".") ? load(path.resolve(path.dirname(filename), `${name}.ts`)) : requireNative(name);
    new vm.Script(`(function(require,module,exports){\n${code}\n})`, { filename }).runInThisContext()(localRequire, module, module.exports);
    return module.exports;
  };
  return { ...load(path.join(root, "lib/fiscal-sefaz-types.ts")), ...load(path.join(root, "lib/fiscal-sefaz-protocol.ts")) };
}

/** Synthetic status response, never a real SEFAZ result. */
export function syntheticSefazStatusXml({ cStat = "107", reason = "Serviço em Operação", tpAmb = "2", cUF = "35", timestamp = "2026-11-27T09:00:00-03:00" } = {}) {
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${tpAmb}</tpAmb><verAplic>SP_NFE_TEST</verAplic><cStat>${cStat}</cStat><xMotivo>${reason}</xMotivo><cUF>${cUF}</cUF><dhRecbto>${timestamp}</dhRecbto><tMed>1</tMed></retConsStatServ></nfeResultMsg></s:Body></s:Envelope>`;
}

async function syntheticChainFixture(cryptoModule, { sameName = false, ambiguous = false, cycle = false } = {}) {
  const fixture = createSyntheticPkcs12Fixture();
  const leafPrivateKey = forge.pki.privateKeyFromPem((await cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now)).privateKeyPem);
  const pair = () => {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    return { privateKey: forge.pki.privateKeyFromPem(keys.privateKey), publicKey: forge.pki.publicKeyFromPem(keys.publicKey) };
  };
  const rootKey = pair(), intermediateKey = pair();
  const ca = (key, serial, name) => {
    const cert = forge.pki.createCertificate(); cert.publicKey = key.publicKey; cert.serialNumber = serial;
    cert.validity.notBefore = new Date("2026-01-01T00:00:00Z"); cert.validity.notAfter = new Date("2028-01-01T00:00:00Z");
    cert.setSubject([{ name: "commonName", value: name }, { name: "countryName", value: "BR" }]);
    return cert;
  };
  const rootCert = ca(rootKey, "01", sameName ? "SYNTHETIC ROTATING CA" : "SYNTHETIC ROOT CA");
  const intermediate = ca(intermediateKey, "02", sameName ? "SYNTHETIC ROTATING CA" : "SYNTHETIC INTERMEDIATE CA");
  const keyId = cert => cert.generateSubjectKeyIdentifier().getBytes();
  const extensions = issuer => [{ name: "basicConstraints", cA: true, critical: true }, { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true }, { name: "subjectKeyIdentifier" }, { name: "authorityKeyIdentifier", keyIdentifier: keyId(issuer) }];
  rootCert.setIssuer(cycle ? intermediate.subject.attributes : rootCert.subject.attributes);
  rootCert.setExtensions(extensions(cycle ? intermediate : rootCert)); rootCert.sign(cycle ? intermediateKey.privateKey : rootKey.privateKey, forge.md.sha256.create());
  intermediate.setIssuer(rootCert.subject.attributes); intermediate.setExtensions(extensions(rootCert)); intermediate.sign(rootKey.privateKey, forge.md.sha256.create());
  const leaf = fixture.certificate;
  leaf.setIssuer(intermediate.subject.attributes);
  leaf.setExtensions([...leaf.extensions, { name: "subjectKeyIdentifier" }, ...(ambiguous ? [] : [{ name: "authorityKeyIdentifier", keyIdentifier: keyId(intermediate) }])]);
  leaf.sign(intermediateKey.privateKey, forge.md.sha256.create());
  const bags = [rootCert, leaf, intermediate]; // Deliberately not a TLS chain order.
  if (ambiguous) {
    const alternativeKey = pair(), alternative = ca(alternativeKey, "03", "SYNTHETIC INTERMEDIATE CA");
    alternative.setIssuer(rootCert.subject.attributes); alternative.setExtensions(extensions(rootCert)); alternative.sign(rootKey.privateKey, forge.md.sha256.create());
    bags.splice(1, 0, alternative);
  }
  const pfx = forge.pkcs12.toPkcs12Asn1(leafPrivateKey, bags, fixture.password, { algorithm: "aes256", count: 2048, saltSize: 16, generateLocalKeyId: true });
  const hash = cert => createHash("sha256").update(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), "binary")).digest("hex");
  return { ...fixture, pfxBytes: Uint8Array.from(Buffer.from(forge.asn1.toDer(pfx).getBytes(), "binary")), chainFingerprints: [leaf, intermediate, rootCert].map(hash) };
}

export async function runSefazProtocolTests() {
  const p = loadSefazProtocol(), cryptoModule = loadCertificateCrypto(), key = randomBytes(32).toString("base64");
  const requestId = "01020304-0506-4708-890a-0b0c0d0e0f10";
  const context = { siteId: p.SEFAZ_SITE_ID, ownerScope: "synthetic-owner-scope", companyId: "0fce94cb-de52-4054-b92b-7e344537944f", companyCnpj: "11222333000181", companyRevision: 7, certificateId: "300460a4-cdf6-4fe3-8860-e847135f4b78", certificateFingerprint: "ab".repeat(32), environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: p.SEFAZ_CONNECTION_VERSION };
  const secret = { pfxBase64: Buffer.alloc(32, 7).toString("base64"), password: " café ç \n" };
  const reject = async (fn, code) => assert.rejects(fn, e => e instanceof p.SefazProtocolError && (!code || (Array.isArray(code) ? code.includes(e.code) : code === e.code)));
  const invalidXml = xml => assert.throws(() => p.parseSefazStatusResponse(xml, 12, new Date(NOW)), e => e instanceof p.SefazProtocolError && e.code === "SEFAZ_RESPONSE_INVALID");
  let count = 0;
  const test = async (name, fn) => { await fn(); count++; console.log(`OK ${name}`); };
  const request = await p.sealSefazRequest(context, requestId, secret, key, NOW);
  const goodResult = p.parseSefazStatusResponse(syntheticSefazStatusXml(), 12, new Date(NOW + 20));

  await test("request AEAD preserva senha Unicode/espaços sem expor plaintext no envelope", async () => {
    const opened = await p.openSefazRequest(JSON.stringify(request), key, NOW + 1);
    assert.deepEqual(opened.secret, secret); assert.deepEqual(opened.envelope.context, context);
    assert.equal(request.expiresAt - request.issuedAt, 90000);
    assert.ok(!JSON.stringify(request).includes(secret.password)); assert.ok(!JSON.stringify(request).includes(secret.pfxBase64));
    const second = await p.sealSefazRequest(context, requestId, secret, key, NOW);
    assert.notEqual(second.iv, request.iv); assert.notEqual(second.ciphertext, request.ciphertext);
  });
  await test("cada contexto/AAD fica vinculado; troca de empresa, proprietário, certificado, revisão ou tempo falha", async () => {
    const changes = { ownerScope: "other-owner", companyId: "other-company", companyCnpj: "67116226000123", companyRevision: 8, certificateId: "other-certificate", certificateFingerprint: "cd".repeat(32) };
    for (const [field, value] of Object.entries(changes)) await reject(() => p.openSefazRequest({ ...request, context: { ...context, [field]: value } }, key, NOW), "SEFAZ_PROTOCOL_INTEGRITY");
    await reject(() => p.openSefazRequest({ ...request, requestId: "11020304-0506-4708-890a-0b0c0d0e0f10" }, key, NOW), "SEFAZ_PROTOCOL_INTEGRITY");
    await reject(() => p.openSefazRequest({ ...request, issuedAt: NOW + 1, expiresAt: NOW + 90001 }, key, NOW), "SEFAZ_PROTOCOL_INTEGRITY");
    await reject(() => p.openSefazRequest({ ...request, iv: randomBytes(12).toString("base64") }, key, NOW), "SEFAZ_PROTOCOL_INTEGRITY");
    const changed = Buffer.from(request.ciphertext, "base64"); changed[0] ^= 1;
    await reject(() => p.openSefazRequest({ ...request, ciphertext: changed.toString("base64") }, key, NOW), "SEFAZ_PROTOCOL_INTEGRITY");
  });
  await test("configuração aceita apenas este site/operação/modelo/UF/ambiente", async () => {
    for (const [field, value] of Object.entries({ siteId: "other-site", environment: "production", authorizer: "RJ", model: "65", operation: "authorize_invoice", configurationVersion: "v2", companyCnpj: "11.222.333/0001-81", companyRevision: 0, certificateFingerprint: "AB".repeat(32) })) {
      await reject(() => p.sealSefazRequest({ ...context, [field]: value }, requestId, secret, key, NOW));
    }
    await reject(() => p.sealSefazRequest({ ...context, added: true }, requestId, secret, key, NOW));
    await reject(() => p.sealSefazRequest(context, "not-a-uuid", secret, key, NOW));
  });
  await test("chave ausente/curta/não canônica falha fechada; chave diversa não autentica", async () => {
    for (const bad of ["", " ", randomBytes(31).toString("base64"), key + "\n", key.replace(/=$/, "")]) await reject(() => p.openSefazRequest(request, bad, NOW), "SEFAZ_BRIDGE_KEY_INVALID");
    await reject(() => p.openSefazRequest(request, randomBytes(32).toString("base64"), NOW), "SEFAZ_PROTOCOL_INTEGRITY");
  });
  await test("TTL 90s e tolerância15s têm limites exatos; autorização futura/renovada/expirada rejeitada", async () => {
    await p.openSefazRequest(request, key, NOW + 104999);
    await reject(() => p.openSefazRequest(request, key, NOW + 105000), "SEFAZ_PROTOCOL_EXPIRED");
    await p.openSefazRequest(request, key, NOW - 15000);
    await reject(() => p.openSefazRequest(request, key, NOW - 15001), "SEFAZ_PROTOCOL_EXPIRED");
    await reject(() => p.openSefazRequest({ ...request, expiresAt: NOW + 90001 }, key, NOW));
    await reject(() => p.sealSefazResponse(request, goodResult, key, NOW + 90000), "SEFAZ_PROTOCOL_EXPIRED");
    await reject(() => p.openSefazRequest(request, key, Infinity));
  });
  await test("JSON rejeita chaves duplicadas, escapes ambíguos, campos extras e tipos incorretos", async () => {
    const json = JSON.stringify(request);
    await reject(() => p.openSefazRequest(json.replace('"version":1', '"version":1,"version":1'), key, NOW));
    await reject(() => p.openSefazRequest(json.replace('"version":1', '"version":1,"ver\\u0073ion":1'), key, NOW));
    await reject(() => p.openSefazRequest({ ...request, extra: 1 }, key, NOW));
    await reject(() => p.openSefazRequest({ ...request, issuedAt: String(NOW) }, key, NOW));
    await reject(() => p.openSefazRequest(json + "{}", key, NOW));
    await reject(() => p.openSefazRequest(json.replace('"version":1', '"version":NaN'), key, NOW));
    await reject(() => p.openSefazRequest(json.replace('"version":1', '"version":1e999'), key, NOW));
  });
  await test("limites de bytes/PFX/senha/base64 barram entrada grande antes da decifragem", async () => {
    const maximum = { ...secret, pfxBase64: Buffer.alloc(131072, 1).toString("base64"), password: "ç".repeat(256) };
    const sealed = await p.sealSefazRequest(context, requestId, maximum, key, NOW);
    assert.equal((await p.openSefazRequest(sealed, key, NOW)).secret.pfxBase64, maximum.pfxBase64);
    await reject(() => p.sealSefazRequest(context, requestId, { ...secret, pfxBase64: Buffer.alloc(131073).toString("base64") }, key, NOW));
    await reject(() => p.sealSefazRequest(context, requestId, { ...secret, pfxBase64: Buffer.alloc(31).toString("base64") }, key, NOW));
    await reject(() => p.sealSefazRequest(context, requestId, { ...secret, password: "a".repeat(257) }, key, NOW));
    await reject(() => p.sealSefazRequest(context, requestId, { ...secret, password: "a\0b" }, key, NOW));
    await reject(() => p.openSefazRequest(" ".repeat(262145), key, NOW));
    await reject(() => p.openSefazRequest({ ...request, iv: randomBytes(13).toString("base64") }, key, NOW));
    await reject(() => p.openSefazRequest({ ...request, ciphertext: request.ciphertext + "\n" }, key, NOW));
  });
  await test("response usa chave derivada própria e vínculo ao request exato, incluindo reseal do mesmo ID", async () => {
    const response = await p.sealSefazResponse(request, goodResult, key, NOW + 20);
    assert.deepEqual(await p.openSefazResponse(JSON.stringify(response), request, key, NOW + 21), goodResult);
    await reject(() => p.openSefazRequest(response, key, NOW + 21));
    await reject(() => p.openSefazResponse(request, request, key, NOW + 21));
    await reject(() => p.openSefazResponse({ ...request, direction: "response" }, request, key, NOW + 21));
    const resealed = await p.sealSefazRequest(context, requestId, secret, key, NOW);
    await reject(() => p.openSefazResponse(response, resealed, key, NOW + 21), "SEFAZ_PROTOCOL_INTEGRITY");
    await reject(() => p.openSefazResponse({ ...response, context: { ...context, ownerScope: "other" } }, request, key, NOW + 21));
    await reject(() => p.openSefazResponse(response, request, key, NOW + 105000), "SEFAZ_PROTOCOL_EXPIRED");
    const driftResult = { ...goodResult, receivedAt: new Date(NOW - 15000).toISOString() };
    const driftResponse = await p.sealSefazResponse(request, driftResult, key, NOW - 15000);
    assert.deepEqual(await p.openSefazResponse(driftResponse, request, key, NOW), driftResult);
  });
  await test("resultado não permite falso sucesso, valores incoerentes nem campos ocultos", async () => {
    for (const change of [{ cStat: "108" }, { tpAmb: "1" }, { cUF: "33" }, { code: "OK" }, { cStat: null }, { durationMs: -1 }, { durationMs: 0.5 }, { durationMs: Infinity }, { extra: true }, { receivedAt: "2026-02-31T12:00:00.000Z" }, { sefazTimestamp: "2026-11-27T09:00:00+14:30" }]) assert.throws(() => p.validateSefazStatusResult({ ...goodResult, ...change }), p.SefazProtocolError);
    const pending = { outcome: "indeterminate", code: "BRIDGE_PROCESSING", message: "Consulta em andamento.", cStat: null, xMotivo: null, tpAmb: null, cUF: null, verAplic: null, receivedAt: new Date(NOW).toISOString(), sefazTimestamp: null, durationMs: 0 };
    const response = await p.sealSefazResponse(request, pending, key, NOW + 10);
    assert.deepEqual(await p.openSefazResponse(response, request, key, NOW + 11), pending);
    assert.throws(() => p.validateSefazStatusResult({ ...pending, cStat: "107" }), p.SefazProtocolError);
  });
  await test("SOAP válido: 107 disponível,108/109 indisponível, demais rejeitados; entidades são texto", async () => {
    for (const cStat of ["107", "108", "109", "280", "252"]) {
      const value = p.parseSefazStatusResponse(syntheticSefazStatusXml({ cStat }), 12, new Date(NOW));
      assert.equal(value.outcome, cStat === "107" ? "available" : ["108", "109"].includes(cStat) ? "unavailable" : "rejected");
      assert.equal(value.code, `SEFAZ_${cStat}`); assert.equal(value.tpAmb, "2"); assert.equal(value.cUF, "35");
    }
    assert.equal(p.parseSefazStatusResponse(syntheticSefazStatusXml({ reason: "A &amp; B &#231;" }), 12, new Date(NOW)).xMotivo, "A & B ç");
    assert.equal(p.parseSefazStatusResponse(syntheticSefazStatusXml().replace('<s:Body>', '<s:Header/><s:Body>'), 12, new Date(NOW)).outcome, "available");
  });
  await test("SOAP namespace exato, prefixos equivalentes aceitos; namespace trocado/rebind rejeitado", () => {
    const xml = syntheticSefazStatusXml();
    assert.equal(p.parseSefazStatusResponse(xml.replaceAll("<s:", "<soap:").replaceAll("</s:", "</soap:").replace("xmlns:s=", "xmlns:soap="), 12, new Date(NOW)).outcome, "available");
    invalidXml(xml.replace("http://www.w3.org/2003/05/soap-envelope", "http://schemas.xmlsoap.org/soap/envelope/"));
    invalidXml(xml.replace("http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4", "http://attacker.invalid/status"));
    invalidXml(xml.replace('<cStat>', '<cStat xmlns="http://attacker.invalid/">'));
    invalidXml(xml.replace('<cStat>', '<cStat xmlns="">'));
    invalidXml(xml.replace('<s:Body>', '<s:Body xmlns:s="http://attacker.invalid/">'));
  });
  await test("SOAP rejeita ambiguidades: duplicatas, wrappers extras, elementos mistos e atributos inesperados", () => {
    const xml = syntheticSefazStatusXml();
    invalidXml(xml.replace('<cStat>107</cStat>', '<cStat>107</cStat><cStat>107</cStat>'));
    invalidXml(xml.replace('<cStat>107</cStat>', '<cStat>107</cStat><n:cStat xmlns:n="http://www.portalfiscal.inf.br/nfe">107</n:cStat>'));
    invalidXml(xml.replace('<cStat>107</cStat>', '<cStat><code>107</code></cStat>'));
    invalidXml(xml.replace('<cStat>', '<cStat extra="yes">'));
    invalidXml(xml.replace('</s:Body>', '<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"/></s:Body>'));
    invalidXml(xml.replace('<retConsStatServ', '<unknown/><retConsStatServ'));
    invalidXml(xml.replace('</s:Envelope>', '</s:Envelope><extra/>'));
    invalidXml(xml.replace('<s:Body>', '<s:Header><injected/></s:Header><s:Body>'));
    invalidXml(xml.replace('<xMotivo>', '<xMotivo>prefix<evil/>'));
  });
  await test("SOAP barra DTD, entidades externas, CDATA, PI, comentários, malformed, tamanho e profundidade", () => {
    const xml = syntheticSefazStatusXml();
    invalidXml('<!DOCTYPE s:Envelope [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' + xml);
    invalidXml(xml.replace('Serviço em Operação', '&xxe;'));
    invalidXml(xml.replace('Serviço em Operação', '&#0;'));
    invalidXml(xml.replace('Serviço em Operação', '&#xD800;'));
    invalidXml(xml.replace('Serviço em Operação', '<![CDATA[Serviço em Operação]]>'));
    invalidXml(xml.replace('<s:Body>', '<?other hidden?><s:Body>'));
    invalidXml(xml.replace('<s:Body>', '<!--hidden--><s:Body>'));
    invalidXml(xml.replace('</s:Body>', ''));
    invalidXml(' '.repeat(65537));
    invalidXml(xml.replace('Serviço em Operação', 'a'.repeat(65536)));
    invalidXml(xml.replace('Serviço em Operação', '<n>'.repeat(13) + 'x' + '</n>'.repeat(13)));
    invalidXml(xml.replace('Serviço em Operação', '<n/>'.repeat(150)));
  });
  await test("SOAP não aceita produção, outraUF/versão, campos obrigatórios ausentes ou datas inválidas", () => {
    invalidXml(syntheticSefazStatusXml({ tpAmb: "1" })); invalidXml(syntheticSefazStatusXml({ cUF: "33" }));
    invalidXml(syntheticSefazStatusXml().replace('versao="4.00"', 'versao="3.10"'));
    invalidXml(syntheticSefazStatusXml().replace('<verAplic>SP_NFE_TEST</verAplic>', ''));
    invalidXml(syntheticSefazStatusXml({ timestamp: "2026-02-31T09:00:00-03:00" }));
    invalidXml(syntheticSefazStatusXml({ timestamp: "2026-11-27T09:00:00" }));
    invalidXml(syntheticSefazStatusXml({ cStat: "0107" }));
  });
  await test("TLS material: mesma validação limitada, folha primeiro, chave correspondente e confiança não declarada", async () => {
    const fixture = createSyntheticPkcs12Fixture();
    const material = await cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now);
    const leaf = new X509Certificate(material.certificateChainPem), privateKey = createPrivateKey(material.privateKeyPem);
    assert.equal(createHash("sha256").update(leaf.raw).digest("hex"), material.validation.fingerprintSha256);
    assert.equal(material.validation.chainTrust, "not_checked"); assert.equal(material.validation.sefazConnected, false);
    assert.equal(createPublicKey(privateKey).export({ type: "spki", format: "pem" }), leaf.publicKey.export({ type: "spki", format: "pem" }));
    const challenge = randomBytes(32); assert.equal(verify("sha256", challenge, leaf.publicKey, sign("sha256", challenge, privateKey)), true);
    createSecureContext({ key: material.privateKeyPem, cert: material.certificateChainPem, minVersion: "TLSv1.2" });
    await assert.rejects(() => cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, "67116226000123", fixture.now), e => e.code === "PFX_CNPJ_MISMATCH");
    await assert.rejects(() => cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, "wrong", fixture.expectedCnpj, fixture.now), e => e.code === "PFX_PASSWORD_OR_INTEGRITY");
  });
  await test("PFX OpenSSL legado RC2/3DES e Unicode é convertido em memória para TLS nativo", async () => {
    const fixture = createOpenSslPkcs12Fixture({ legacy: true, password: " café ç " });
    const material = await cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now);
    createSecureContext({ key: material.privateKeyPem, cert: material.certificateChainPem, minVersion: "TLSv1.2" });
    assert.equal(material.validation.certificateCnpj, fixture.expectedCnpj);
    assert.ok(!material.certificateChainPem.includes("PRIVATE KEY"));
  });
  await test("TLS ordena PFX root/leaf/intermediário por DER do DN, com folha primeiro e CAs na sequência", async () => {
    const fixture = await syntheticChainFixture(cryptoModule);
    const material = await cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now);
    const pemParts = material.certificateChainPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    assert.deepEqual(pemParts.map(pem => createHash("sha256").update(new X509Certificate(pem).raw).digest("hex")), fixture.chainFingerprints);
    createSecureContext({ key: material.privateKeyPem, cert: material.certificateChainPem, minVersion: "TLSv1.2" });
    assert.equal(material.validation.chainTrust, "not_checked");
  });
  await test("AKI/SKI distingue CAs com o mesmo DN sem confundir autoemissão e rotação de chave", async () => {
    const fixture = await syntheticChainFixture(cryptoModule, { sameName: true });
    const material = await cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now);
    const pemParts = material.certificateChainPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    assert.deepEqual(pemParts.map(pem => createHash("sha256").update(new X509Certificate(pem).raw).digest("hex")), fixture.chainFingerprints);
  });
  await test("cadeia ambígua/circular falha antes do TLS, preservando validação local v22", async () => {
    for (const options of [{ ambiguous: true }, { cycle: true }]) {
      const fixture = await syntheticChainFixture(cryptoModule, options);
      const validation = await cryptoModule.validateFiscalPkcs12(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now);
      assert.equal(validation.keyPairVerified, true); assert.equal(validation.chainTrust, "not_checked");
      await assert.rejects(() => cryptoModule.extractFiscalTlsMaterial(fixture.pfxBytes, fixture.password, fixture.expectedCnpj, fixture.now), e => e.code === (options.ambiguous ? "PFX_CHAIN_AMBIGUOUS" : "PFX_CHAIN_INVALID"));
    }
  });
  console.log(`PASS ${count} cenários locais; certificados e respostas sintéticos, nenhuma chamada à SEFAZ.`);
  return count;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runSefazProtocolTests();
