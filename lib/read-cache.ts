import { env } from "cloudflare:workers";

/* Cache persistente (tabela read_cache do D1) para leituras de posições IMUTÁVEIS:
 * carteira concluída (portfolio_snapshots.status = 'complete') e base/seleção concluídas
 * do contas a receber. Quem chama garante que a chave contém tudo de que o resultado
 * depende (ids das posições, filtros e data de referência); assim o valor guardado é
 * exatamente o que a consulta devolveria agora e os totais reconciliam por construção.
 *
 * Um acerto custa 1 linha lida em vez de dezenas ou centenas de milhares. Falha do cache
 * (tabela ausente antes da migração 0020, limite do D1, JSON grande demais) nunca
 * quebra a leitura: cai para a consulta original. */

/** Mude ao alterar o formato de qualquer resultado guardado: invalida tudo de uma vez. */
export const READ_CACHE_VERSION = 1;
const TTL_MS = 3 * 24 * 60 * 60 * 1000;
/** Abaixo do limite de 2 MB por linha do D1, com folga para a chave e os metadados. */
const MAX_VALUE_BYTES = 1_000_000;

function database(): D1Database | null { return env.DB ?? null; }
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function failure(stage: "read" | "write", namespace: string, error: unknown): void {
  // Só metadados: a mensagem do D1 pode conter SQL com valores de negócio.
  const message = error instanceof Error ? error.message : String(error);
  const kind = /no such table/i.test(message) ? "missing_table" : /limit|quota|too many|exceeded/i.test(message) ? "service_limit" : "error";
  console.warn("read_cache.unavailable", { stage, namespace, kind });
}

export async function readCacheKey(namespace: string, parts: readonly unknown[]): Promise<string> {
  return sha256(JSON.stringify([READ_CACHE_VERSION, namespace, ...parts]));
}

/** Devolve o valor guardado para (owner, namespace, parts) ou calcula com `read`, guarda e devolve. */
export async function persistentRead<T>(owner: string, namespace: string, parts: readonly unknown[], read: () => Promise<T>): Promise<T> {
  const db = database();
  if (!db || !owner) return read();
  const key = await readCacheKey(namespace, parts), now = new Date();
  try {
    const hit = await db.prepare("SELECT value_json AS valueJson FROM read_cache WHERE owner_id = ? AND cache_key = ? AND expires_at > ?")
      .bind(owner, key, now.toISOString()).first<{ valueJson: string }>();
    if (hit) return JSON.parse(hit.valueJson) as T;
  } catch (error) { failure("read", namespace, error); }
  const value = await read();
  const json = JSON.stringify(value);
  if (json === undefined || new TextEncoder().encode(json).byteLength > MAX_VALUE_BYTES) return value;
  try {
    const statements = [db.prepare(`INSERT INTO read_cache (owner_id, cache_key, namespace, value_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (owner_id, cache_key) DO UPDATE SET value_json = excluded.value_json, created_at = excluded.created_at, expires_at = excluded.expires_at`)
      .bind(owner, key, namespace, json, now.toISOString(), new Date(now.getTime() + TTL_MS).toISOString())];
    // Limpeza em ~1/16 das gravações (decidida pela própria chave): varre só as linhas do usuário.
    if (key.startsWith("0")) statements.push(db.prepare("DELETE FROM read_cache WHERE owner_id = ? AND expires_at <= ?").bind(owner, now.toISOString()));
    await db.batch(statements);
  } catch (error) { failure("write", namespace, error); }
  return value;
}
