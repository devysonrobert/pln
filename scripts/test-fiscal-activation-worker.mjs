import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { createActivationFixture } from "./test-fiscal-activation-crypto.mjs";

// Real workerd, WebCrypto, D1 and R2; every key/certificate/result is synthetic.
// No Google, Firebase or SEFAZ request is performed by this test.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), temp = await fs.mkdtemp(path.join(os.tmpdir(), "pln-activation-worker-"));
const fixture = createActivationFixture(), cnpj = "11222333000181", password = " synthetic A1 only ";
const headers = { "oai-authenticated-user-id": fixture.owner, origin: "http://pln.test" };
const entry = `
import * as companies from ${JSON.stringify(path.join(root, "app/api/fiscal/route.ts"))};
import * as certificates from ${JSON.stringify(path.join(root, "app/api/fiscal/certificates/route.ts"))};
import * as activation from ${JSON.stringify(path.join(root, "app/api/fiscal/activation/route.ts"))};
import * as connection from ${JSON.stringify(path.join(root, "app/api/fiscal/connection/route.ts"))};
import { openSefazRequest, sealSefazResponse } from ${JSON.stringify(path.join(root, "lib/fiscal-sefaz-protocol.ts"))};
import { env } from 'cloudflare:workers';
let outboundCount = 0;
globalThis.fetch = async (url, options) => {
  if (url !== ${JSON.stringify(fixture.envelope.expectedUrl)} || options?.method !== 'POST' || options?.redirect !== 'manual') throw new Error('Unexpected synthetic outbound destination');
  outboundCount++;
  const opened = await openSefazRequest(options.body, env.PLN_SYNTHETIC_BRIDGE_KEY);
  if (opened.secret.password !== ${JSON.stringify(password)} || opened.envelope.context.companyCnpj !== '${cnpj}') throw new Error('Wrong synthetic context');
  const now = new Date().toISOString();
  return Response.json(await sealSefazResponse(opened.envelope,{outcome:'available',code:'SEFAZ_107',message:'Synthetic status',cStat:'107',xMotivo:'Servico em operacao',tpAmb:'2',cUF:'35',verAplic:'SYNTHETIC',receivedAt:now,sefazTimestamp:now,durationMs:8},env.PLN_SYNTHETIC_BRIDGE_KEY));
};
export default { async fetch(request) {
  const pathname = new URL(request.url).pathname;
  if (pathname === '/synthetic-metrics') return Response.json({outboundCount});
  const route = pathname === '/api/fiscal/activation' ? activation : pathname === '/api/fiscal/connection' ? connection : pathname === '/api/fiscal/certificates' ? certificates : companies;
  return route[request.method] ? route[request.method](request) : new Response('',{status:405});
}};
`;
let worker, workerOptions;
async function request(url, body, customHeaders = headers, raw = false) {
  const response = await worker.dispatchFetch(`http://pln.test${url}`, { method: body === undefined ? "GET" : "POST", headers: { ...customHeaders, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }) });
  return { response, body: await response.json() };
}
try {
  const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: "ts", sourcefile: "activation-synthetic-worker.ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", external: ["cloudflare:workers"], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
  workerOptions = { modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-05-15", compatibilityFlags: ["nodejs_compat"], port: 0, d1Databases: ["DB"], r2Buckets: ["BUCKET"], d1Persist: path.join(temp, "db"), r2Persist: path.join(temp, "bucket"), bindings: { PLN_FISCAL_VAULT_KEY_V1: fixture.vaultKey, PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1: fixture.privatePem, PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1: fixture.publicPem, PLN_SYNTHETIC_BRIDGE_KEY: fixture.key } };
  worker = new Miniflare(workerOptions);
  let db = await worker.getD1Database("DB");
  for (const name of (await fs.readdir(path.join(root, "drizzle"))).filter(name => name.endsWith(".sql")).sort()) for (const statement of (await fs.readFile(path.join(root, "drizzle", name), "utf8")).split("--> statement-breakpoint").map(sql => sql.trim()).filter(Boolean)) await db.prepare(statement).run();
  const created = await request("/api/fiscal", { action: "create_company", requestId: randomUUID(), cnpj, legalName: "SYNTHETIC COMPANY", state: "SP" }); assert.equal(created.response.status, 200);
  const company = created.body.company, activationUrl = "/api/fiscal/activation?companyId=" + company.id;
  const input = { action: "activate", companyId: company.id, expectedCompanyRevision: company.revision, expectedActivationRevision: 0, activation: fixture.envelope };
  const initial = await request(activationUrl); assert.equal(initial.body.available, true); assert.equal(initial.body.configured, false); assert.equal(initial.body.revision, 0);
  assert.match(initial.response.headers.get("cache-control"), /no-store/);
  assert.equal((await request(activationUrl, undefined, {})).response.status, 401);
  assert.equal((await request(activationUrl + "&companyId=" + company.id)).response.status, 400);
  assert.equal((await request(activationUrl, undefined, { ...headers, "oai-authenticated-user-id": "another-owner" })).response.status, 404);
  assert.equal((await request("/api/fiscal/activation", input, { ...headers, origin: "https://other.test" })).response.status, 403);
  assert.equal((await request("/api/fiscal/activation", { ...input, huge: "x".repeat(13000) })).response.status, 413);
  assert.equal((await request("/api/fiscal/activation", { ...input, activation: JSON.stringify(fixture.envelope) })).response.status, 400);
  const raw = JSON.stringify(input);
  assert.equal((await request("/api/fiscal/activation", raw.replace('"ownerScope":', '"ownerScope":"ignored","ownerScope":'), headers, true)).response.status, 400);
  assert.equal((await request("/api/fiscal/activation", raw.replace('"action":', '"act\\u0069on":"ignored","action":'), headers, true)).response.status, 400);
  assert.equal((await request("/api/fiscal/activation", { ...input, activation: { ...fixture.envelope, schema: "pln-fiscal-bootstrap-v1" } })).response.status, 400);
  const otherHeaders = { ...headers, "oai-authenticated-user-id": "another-owner" };
  const otherCreated = await request("/api/fiscal", { action: "create_company", requestId: randomUUID(), cnpj, legalName: "OTHER SYNTHETIC", state: "SP" }, otherHeaders);
  assert.equal((await request("/api/fiscal/activation", { ...input, companyId: otherCreated.body.company.id }, otherHeaders)).response.status, 400);
  console.log("OK workerd activation API enforces identity, ownership, origin, v2 scope, exact fields, duplicates and bounded body");

  const activated = await request("/api/fiscal/activation", input); assert.equal(activated.response.status, 200, JSON.stringify(activated.body));
  assert.equal(activated.body.configured, true); assert.equal(activated.body.source, "encrypted_file"); assert.equal(activated.body.revision, 1);
  assert.equal((await request("/synthetic-metrics")).body.outboundCount, 0);
  for (const secret of [fixture.privatePem, fixture.key, fixture.vaultKey, "PRIVATE KEY", "ciphertext", "bridgeKeyBase64"]) assert.ok(!JSON.stringify(activated.body).includes(secret));
  assert.equal((await request("/api/fiscal/activation", input)).response.status, 409);
  console.log("OK real WebCrypto opens the Node-produced file, persists ciphertext and never performs a SEFAZ test on activation");

  await worker.dispose(); worker = new Miniflare(workerOptions); db = await worker.getD1Database("DB");
  const resumed = await request(activationUrl); assert.equal(resumed.body.configured, true); assert.equal(resumed.body.revision, 1);
  assert.equal((await request("/synthetic-metrics")).body.outboundCount, 0);
  console.log("OK activation survives complete workerd restart with persisted D1 and the durable runtime key");

  const keyFile = path.join(temp, "synthetic.key"), certFile = path.join(temp, "synthetic.crt"), pfxFile = path.join(temp, "synthetic.p12");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyFile, "-out", certFile, "-days", "2", "-subj", "/CN=PLN SYNTHETIC ONLY/O=NOT ICP-BRASIL", "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "keyUsage=critical,digitalSignature,keyEncipherment", "-addext", `subjectAltName=otherName:2.16.76.1.3.3;UTF8:${cnpj}`], { stdio: "ignore" });
  execFileSync("openssl", ["pkcs12", "-export", "-inkey", keyFile, "-in", certFile, "-out", pfxFile, "-passout", "env:PLN_SYNTHETIC_PASSWORD", "-iter", "2048"], { env: { ...process.env, PLN_SYNTHETIC_PASSWORD: password }, stdio: "ignore" });
  const form = new FormData(); for (const [name, value] of Object.entries({ companyId: company.id, expectedRevision: "1", requestId: randomUUID(), password, consentVersion: "a1-vault-v1", consentAcknowledged: "true" })) form.set(name, value);
  form.set("file", new File([await fs.readFile(pfxFile)], "synthetic.p12"));
  const upload = new Request("http://pln.test/api/fiscal/certificates", { method: "POST", headers, body: form });
  const uploadResponse = await worker.dispatchFetch(upload.url, { method: "POST", headers: Object.fromEntries(upload.headers), body: await upload.arrayBuffer() });
  const linked = await uploadResponse.json(); assert.equal(uploadResponse.status, 200, JSON.stringify(linked));
  const status = await request("/api/fiscal/connection?companyId=" + company.id); assert.equal(status.body.status, "ready_to_test");
  const tested = await request("/api/fiscal/connection", { action: "test_status", companyId: company.id, expectedRevision: linked.company.revision, expectedCertificateId: linked.certificate.id, requestId: randomUUID(), consentVersion: "sefaz-status-v1", consentAcknowledged: true });
  assert.equal(tested.response.status, 200, JSON.stringify(tested.body)); assert.equal(tested.body.status, "verified"); assert.equal(tested.body.lastCheck.result.cStat, "107"); assert.equal(tested.body.authorizationEnabled, false);
  assert.equal((await request("/synthetic-metrics")).body.outboundCount, 1);
  const persisted = JSON.stringify((await db.prepare("SELECT * FROM fiscal_connector_activations").all()).results);
  for (const secret of [fixture.privatePem, fixture.key, fixture.vaultKey, password, "bridgeKeyBase64"]) assert.ok(!persisted.includes(secret));
  console.log("OK persisted activation powers the existing A1-to-bridge status protocol without enabling invoice issuance");
  console.log("Activation workerd integration passed. All credentials and remote results were synthetic.");
} finally { await worker?.dispose(); await fs.rm(temp, { recursive: true, force: true }); }
