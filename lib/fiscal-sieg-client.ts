/**
 * API SIEG (https://api.sieg.com), read-only use: download the XMLs that SIEG already captured for the account.
 *
 * Contract as published in the API's OpenAPI description (BaixarXmls, POST /api/v1/baixar-xmls):
 *   body { TipoXml, Take, Skip, DataEmissaoInicio, DataEmissaoFim } → { success, message, data: [...] }
 *   headers Authorization: Bearer <JWT> + X-API-Key.
 * NOT verified yet (official help center offline on 08/12/2026), to confirm on the first read with the real key:
 *   - the JWT endpoint and its body (configured by PLN_SIEG_TOKEN_URL, never guessed in code);
 *   - the shape of each `data` item (XML text, base64 text or an object holding one of those);
 *   - Take limit and consumption limits.
 * Anything outside what is handled here fails loudly instead of being guessed.
 */
export const SIEG_BASE_URL = "https://api.sieg.com";
export const SIEG_TAKE = 50;
/** TipoXml codes from the OpenAPI description (1=NF-e, 2=CT-e, 3=NFS-e). */
export const SIEG_TYPES = { nfe: 1, cte: 2, nfse: 3 } as const;
export type SiegType = keyof typeof SIEG_TYPES;

export type SiegConfig = { apiKey: string; clientId: string; secretKey: string; tokenUrl: string };
export type SiegFetch = (url: string, init: RequestInit) => Promise<Response>;

export class SiegError extends Error {
  readonly code: "NOT_CONFIGURED" | "AUTH" | "LIMIT" | "HTTP" | "CONTRACT";
  constructor(code: SiegError["code"], message: string) { super(message); this.name = "SiegError"; this.code = code; }
}

export function siegConfig(env: Record<string, unknown>): { config: SiegConfig | null; missing: string[] } {
  const names = { apiKey: "PLN_SIEG_API_KEY", clientId: "PLN_SIEG_CLIENT_ID", secretKey: "PLN_SIEG_SECRET_KEY", tokenUrl: "PLN_SIEG_TOKEN_URL" } as const;
  const values: Partial<SiegConfig> = {}, missing: string[] = [];
  for (const [field, name] of Object.entries(names) as [keyof SiegConfig, string][]) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) values[field] = value.trim(); else missing.push(name);
  }
  if (values.tokenUrl && !/^https:\/\/[a-z0-9.-]*sieg\.com(\/|$)/i.test(values.tokenUrl)) missing.push("PLN_SIEG_TOKEN_URL (precisa ser um endereço https da sieg.com)");
  return { config: missing.length ? null : values as SiegConfig, missing };
}

const MAX_RESPONSE = 32 * 1024 * 1024;
async function readJson(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_RESPONSE) throw new SiegError("CONTRACT", "Resposta da SIEG acima do limite.");
  const text = await response.text();
  if (text.length > MAX_RESPONSE) throw new SiegError("CONTRACT", "Resposta da SIEG acima do limite.");
  try { return JSON.parse(text); } catch { throw new SiegError("CONTRACT", "A SIEG respondeu em um formato que não é JSON."); }
}
function httpError(status: number): SiegError {
  if (status === 401 || status === 403) return new SiegError("AUTH", "A SIEG recusou as credenciais. Confira a chave de API, o Client ID e a Secret Key.");
  if (status === 429) return new SiegError("LIMIT", "A SIEG limitou as consultas por enquanto (consumo). A próxima sincronização tenta de novo.");
  return new SiegError("HTTP", `A SIEG respondeu com erro ${status}.`);
}

/** Decodes one `data` item into XML text. Accepts XML text, base64 of XML, or an object with exactly one of those. */
export function decodeSiegItem(item: unknown): string {
  const fromText = (value: string) => {
    const trimmed = value.trim();
    if (trimmed.startsWith("<")) return trimmed;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) throw new SiegError("CONTRACT", "Item da SIEG não é XML nem base64.");
    const binary = atob(trimmed.replace(/\s+/g, ""));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0))).trim();
    if (!text.startsWith("<")) throw new SiegError("CONTRACT", "Base64 da SIEG não contém XML.");
    return text;
  };
  if (typeof item === "string") return fromText(item);
  if (item && typeof item === "object") {
    const candidates = Object.entries(item as Record<string, unknown>).filter(([key, value]) => /^(xml|xmlbase64|base64|conteudo|content)$/i.test(key) && typeof value === "string");
    if (candidates.length === 1) return fromText(candidates[0][1] as string);
  }
  throw new SiegError("CONTRACT", "Formato de item da SIEG não reconhecido. Nada foi gravado.");
}

export function createSiegClient(config: SiegConfig, fetchImpl: SiegFetch, now = () => Date.now()) {
  let token: { value: string; expiresAt: number } | null = null;
  async function jwt(): Promise<string> {
    if (token && token.expiresAt > now() + 60_000) return token.value;
    const response = await fetchImpl(config.tokenUrl, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey }, body: JSON.stringify({ ClientId: config.clientId, SecretKey: config.secretKey }) });
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw httpError(response.status); }
    const body = await readJson(response) as Record<string, unknown>;
    const candidate = [body.token, body.Token, body.access_token, body.jwt, body.Jwt, (body.data as Record<string, unknown> | undefined)?.token].find(v => typeof v === "string" && v.split(".").length === 3);
    if (typeof candidate !== "string") throw new SiegError("CONTRACT", "A SIEG não devolveu um token reconhecível.");
    token = { value: candidate, expiresAt: now() + 23 * 3600_000 };
    return candidate;
  }
  /** One page of XMLs of a type issued on one day (Brasília). */
  async function downloadDay(type: SiegType, day: string, skip: number): Promise<string[]> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(skip) || skip < 0) throw new SiegError("CONTRACT", "Parâmetros de consulta inválidos.");
    const response = await fetchImpl(SIEG_BASE_URL + "/api/v1/baixar-xmls", { method: "POST", redirect: "error",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + await jwt(), "X-API-Key": config.apiKey },
      body: JSON.stringify({ TipoXml: SIEG_TYPES[type], Take: SIEG_TAKE, Skip: skip, DataEmissaoInicio: `${day}T00:00:00`, DataEmissaoFim: `${day}T23:59:59` }) });
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw httpError(response.status); }
    const body = await readJson(response) as Record<string, unknown>;
    const success = body.success ?? body.Success ?? body.IsSuccess;
    const data = body.data ?? body.Data;
    if (success === false) throw new SiegError("HTTP", typeof (body.message ?? body.Message) === "string" ? String(body.message ?? body.Message).slice(0, 200) : "A SIEG recusou a consulta.");
    if (!Array.isArray(data)) throw new SiegError("CONTRACT", "A SIEG não devolveu a lista de XMLs.");
    if (data.length > SIEG_TAKE) throw new SiegError("CONTRACT", "A SIEG devolveu mais itens que o pedido.");
    return data.map(decodeSiegItem);
  }
  return { downloadDay };
}
