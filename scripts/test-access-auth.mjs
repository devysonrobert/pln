import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
function load(relative) {
  const filename = path.join(root, relative), module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new vm.Script(`(function(require,module,exports){${source}\n})`, { filename }).runInThisContext()(require, module, module.exports);
  return module.exports;
}
const { verifyAccessRequest, withIdentity, parseOwnerMap } = load("lib/access-auth.ts");

const team = "https://pln.cloudflareaccess.com", aud = "aud-tag-123";
const env = { CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: aud, PLN_OWNER_MAP: JSON.stringify({ "Ze@Example.com": "user-legacy-1" }) };
const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
let certFetches = 0;
globalThis.fetch = async url => { certFetches++; assert.equal(String(url), `${team}/cdn-cgi/access/certs`); return new Response(JSON.stringify({ keys: [jwk] })); };

const b64u = data => Buffer.from(data).toString("base64url");
async function token(payload, { key = pair.privateKey, kid = "k1", alg = "RS256" } = {}) {
  const head = b64u(JSON.stringify({ alg, kid })), body = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(new Uint8Array(sig))}`;
}
const now = Math.floor(Date.now() / 1000);
const good = { aud: [aud], iss: team, exp: now + 600, nbf: now - 10, email: "ze@example.com" };
const req = t => new Request("https://app.example/x", { headers: t ? { "cf-access-jwt-assertion": t } : {} });
const check = async (t, expected) => { const r = await verifyAccessRequest(req(t), env); assert.equal(r.ok ? "ok" : r.reason, expected); return r; };

const ok = await check(await token(good), "ok");
assert.deepEqual(ok.identity, { ownerId: "user-legacy-1", email: "ze@example.com" });
await check(null, "missing_token");
await check("a.b", "malformed_token");
await check(await token(good, { alg: "HS256" }), "malformed_token");
await check(await token(good, { key: other.privateKey }), "bad_signature");
await check(await token({ ...good, aud: "outro" }), "bad_audience");
await check(await token({ ...good, iss: "https://evil.cloudflareaccess.com" }), "bad_issuer");
await check(await token({ ...good, exp: now - 3600 }), "expired");
await check(await token({ ...good, nbf: now + 3600 }), "not_yet_valid");
await check(await token({ ...good, email: "intruso@example.com" }), "email_not_mapped");
await check(await token(good, { kid: "k2" }), "unknown_key");
assert.ok(certFetches <= 3, "JWKS is cached");
assert.equal((await verifyAccessRequest(req(await token(good)), { ...env, PLN_OWNER_MAP: "[]" })).reason, "access_not_configured");
assert.equal((await verifyAccessRequest(req(await token(good)), { ...env, CF_ACCESS_TEAM_DOMAIN: "https://evil.com" })).reason, "access_not_configured");
assert.equal(parseOwnerMap('{"a@b":""}'), null);

const spoofed = new Request("https://app.example/x", { headers: { "oai-authenticated-user-id": "attacker", "oai-authenticated-user-full-name": "x" } });
const stripped = withIdentity(spoofed, null);
assert.equal(stripped.headers.get("oai-authenticated-user-id"), null);
assert.equal(stripped.headers.get("oai-authenticated-user-full-name"), null);
const injected = withIdentity(spoofed, ok.identity);
assert.equal(injected.headers.get("oai-authenticated-user-id"), "user-legacy-1");
assert.equal(injected.headers.get("oai-authenticated-user-full-name"), null);
console.log("access-auth: all checks passed");
