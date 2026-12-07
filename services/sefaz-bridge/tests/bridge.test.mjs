import assert from "node:assert/strict";
import { test, after } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes, randomUUID, createHash, X509Certificate } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import * as https from "node:https";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = path.resolve(root, "../..");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "pln-sefaz-bridge-test-"));
const bundle = path.join(temporary, "bridge.cjs");
await build({ stdin: { contents: [
  `export * from ${JSON.stringify(path.join(root, "src/core.ts"))};`,
  `export * from ${JSON.stringify(path.join(root, "src/replay-store.ts"))};`,
  `export * from ${JSON.stringify(path.join(root, "src/transport.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-sefaz-protocol.ts"))};`,
  `export * from ${JSON.stringify(path.join(repository, "lib/fiscal-sefaz-types.ts"))};`,
  `export {extractFiscalTlsMaterial} from ${JSON.stringify(path.join(repository, "lib/fiscal-certificate-crypto.ts"))};`,
].join("\n"), resolveDir: root, loader: "ts" }, bundle: true, platform: "node", target: "node22", format: "cjs", outfile: bundle, logLevel: "silent" });
const code = createRequire(import.meta.url)(bundle);
after(async () => { await fs.rm(temporary, { recursive: true, force: true }); });

// Transactional in-memory stand-in only: this is not a claim of testing live Google Firestore.
class TransactionDatabase {
  rows = new Map(); chain = Promise.resolve(); unavailable = false; loseCompletionReply = false;
  doc(name) { return { path: name }; }
  runTransaction(work) {
    const execute = async () => {
      if (this.unavailable) throw new Error("synthetic storage unavailable");
      const changes = [];
      const transaction = {
        get: async ref => ({ exists: this.rows.has(ref.path), data: () => structuredClone(this.rows.get(ref.path)) }),
        create: (ref, value) => { assert(!this.rows.has(ref.path)); changes.push([ref.path, structuredClone(value)]); },
        set: (ref, value) => changes.push([ref.path, structuredClone(value)]),
        update: (ref, value) => changes.push([ref.path, { ...this.rows.get(ref.path), ...structuredClone(value) }]),
      };
      const result = await work(transaction);
      for (const [key, value] of changes) this.rows.set(key, value);
      if (this.loseCompletionReply && changes.some(([, value]) => value.state === "completed")) {
        this.loseCompletionReply = false; throw new Error("synthetic lost completion acknowledgement");
      }
      return result;
    };
    const result = this.chain.then(execute); this.chain = result.then(() => undefined, () => undefined); return result;
  }
}
const context = () => ({ siteId: code.SEFAZ_SITE_ID, ownerScope: "synthetic-owner-scope", companyId: "synthetic-company",
  companyCnpj: "11222333000181", companyRevision: 2, certificateId: "synthetic-certificate", certificateFingerprint: "a".repeat(64),
  environment: "homologation", authorizer: "SP", model: "55", operation: "status_service", configurationVersion: code.SEFAZ_CONNECTION_VERSION });
const secret = () => ({ pfxBase64: Buffer.alloc(64, 0x30).toString("base64"), password: " synthetic-password " });
function soap(cStat = "107", overrides = {}) {
  const values = { tpAmb: "2", verAplic: "SYNTHETIC", cStat, xMotivo: cStat === "107" ? "Servico em Operacao" : "Servico indisponivel", cUF: "35", dhRecbto: new Date().toISOString(), ...overrides };
  return `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${Object.entries(values).map(([key, value]) => `<${key}>${value}</${key}>`).join("")}</retConsStatServ></nfeResultMsg></soap:Body></soap:Envelope>`;
}
function fixture() {
  let time = Date.now(), transportCalls = 0, extracts = 0;
  const key = randomBytes(32).toString("base64"), db = new TransactionDatabase(), store = new code.FirestoreReplayStore(db);
  const f = { key, db, store, ctx: context(), input: secret(), advance: ms => { time += ms; }, now: () => time,
    calls: () => transportCalls, extracts: () => extracts,
    dependencies: { store, now: () => time,
      extract: async () => { extracts++; return { validation: { certificateCnpj: f.ctx.companyCnpj, fingerprintSha256: f.ctx.certificateFingerprint, validFrom: "2020-01-01T00:00:00.000Z", validTo: "2099-01-01T00:00:00.000Z" }, privateKeyPem: "SYNTHETIC PRIVATE KEY", certificateChainPem: "SYNTHETIC CERT" }; },
      transport: async () => { transportCalls++; await new Promise(resolve => setTimeout(resolve, 5)); return code.parseSefazStatusResponse(soap(), 5, new Date(time)); } },
  };
  f.envelope = (id = randomUUID(), ctx = f.ctx, input = f.input) => code.sealSefazRequest(ctx, id, input, key, time);
  f.run = async request => code.openSefazResponse(await code.processBridgeEnvelope(request, key, f.dependencies), request, key, time);
  return f;
}

