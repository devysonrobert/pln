/**
 * Cloudflare Access gate for the self-hosted PLN Worker.
 *
 * The app code (51 files) reads identity from the `oai-authenticated-user-*`
 * headers that ChatGPT Sites injected. To keep owner_id unchanged (the fiscal
 * vault binds ownerId into AES-GCM additional data), this gate:
 *   1. strips any client-supplied identity headers (anti-spoofing);
 *   2. verifies the Access JWT (RS256, aud, iss, exp/nbf) against the team JWKS;
 *   3. maps the verified e-mail to the legacy owner id from PLN_OWNER_MAP;
 *   4. re-injects the identity headers for the existing app code.
 */

export const IDENTITY_HEADERS = [
  "oai-authenticated-user-id",
  "oai-authenticated-user-email",
  "oai-authenticated-user-full-name",
  "oai-authenticated-user-full-name-encoding",
] as const;

const ACCESS_JWT_HEADER = "cf-access-jwt-assertion";
const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;

export type AccessEnv = {
  /** Team domain, e.g. "https://pln.cloudflareaccess.com". */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application. */
  CF_ACCESS_AUD?: string;
  /** JSON object: { "email@dominio": "legacy-owner-id" }. */
  PLN_OWNER_MAP?: string;
};

export type AccessIdentity = { ownerId: string; email: string };

export type AccessResult =
  | { ok: true; identity: AccessIdentity }
  | { ok: false; status: 401 | 403 | 500; reason: string };

type Jwk = JsonWebKey & { kid?: string };
type JwtHeader = { alg?: string; kid?: string };
type JwtPayload = {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
};

let jwksCache: { domain: string; fetchedAt: number; keys: Map<string, CryptoKey> } | null = null;

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson<T>(segment: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as T;
  } catch {
    return null;
  }
}

function normalizeTeamDomain(raw: string): string | null {
  try {
    const url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".cloudflareaccess.com")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function loadKeys(domain: string, forceRefresh: boolean): Promise<Map<string, CryptoKey>> {
  const now = Date.now();
  if (!forceRefresh && jwksCache && jwksCache.domain === domain && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const response = await fetch(`${domain}/cdn-cgi/access/certs`, { cf: { cacheTtl: 300 } } as RequestInit);
  if (!response.ok) throw new Error(`Access certs HTTP ${response.status}`);
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(jwk.kid, key);
  }
  jwksCache = { domain, fetchedAt: now, keys };
  return keys;
}

export function parseOwnerMap(raw: string | undefined): Map<string, string> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const map = new Map<string, string>();
    for (const [email, owner] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof owner !== "string" || !owner || owner.length > 256) return null;
      map.set(email.trim().toLowerCase(), owner);
    }
    return map.size ? map : null;
  } catch {
    return null;
  }
}

export async function verifyAccessRequest(request: Request, env: AccessEnv): Promise<AccessResult> {
  const domain = env.CF_ACCESS_TEAM_DOMAIN ? normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN) : null;
  const aud = env.CF_ACCESS_AUD?.trim();
  const owners = parseOwnerMap(env.PLN_OWNER_MAP);
  if (!domain || !aud || !owners) return { ok: false, status: 500, reason: "access_not_configured" };

  const token = request.headers.get(ACCESS_JWT_HEADER);
  if (!token) return { ok: false, status: 401, reason: "missing_token" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, status: 401, reason: "malformed_token" };

  const header = decodeJson<JwtHeader>(parts[0]);
  const payload = decodeJson<JwtPayload>(parts[1]);
  if (!header || !payload || header.alg !== "RS256" || !header.kid) {
    return { ok: false, status: 401, reason: "malformed_token" };
  }

  let keys: Map<string, CryptoKey>;
  try {
    keys = await loadKeys(domain, false);
    if (!keys.has(header.kid)) keys = await loadKeys(domain, true); // key rotation
  } catch {
    return { ok: false, status: 500, reason: "certs_unavailable" };
  }
  const key = keys.get(header.kid);
  if (!key) return { ok: false, status: 401, reason: "unknown_key" };

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) return { ok: false, status: 401, reason: "bad_signature" };

  const nowS = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audiences.includes(aud)) return { ok: false, status: 401, reason: "bad_audience" };
  if (payload.iss !== domain) return { ok: false, status: 401, reason: "bad_issuer" };
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_S < nowS) {
    return { ok: false, status: 401, reason: "expired" };
  }
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_S > nowS) {
    return { ok: false, status: 401, reason: "not_yet_valid" };
  }

  const email = payload.email?.trim().toLowerCase();
  if (!email) return { ok: false, status: 403, reason: "no_email" };
  const ownerId = owners.get(email);
  if (!ownerId) return { ok: false, status: 403, reason: "email_not_mapped" };
  return { ok: true, identity: { ownerId, email } };
}

/** Returns a copy of the request with client identity headers removed and verified ones set. */
export function withIdentity(request: Request, identity: AccessIdentity | null): Request {
  const headers = new Headers(request.headers);
  for (const name of IDENTITY_HEADERS) headers.delete(name);
  if (identity) {
    headers.set("oai-authenticated-user-id", identity.ownerId);
    headers.set("oai-authenticated-user-email", identity.email);
  }
  return new Request(request, { headers });
}
