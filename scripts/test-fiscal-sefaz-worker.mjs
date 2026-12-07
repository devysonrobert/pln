import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

// Real workerd, D1, R2 and crypto; synthetic A1 and simulated remote connector.
// No network request is sent to Firebase or SEFAZ by this test.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "pln-sefaz-worker-"));
const owner = "synthetic-sefaz-owner", cnpj = "11222333000181";
const password = " synthetic A1 - never a real certificate ";
const bridgeUrl = "https://southamerica-east1-pln-erp---sp.cloudfunctions.net/sefazHomologationStatus"; // Intercepted below; never requested over the network.
const bridgeKey = randomBytes(32).toString("base64"), vaultKey = randomBytes(32).toString("base64");
const headers = { "oai-authenticated-user-id": owner, origin: "http://pln.test" };
const entry = `
import * as companies from ${JSON.stringify(path.join(root, "app/api/fiscal/route.ts"))};
import * as certificates from ${JSON.stringify(path.join(root, "app/api/fiscal/certificates/route.ts"))};
import * as connection from ${JSON.stringify(path.join(root, "app/api/fiscal/connection/route.ts"))};
import { openSefazRequest, sealSefazResponse } from ${JSON.stringify(path.join(root, "lib/fiscal-sefaz-protocol.ts"))};
import { env } from 'cloudflare:workers';
let outboundCount = 0;
globalThis.fetch = async function(input, options) {
  if (input !== env.PLN_FISCAL_BRIDGE_URL || options?.method !== 'POST' || options?.redirect !== 'manual') throw new Error('Unexpected test outbound destination');
  outboundCount++;
  const opened = await openSefazRequest(options.body, env.PLN_FISCAL_BRIDGE_KEY_V1);
  if (opened.envelope.context.companyCnpj !== '${cnpj}' || opened.secret.password !== ${JSON.stringify(password)}) throw new Error('Wrong test context');
  const now = new Date().toISOString();
  const result = {outcome:'available',code:'SEFAZ_107',message:'Consulta sintética',cStat:'107',xMotivo:'Servico em operacao',tpAmb:'2',cUF:'35',verAplic:'TEST-4',receivedAt:now,sefazTimestamp:now,durationMs:12};
  return Response.json(await sealSefazResponse(opened.envelope, result, env.PLN_FISCAL_BRIDGE_KEY_V1));
};
export default { async fetch(request) {
  const path = new URL(request.url).pathname;
  if (path === '/synthetic-metrics') return Response.json({outboundCount});
  const route = path === '/api/fiscal/connection' ? connection : path === '/api/fiscal/certificates' ? certificates : companies;
  return route[request.method] ? route[request.method](request) : new Response('',{status:405});
}};
`;
let worker;
async function jsonRequest(url, body, customHeaders = headers) {
  const response = await worker.dispatchFetch(`http://pln.test${url}`, { method: body ? "POST" : "GET", headers: { ...customHeaders, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { response, body: await response.json() };
}
try {
  const key = path.join(temp, "synthetic.key"), cert = path.join(temp, "synthetic.crt"), pfx = path.join(temp, "synthetic.p12");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=PLN SYNTHETIC ONLY/O=NOT ICP-BRASIL", "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "keyUsage=critical,digitalSignature,keyEncipherment", "-addext", `subjectAltName=otherName:2.16.76.1.3.3;UTF8:${cnpj}`], { stdio: "ignore" });
  execFileSync("openssl", ["pkcs12", "-export", "-inkey", key, "-in", cert, "-out", pfx, "-passout", "env:PLN_SYNTHETIC_PASSWORD", "-iter", "2048"], { env: { ...process.env, PLN_SYNTHETIC_PASSWORD: password }, stdio: "ignore" });
  const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: "ts", sourcefile: "sefaz-synthetic-worker.ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", external: ["cloudflare:workers"], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
  worker = new Miniflare({ modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"], port: 0, d1Databases: ["DB"], r2Buckets: ["BUCKET"], bindings: { PLN_FISCAL_VAULT_KEY_V1: vaultKey, PLN_FISCAL_BRIDGE_KEY_V1: bridgeKey, PLN_FISCAL_BRIDGE_URL: bridgeUrl } });
  const db = await worker.getD1Database("DB"), bucket = await worker.getR2Bucket("BUCKET");
  for (const name of (await fs.readdir(path.join(root, "drizzle"))).filter(name => name.endsWith(".sql")).sort()) for (const statement of (await fs.readFile(path.join(root, "drizzle", name), "utf8")).split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean)) await db.prepare(statement).run();
  const created = await jsonRequest("/api/fiscal", { action: "create_company", requestId: randomUUID(), cnpj, legalName: "SYNTHETIC COMPANY", state: "SP" }); assert.equal(created.response.status, 200);
  const company = created.body.company;
  const form = new FormData();
  for (const [field, value] of Object.entries({ companyId: company.id, expectedRevision: "1", requestId: randomUUID(), password, consentVersion: "a1-vault-v1", consentAcknowledged: "true" })) form.set(field, value);
  form.set("file", new File([await fs.readFile(pfx)], "synthetic.p12"));
  const multipart = new Request("http://pln.test/api/fiscal/certificates", { method: "POST", headers, body: form });
  const response = await worker.dispatchFetch(multipart.url, { method: "POST", headers: Object.fromEntries(multipart.headers), body: await multipart.arrayBuffer() });
  const linked = await response.json(); assert.equal(response.status, 200, JSON.stringify(linked));
  const input = { action: "test_status", requestId: randomUUID(), companyId: company.id, expectedRevision: linked.company.revision, expectedCertificateId: linked.certificate.id, consentVersion: "sefaz-status-v1", consentAcknowledged: true };
  const url = "/api/fiscal/connection?companyId=" + company.id;
  assert.equal((await jsonRequest(url)).body.status, "ready_to_test");
  assert.equal((await jsonRequest("/api/fiscal/connection", input, {})).response.status, 401);
  assert.equal((await jsonRequest("/api/fiscal/connection", input, { ...headers, origin: "https://other.test" })).response.status, 403);
  assert.equal((await jsonRequest(url, null, { "oai-authenticated-user-id": "other-owner" })).response.status, 404);
  assert.equal((await jsonRequest("/api/fiscal/connection", { ...input, xml: "not allowed" })).response.status, 400);
  assert.equal((await jsonRequest("/api/fiscal/connection", { ...input, huge: "x".repeat(5000) })).response.status, 413);
  console.log("OK workerd connection API enforces identity, owner, origin, operation and input size");
  const tested = await jsonRequest("/api/fiscal/connection", input); assert.equal(tested.response.status, 200, JSON.stringify(tested.body));
  assert.equal(tested.body.status, "verified"); assert.equal(tested.body.lastCheck.result.cStat, "107"); assert.equal(tested.body.authorizationEnabled, false);
  assert.equal(tested.body.lastCheck.certificateFingerprint, linked.certificate.fingerprintSha256);
  const repeated = await jsonRequest("/api/fiscal/connection", input); assert.equal(repeated.response.status, 200); assert.equal(repeated.body.lastCheck.id, tested.body.lastCheck.id);
  assert.equal((await jsonRequest("/api/fiscal/connection", { ...input, requestId: randomUUID() })).response.status, 409);
  assert.equal((await jsonRequest("/synthetic-metrics")).body.outboundCount, 1);
  const records = JSON.stringify((await db.prepare("SELECT * FROM fiscal_sefaz_checks").all()).results);
  assert.ok(!records.includes(password)); assert.ok(!records.includes(vaultKey)); assert.ok(!records.includes(bridgeKey));
  assert.equal((await bucket.list()).objects.length, 1);
  console.log("OK real workerd crypto opens the synthetic vault and exchanges authenticated encrypted status without duplicate dispatch");
  const unlink = await jsonRequest("/api/fiscal/certificates", { action: "unlink_certificate", companyId: company.id, certificateId: linked.certificate.id, expectedRevision: linked.company.revision, requestId: randomUUID() });
  assert.equal(unlink.response.status, 200);
  const after = await jsonRequest(url); assert.equal(after.body.status, "certificate_missing"); assert.equal(after.body.lastCheck.isCurrent, false); assert.equal(after.body.history.length, 1);
  console.log("OK unlink invalidates connection evidence while preserving the audit history");
  console.log("SEFAZ workerd integration passed. Remote response was simulated; no SEFAZ call was made.");
} finally { await worker?.dispose(); await fs.rm(temp, { recursive: true, force: true }); }
