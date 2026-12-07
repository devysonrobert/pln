import { createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes, constants } from "node:crypto";

export const PROJECT_ID = "pln-erp---sp";
export const SITE_ID = "appgprj_6af209a2f3d48191b9c98a6be196e4ae";
export const REGION = "southamerica-east1";
export const FUNCTION_NAME = "sefazHomologationStatus";
export const SECRET_NAME = "PLN_FISCAL_BRIDGE_KEY_V1";
export const EXPECTED_URL = `https://${REGION}-${PROJECT_ID}.cloudfunctions.net/${FUNCTION_NAME}`;
export const SCHEMA = "pln-fiscal-bootstrap-v2";

export function provisionPublicKey(pem) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 3072) throw new Error("A chave pública de provisionamento precisa ser RSA de ao menos 3072 bits.");
  const der = key.export({ type: "spki", format: "der" });
  return { key, fingerprint: createHash("sha256").update(der).digest("hex"), pem: key.export({ type: "spki", format: "pem" }) };
}

export function validateBridgeKey(raw) {
  if (!Buffer.isBuffer(raw) || raw.length !== 44 || !/^[A-Za-z0-9+/]{43}=$/.test(raw.toString("ascii"))) throw new Error("A versão do segredo não possui o formato esperado; ela não foi alterada.");
  const decoded = Buffer.from(raw.toString("ascii"), "base64");
  try { if (decoded.length !== 32 || decoded.toString("base64") !== raw.toString("ascii")) throw new Error("A versão do segredo não possui o formato esperado; ela não foi alterada."); }
  finally { decoded.fill(0); }
}

// The exact ordered header is the AES-GCM AAD. Never re-serialize a caller supplied
// arbitrary object when opening: reconstruct these fields in this order.
export function activationHeader(publicKeyFingerprintSha256, secretVersion, createdAt, ownerScope) {
  if (!/^[a-f0-9]{64}$/.test(publicKeyFingerprintSha256) || !/^[a-f0-9]{64}$/.test(ownerScope ?? "") || !/^[1-9][0-9]*$/.test(secretVersion) || new Date(createdAt).toISOString() !== createdAt) throw new Error("Metadados de ativação inválidos.");
  return {
    schema: SCHEMA, siteId: SITE_ID, ownerScope, projectId: PROJECT_ID, region: REGION, functionName: FUNCTION_NAME,
    expectedUrl: EXPECTED_URL, secretName: SECRET_NAME, secretVersion,
    publicKeyFingerprintSha256, createdAt,
  };
}

export function sealActivation(rawBridgeKey, publicKeyPem, secretVersion, createdAt = new Date().toISOString(), ownerScope) {
  validateBridgeKey(rawBridgeKey);
  const { key, fingerprint } = provisionPublicKey(publicKeyPem);
  const header = activationHeader(fingerprint, secretVersion, createdAt, ownerScope);
  const aad = Buffer.from(JSON.stringify(header), "utf8");
  const encryptionKey = randomBytes(32), iv = randomBytes(12);
  const plain = Buffer.from(JSON.stringify({ ...header, bridgeKeyBase64: rawBridgeKey.toString("ascii") }), "utf8");
  try {
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv, { authTagLength: 16 });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const wrappedKey = publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256", oaepLabel: aad }, encryptionKey);
    return { ...header, encryption: { algorithm: "AES-256-GCM", keyWrapping: "RSA-OAEP-SHA256", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), wrappedKey: wrappedKey.toString("base64"), ciphertext: ciphertext.toString("base64") } };
  } finally { encryptionKey.fill(0); plain.fill(0); }
}