test("authentication failure and tampered owner are rejected before persistence or TLS", async () => {
  const f = fixture(), envelope = await f.envelope();
  await assert.rejects(code.processBridgeEnvelope(envelope, randomBytes(32).toString("base64"), f.dependencies));
  await assert.rejects(f.run({ ...envelope, context: { ...envelope.context, ownerScope: "other-owner" } }));
  assert.equal(f.calls(), 0); assert.equal(f.db.rows.size, 0);
});
test("unknown input URLs/XML, duplicate JSON keys and expired authorization cannot reserve a call", async () => {
  const f = fixture(), envelope = await f.envelope();
  await assert.rejects(f.run({ ...envelope, url: "https://not-sefaz.invalid", xml: "untrusted" }));
  const duplicate = JSON.stringify(envelope).replace('"version":1', '"version":1,"version":1');
  await assert.rejects(code.processBridgeEnvelope(duplicate, f.key, f.dependencies));
  f.advance(91_000); await assert.rejects(f.run(envelope));
  assert.equal(f.calls(), 0); assert.equal(f.db.rows.size, 0);
});
test("valid result is durably recorded; private inputs are absent from persistence", async () => {
  const f = fixture(), request = await f.envelope(), result = await f.run(request);
  assert.equal(result.outcome, "available"); assert.equal(result.cStat, "107"); assert.equal(f.calls(), 1);
  const persisted = JSON.stringify([...f.db.rows]);
  for (const forbidden of [f.input.password, f.input.pfxBase64, f.key, request.ciphertext, "PRIVATE KEY", "privateKeyPem", "pfxBase64"]) assert(!persisted.includes(forbidden));
  assert([...f.db.rows.values()].some(row => row.state === "completed"));
});
test("same semantic request with a fresh envelope returns saved result without another TLS call", async () => {
  const f = fixture(), id = randomUUID(), first = await f.envelope(id); await f.run(first);
  f.advance(1000); const second = await f.envelope(id); assert.notEqual(first.iv, second.iv);
  assert.equal((await f.run(second)).cStat, "107"); assert.equal(f.calls(), 1); assert.equal(f.extracts(), 1);
});
test("request identity rejects changes in password and context", async () => {
  const f = fixture(), id = randomUUID(); await f.run(await f.envelope(id));
  for (const request of [await f.envelope(id, { ...f.ctx, companyRevision: 3 }), await f.envelope(id, f.ctx, { ...f.input, password: "changed" })]) {
    assert.equal((await f.run(request)).code, "BRIDGE_REQUEST_CONFLICT");
  }
  assert.equal(f.calls(), 1);
});
test("concurrent same-ID requests reserve one call and report processing for the rest", async () => {
  const f = fixture(), envelope = await f.envelope();
  const results = await Promise.all(Array.from({ length: 6 }, () => f.run(envelope)));
  assert.equal(f.calls(), 1); assert.equal(results.filter(item => item.cStat === "107").length, 1);
  assert(results.every(item => item.cStat === "107" || item.code === "BRIDGE_PROCESSING"));
});
test("durable CNPJ cooldown applies across request IDs and owner scopes", async () => {
  const f = fixture(); await f.run(await f.envelope());
  const second = await f.run(await f.envelope(randomUUID(), { ...f.ctx, ownerScope: "another-owner" }));
  assert.equal(second.code, "BRIDGE_COOLDOWN"); assert.equal(f.calls(), 1);
  f.advance(180_001); assert.equal((await f.run(await f.envelope())).cStat, "107"); assert.equal(f.calls(), 2);
});
test("unavailable persistence fails closed before certificate parsing or TLS", async () => {
  const f = fixture(); f.db.unavailable = true;
  assert.equal((await f.run(await f.envelope())).code, "BRIDGE_STORAGE_UNAVAILABLE");
  assert.equal(f.calls(), 0); assert.equal(f.extracts(), 0);
});
test("fingerprint mismatch and invalid private material never reach TLS", async () => {
  const f = fixture(); const extract = f.dependencies.extract;
  f.dependencies.extract = async (...args) => { const material = await extract(...args); material.validation.fingerprintSha256 = "b".repeat(64); return material; };
  assert.equal((await f.run(await f.envelope())).code, "BRIDGE_CERTIFICATE_MISMATCH"); assert.equal(f.calls(), 0);
  const invalid = fixture(); invalid.dependencies.extract = async () => { throw new Error("DO NOT LEAK synthetic-password PRIVATE KEY"); };
  const result = await invalid.run(await invalid.envelope());
  assert.equal(result.code, "BRIDGE_CERTIFICATE_INVALID"); assert(!JSON.stringify(result).includes("PRIVATE KEY")); assert.equal(invalid.calls(), 0);
});
test("lost completion acknowledgement remains indeterminate; replay can recover without retransmission", async () => {
  const f = fixture(), id = randomUUID(); f.db.loseCompletionReply = true;
  assert.equal((await f.run(await f.envelope(id))).code, "BRIDGE_COMMIT_UNCONFIRMED");
  assert.equal((await f.run(await f.envelope(id))).cStat, "107"); assert.equal(f.calls(), 1);
});
test("unconfirmed completion never causes a second transport attempt", async () => {
  const f = fixture(), id = randomUUID(); f.dependencies.store = { claim: f.store.claim.bind(f.store), complete: async () => false };
  assert.equal((await f.run(await f.envelope(id))).code, "BRIDGE_COMMIT_UNCONFIRMED");
  assert.equal((await f.run(await f.envelope(id))).code, "BRIDGE_PROCESSING"); assert.equal(f.calls(), 1);
});
test("transport failures and SEFAZ unavailability stay distinct and bounded", async () => {
  const f = fixture(); f.dependencies.transport = async () => { throw new code.SefazTransportError("BRIDGE_TIMEOUT"); };
  const result = await f.run(await f.envelope()); assert.equal(result.outcome, "transport_error"); assert.equal(result.code, "BRIDGE_TIMEOUT"); assert.equal(result.cStat, null);
  const g = fixture(); g.dependencies.transport = async () => code.parseSefazStatusResponse(soap("108"), 3, new Date(g.now()));
  const unavailable = await g.run(await g.envelope()); assert.equal(unavailable.outcome, "unavailable"); assert.equal(unavailable.cStat, "108");
});
test("late preparation prevents a TLS call beyond the original authorization budget", async () => {
  const f = fixture(), request = await f.envelope(); f.advance(65_000);
  assert.equal((await f.run(request)).code, "BRIDGE_PREPARATION_TIMEOUT"); assert.equal(f.calls(), 0);
});

