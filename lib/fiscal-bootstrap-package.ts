import { zipSync, type Zippable } from "fflate";
import { CatalogError } from "./catalog-auth";
import assets from "./generated/fiscal-bootstrap-assets.json";

const PROJECT_ID = "pln-erp---sp", REGION = "southamerica-east1";
const SITE_ID = "appgprj_6af209a2f3d48191b9c98a6be196e4ae";
const encoder = new TextEncoder();
const allowedFiles = ["lib/index.cjs", "package.json", "package-lock.json", "activation.mjs", "bootstrap.mjs", "preparar.sh", "firebase.json", "INSTRUCOES.txt"];
const MAX_ASSETS_BYTES = 2 * 1024 * 1024;
const unavailable = () => new CatalogError("O pacote de ativação está temporariamente indisponível. Atualize a conexão e tente novamente.", 503);

async function sha256(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), byte => byte.toString(16).padStart(2, "0")).join("");
}
function fromBase64(value: string): Uint8Array {
  const decoded = atob(value);
  if (btoa(decoded) !== value) throw unavailable();
  return Uint8Array.from(decoded, char => char.charCodeAt(0));
}
async function publicRecipient(pem: string, expectedFingerprint: string) {
  if (typeof pem !== "string" || pem.length > 8192 || !/^[a-f0-9]{64}$/.test(expectedFingerprint)) throw unavailable();
  const match = /^-----BEGIN PUBLIC KEY-----\s+([A-Za-z0-9+/=\s]+)\s+-----END PUBLIC KEY-----\s*$/.exec(pem);
  if (!match) throw unavailable();
  const der = fromBase64(match[1].replace(/\s/g, ""));
  const key = await crypto.subtle.importKey("spki", der as BufferSource, { name: "RSA-OAEP", hash: "SHA-256" }, true, ["encrypt"]);
  const algorithm = key.algorithm as RsaHashedKeyAlgorithm;
  if (key.type !== "public" || algorithm.name !== "RSA-OAEP" || algorithm.modulusLength < 3072 || algorithm.modulusLength > 8192) throw unavailable();
  const canonical = new Uint8Array(await crypto.subtle.exportKey("spki", key));
  const fingerprint = await sha256(canonical);
  if (fingerprint !== expectedFingerprint) throw unavailable();
  const encoded = btoa(String.fromCharCode(...canonical));
  return { fingerprint, bytes: encoder.encode(`-----BEGIN PUBLIC KEY-----\n${encoded.match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----\n`) };
}

/** Public code snapshot plus the persistent recipient public key. No filesystem,
 * env traversal, private key, certificate or bridge secret is used by this module. */
export async function buildFiscalBootstrapPackage(publicKeyPem: string, publicKeyFingerprintSha256: string, ownerScope: string, siteId: string) {
  try {
    if (siteId !== SITE_ID || !/^[a-f0-9]{64}$/.test(ownerScope)) throw unavailable();
    if (assets.schema !== "pln-sefaz-public-assets-v1" || assets.siteId !== SITE_ID || assets.projectId !== PROJECT_ID || assets.region !== REGION || assets.sourceCommit !== null || !/^\d+\.\d+\.\d+$/.test(assets.firebaseCliVersion) || assets.files.length !== allowedFiles.length) throw unavailable();
    const recipient = await publicRecipient(publicKeyPem, publicKeyFingerprintSha256);
    const files: { path: string; bytes: Uint8Array; sha256: string; executable: boolean }[] = [];
    let totalBytes = 0;
    for (const [index, file] of assets.files.entries()) {
      if (file.path !== allowedFiles[index] || typeof file.contentBase64 !== "string" || file.contentBase64.length > MAX_ASSETS_BYTES * 2 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw unavailable();
      const bytes = fromBase64(file.contentBase64);
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_ASSETS_BYTES || await sha256(bytes) !== file.sha256) throw unavailable();
      files.push({ path: file.path, bytes, sha256: file.sha256, executable: file.path === "preparar.sh" });
    }
    files.push({ path: "provisionamento-public.pem", bytes: recipient.bytes, sha256: await sha256(recipient.bytes), executable: false });
    const manifest = {
      schema: "pln-sefaz-package-v1", siteId: SITE_ID, ownerScope, projectId: PROJECT_ID, sourceCommit: null,
      firebaseCliVersion: assets.firebaseCliVersion, publicKeyFingerprintSha256: recipient.fingerprint,
      files: files.map(file => ({ path: file.path, sha256: file.sha256 })),
    };
    const entries: Zippable = {};
    for (const file of files) entries[`pln-sefaz-bootstrap/${file.path}`] = [file.bytes, { os: 3, attrs: ((file.executable ? 0o100755 : 0o100644) << 16) >>> 0, mtime: new Date("2000-01-01T00:00:00Z") }];
    entries["pln-sefaz-bootstrap/manifest.json"] = [encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`), { os: 3, attrs: (0o100644 << 16) >>> 0, mtime: new Date("2000-01-01T00:00:00Z") }];
    const bytes = zipSync(entries, { level: 6 });
    return { bytes, filename: "pln-sefaz-bootstrap.zip", sha256: await sha256(bytes), publicKeyFingerprintSha256: recipient.fingerprint };
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw unavailable();
  }
}
