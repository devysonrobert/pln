import assert from "node:assert/strict";
import { test, after } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "pln-roots-test-"));
const bundle = path.join(temporary, "roots.cjs");
await build({ stdin: { contents: [`export * from ${JSON.stringify(path.join(root, "src/transport.ts"))};`, `export * from ${JSON.stringify(path.join(root, "src/sefaz-extra-roots.ts"))};`].join("\n"), resolveDir: root, loader: "ts" }, bundle: true, platform: "node", target: "node22", format: "cjs", outfile: bundle, logLevel: "silent" });
const code = createRequire(import.meta.url)(bundle);
after(async () => { await fs.rm(temporary, { recursive: true, force: true }); });

const pinned = {
  "e57b7e6f150c419102e8d5c055729ff967b9d1a829bf00cec89ca604ebf4a86f": "CN=Root YR",
  "f27095d0b40df765599404011cf8b167da06260e81dda727f163ef08221071e4": "CN=AC SERPRO AR46 OV TLS CA 2025",
};
const fingerprint = c => c.fingerprint256.replaceAll(":", "").toLowerCase();

test("certificados extras: exatamente os fixados, íntegros e na lista de confiança da ponte", () => {
  const certs = code.SEFAZ_EXTRA_ROOTS.map(pem => new X509Certificate(pem));
  assert.deepEqual(certs.map(fingerprint).sort(), Object.keys(pinned).sort());
  for (const c of certs) assert.match(c.subject, new RegExp(pinned[fingerprint(c)]));
  const yr = certs.find(c => /Root YR/.test(c.subject));
  assert.ok(yr.verify(yr.publicKey), "ISRG Root YR é autoassinada");
  const r46 = rootCertificates.map(p => new X509Certificate(p)).find(c => /GlobalSign Root R46/.test(c.subject));
  const serpro = certs.find(c => /SERPRO/.test(c.subject));
  assert.ok(r46 && serpro.verify(r46.publicKey), "intermediário SERPRO assinado pela GlobalSign Root R46 do Node");
  assert.equal(code.SEFAZ_TRUSTED_CA.length, rootCertificates.length + 2);
  assert.ok(rootCertificates.every(p => code.SEFAZ_TRUSTED_CA.includes(p)), "a lista padrão do Node continua inteira");
});

test("pista de erro do servidor: só texto seguro, curto, sem marcação", () => {
  const iis = `<!DOCTYPE html><html><head><title>403 - Forbidden: Access is denied.</title></head><body><h2>403 - Forbidden</h2><script>x</script></body></html>`;
  assert.equal(code.errorBodyHint(iis), "403 - Forbidden: Access is denied.");
  assert.equal(code.safeHint("a\u0000b <c> \"d\" 'e' ção"), "a b c d e cao");
  assert.ok(code.errorBodyHint("x".repeat(5000)).length <= 160);
});
