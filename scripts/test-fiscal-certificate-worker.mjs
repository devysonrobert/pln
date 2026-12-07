import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

// Uses only synthetic certificates, ephemeral D1/R2 and a disposable vault key.
// This is a runtime test, not a connection to SEFAZ or an ICP-Brasil trust test.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "pln-fiscal-worker-"));
const owner = "synthetic-vault-owner", other = "synthetic-vault-other";
const cnpj = "11222333000181", secondCnpj = "44555666000181";
const password = " synthetic A1 password with spaces ";
let worker;
const headers = { "oai-authenticated-user-id": owner, Origin: "http://pln.test" };
const entry = `
import * as companies from ${JSON.stringify(path.join(root, "app/api/fiscal/route.ts"))};
import * as certificates from ${JSON.stringify(path.join(root, "app/api/fiscal/certificates/route.ts"))};
export default { async fetch(request) {
  const handlers = new URL(request.url).pathname === '/api/fiscal/certificates' ? certificates : companies;
  const handler = handlers[request.method];
  return handler ? handler(request) : new Response('Method not allowed', { status: 405 });
}};
`;

async function jsonRequest(url, body, customHeaders = headers) {
  const response = await worker.dispatchFetch(`http://pln.test${url}`, {
    method: "POST", headers: { ...customHeaders, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { response, body: await response.json() };
}
async function getWorkspace(companyId, actor = owner) {
  const response = await worker.dispatchFetch("http://pln.test/api/fiscal/certificates?companyId=" + companyId, { headers: { "oai-authenticated-user-id": actor } });
  return { response, body: await response.json() };
}
let file;
async function upload(company, options = {}) {
  const data = new FormData();
  data.set("companyId", company.id); data.set("expectedRevision", String(options.revision ?? company.revision));
  data.set("requestId", options.requestId ?? randomUUID());
  data.set("file", new File([options.bytes ?? file], "synthetic.p12", { type: "application/x-pkcs12" }));
  data.set("password", options.password ?? password);
  data.set("consentVersion", "a1-vault-v1"); data.set("consentAcknowledged", "true");
  if (options.duplicatePassword) data.append("password", "duplicate");
  // Serialize with the native client Request first: Miniflare's undici version
  // must receive actual multipart bytes, not another realm's FormData object.
  const transport = new Request("http://pln.test/api/fiscal/certificates", { method: "POST", headers: options.headers ?? headers, body: data });
  const response = await worker.dispatchFetch(transport.url, { method: "POST", headers: Object.fromEntries(transport.headers), body: await transport.arrayBuffer() });
  return { response, body: await response.json() };
}

try {
  const keyPath = path.join(temp, "synthetic.key"), certPath = path.join(temp, "synthetic.crt"), pfxPath = path.join(temp, "synthetic.p12");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath,
    "-days", "2", "-subj", "/CN=PLN SYNTHETIC CERTIFICATE - NOT ICP-BRASIL/O=TEST ONLY",
    "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "keyUsage=critical,digitalSignature,keyEncipherment",
    "-addext", `subjectAltName=otherName:2.16.76.1.3.3;UTF8:${cnpj}`], { stdio: "ignore" });
  execFileSync("openssl", ["pkcs12", "-export", "-inkey", keyPath, "-in", certPath, "-out", pfxPath, "-passout", "env:PLN_SYNTHETIC_CERT_PASSWORD", "-iter", "2048"], { env: { ...process.env, PLN_SYNTHETIC_CERT_PASSWORD: password }, stdio: "ignore" });
  file = await fs.readFile(pfxPath);
  const bundled = await build({ stdin: { contents: entry, resolveDir: root, sourcefile: "synthetic-worker-entry.ts", loader: "ts" },
    bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", external: ["cloudflare:workers"],
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
  worker = new Miniflare({ modules: true, script: bundled.outputFiles[0].text, compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"],
    bindings: { PLN_FISCAL_VAULT_KEY_V1: randomBytes(32).toString("base64") }, d1Databases: ["DB"], r2Buckets: ["BUCKET"], port: 0 });
  const database = await worker.getD1Database("DB"), bucket = await worker.getR2Bucket("BUCKET");
  for (const name of (await fs.readdir(path.join(root, "drizzle"))).filter(name => name.endsWith(".sql")).sort()) {
    for (const statement of (await fs.readFile(path.join(root, "drizzle", name), "utf8")).split("--> statement-breakpoint").map(value => value.trim()).filter(Boolean)) await database.prepare(statement).run();
  }
  const created = await jsonRequest("/api/fiscal", { action: "create_company", requestId: randomUUID(), cnpj, legalName: "EMPRESA FICTICIA - TESTE", state: "SP" });
  assert.equal(created.response.status, 200, JSON.stringify(created.body));
  const company = created.body.company;
  const createdSecond = await jsonRequest("/api/fiscal", { action: "create_company", requestId: randomUUID(), cnpj: secondCnpj, legalName: "OUTRA FICTICIA", state: "SC" });
  assert.equal(createdSecond.response.status, 200, JSON.stringify(createdSecond.body));
  const initial = await getWorkspace(company.id);
  assert.equal(initial.response.status, 200); assert.equal(initial.body.vaultAvailable, true); assert.equal(initial.body.certificate, null);
  assert.equal((await getWorkspace(company.id, other)).response.status, 404);
  assert.equal((await upload(company, { headers: {} })).response.status, 401);
  assert.equal((await upload(company, { headers: { ...headers, Origin: "https://other.test" } })).response.status, 403);
  assert.equal((await upload(company, { duplicatePassword: true })).response.status, 400);
  const oversized = await upload(company, { bytes: new Uint8Array(129 * 1024) });
  assert.equal(oversized.response.status, 413, JSON.stringify(oversized.body));
  console.log("OK workerd enforces authentication, owner isolation, origin, form fields and byte limits");

  const wrongPassword = await upload(company, { password: "wrong-synthetic-password" });
  assert.equal(wrongPassword.response.status, 400, JSON.stringify(wrongPassword.body));
  const wrongCompany = await upload(createdSecond.body.company);
  assert.equal(wrongCompany.response.status, 400, JSON.stringify(wrongCompany.body));
  assert.equal((await bucket.list()).objects.length, 0);
  console.log("OK real PKCS#12 rejects wrong password and CNPJ without storing a blob");

  const requestId = randomUUID(), started = performance.now();
  const linked = await upload(company, { requestId });
  const elapsed = Math.round(performance.now() - started);
  assert.equal(linked.response.status, 200, JSON.stringify(linked.body));
  assert.equal(linked.body.company.revision, 2); assert.equal(linked.body.company.connection.certificateConfigured, true);
  assert.equal(linked.body.company.connection.status, "not_configured");
  assert.equal(linked.body.certificate.certificateCnpj, cnpj); assert.equal(linked.body.certificate.keyPairVerified, true);
  assert.equal(linked.body.certificate.chainTrust, "not_checked"); assert.equal(linked.body.certificate.revocationStatus, "not_checked"); assert.equal(linked.body.certificate.sefazConnected, false);
  assert.equal(linked.response.headers.get("cache-control"), "private, no-store");
  const replay = await upload(company, { requestId });
  assert.equal(replay.response.status, 200); assert.equal(replay.body.certificate.id, linked.body.certificate.id); assert.equal(replay.body.company.revision, 2);
  const objects = await bucket.list(); assert.equal(objects.objects.length, 1);
  const ciphertext = await (await bucket.get(objects.objects[0].key)).text();
  assert.ok(!ciphertext.includes(password)); assert.ok(!ciphertext.includes(file.toString("base64")));
  const rows = await database.prepare("SELECT * FROM fiscal_certificates").all();
  assert.ok(!JSON.stringify(rows.results).includes(password)); assert.ok(!JSON.stringify(rows.results).includes(file.toString("base64")));
  const publicResult = JSON.stringify((await getWorkspace(company.id)).body);
  assert.ok(!/objectKey|cipherSha256|pfxSha256|payloadHash|password|pfxBytes|privateKey/.test(publicResult));
  assert.ok(!publicResult.includes(objects.objects[0].key));
  console.log(`OK real workerd validates RSA pair, stores ciphertext only and replays idempotently (${elapsed} ms)`);

  const replaced = await upload(linked.body.company);
  assert.equal(replaced.response.status, 200, JSON.stringify(replaced.body));
  assert.notEqual(replaced.body.certificate.id, linked.body.certificate.id); assert.equal(replaced.body.company.revision, 3);
  assert.equal((await bucket.list()).objects.length, 1);
  const active = await database.prepare("SELECT COUNT(*) AS n FROM fiscal_certificates WHERE status='active'").first(); assert.equal(active.n, 1);
  const unlinkCommand = { action: "unlink_certificate", companyId: company.id, certificateId: replaced.body.certificate.id, expectedRevision: 3, requestId: randomUUID() };
  const unlinked = await jsonRequest("/api/fiscal/certificates", unlinkCommand);
  assert.equal(unlinked.response.status, 200, JSON.stringify(unlinked.body)); assert.equal(unlinked.body.company.revision, 4); assert.equal(unlinked.body.certificate, null);
  assert.equal((await jsonRequest("/api/fiscal/certificates", unlinkCommand)).response.status, 200);
  assert.equal((await bucket.list()).objects.length, 0);
  assert.equal((await getWorkspace(company.id)).body.history.length, 2);
  console.log("OK workerd replacement and unlink preserve history, isolate companies and remove inactive ciphertext");
  console.log("Fiscal certificate runtime integration passed; SEFAZ was never contacted.");
} finally {
  await worker?.dispose();
  await fs.rm(temp, { recursive: true, force: true });
}