test("real local mutual TLS uses extracted synthetic A1, and rejects redirects/malicious or oversized replies", { timeout: 30_000 }, async () => {
  const file = name => path.join(temporary, name), openssl = args => execFileSync("openssl", args, { stdio: "ignore" });
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", file("ca.key"), "-out", file("ca.crt"), "-days", "2", "-subj", "/CN=SYNTHETIC LOCAL TEST CA/O=NOT ICP-BRASIL", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
  for (const kind of ["server", "client"]) {
    openssl(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", file(`${kind}.key`), "-out", file(`${kind}.csr`), "-subj", `/CN=SYNTHETIC ${kind} - TEST ONLY`]);
    await fs.writeFile(file(`${kind}.ext`), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=${kind === "server" ? "serverAuth" : "clientAuth"}\nsubjectAltName=${kind === "server" ? "DNS:localhost" : "otherName:2.16.76.1.3.3;UTF8:11222333000181"}\n`);
    openssl(["x509", "-req", "-in", file(`${kind}.csr`), "-CA", file("ca.crt"), "-CAkey", file("ca.key"), "-CAcreateserial", "-out", file(`${kind}.crt`), "-days", "2", "-extfile", file(`${kind}.ext`)]);
  }
  openssl(["pkcs12", "-export", "-inkey", file("client.key"), "-in", file("client.crt"), "-certfile", file("ca.crt"), "-out", file("client.p12"), "-passout", "pass:synthetic-only", "-iter", "2048"]);
  const pfx = await fs.readFile(file("client.p12")), ca = await fs.readFile(file("ca.crt"));
  const material = await code.extractFiscalTlsMaterial(pfx, "synthetic-only", "11222333000181");
  assert.equal(material.validation.fingerprintSha256, createHash("sha256").update(new X509Certificate(await fs.readFile(file("client.crt"))).raw).digest("hex"));
  let mode = "valid", requests = 0;
  const server = https.createServer({ key: await fs.readFile(file("server.key")), cert: await fs.readFile(file("server.crt")), ca, requestCert: true, rejectUnauthorized: true, minVersion: "TLSv1.2" }, (request, response) => {
    requests++; assert.equal(request.socket.authorized, true); let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      assert.equal(body, code.STATUS_SOAP); assert.equal(request.method, "POST");
      assert(request.headers["content-type"].includes(code.SEFAZ_STATUS_ACTION));
      if (mode === "redirect") { response.writeHead(302, { Location: "https://never-follow.invalid" }); response.end(); return; }
      response.writeHead(200, { "Content-Type": "application/soap+xml" });
      response.end(mode === "oversized" ? "x".repeat(65 * 1024) : mode === "malicious" ? '<!DOCTYPE x [<!ENTITY y SYSTEM "file:///never-read">]><x>&y;</x>' : soap());
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const localRequest = (options, callback) => {
    assert.equal(options.hostname, new URL(code.SEFAZ_STATUS_ENDPOINT).hostname); assert.equal(options.port, 443);
    assert.equal(options.minVersion, "TLSv1.2"); assert.equal(options.rejectUnauthorized, true); assert.equal(typeof options.checkServerIdentity, "function");
    return https.request({ ...options, hostname: "127.0.0.1", servername: "localhost", port, ca, agent: false }, callback);
  };
  try {
    const transport = code.createSefazTransport(localRequest);
    assert.equal((await transport(material)).cStat, "107");
    mode = "redirect"; const before = requests; await assert.rejects(transport(material), error => error.code === "BRIDGE_HTTP_ERROR"); assert.equal(requests, before + 1);
    mode = "malicious"; await assert.rejects(transport(material), error => error.code === "BRIDGE_INVALID_RESPONSE");
    mode = "oversized"; await assert.rejects(transport(material), error => error.code === "BRIDGE_RESPONSE_LIMIT");
    const wrongHostname = code.createSefazTransport((options, callback) => https.request({ ...options, hostname: "127.0.0.1", servername: "wrong-hostname.invalid", port, ca, agent: false }, callback));
    const beforeHostnameFailure = requests;
    await assert.rejects(wrongHostname(material), error => error.code === "BRIDGE_TLS_ERROR");
    assert.equal(requests, beforeHostnameFailure);
    const missingClient = { privateKeyPem: "", certificateChainPem: "" }; mode = "valid";
    await assert.rejects(transport(missingClient), error => error.code === "BRIDGE_TLS_ERROR");
  } finally { material.privateKeyPem = ""; material.certificateChainPem = ""; pfx.fill(0); await new Promise(resolve => server.close(resolve)); }
});
