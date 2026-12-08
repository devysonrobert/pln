/**
 * Read-only migration export (ChatGPT Sites → self-hosted Cloudflare).
 *
 * Everything is scoped to the signed-in owner. The same code runs on the old and
 * the new deployment, so the manifest (row counts, exact integer sums of every
 * *_cents column, R2 inventory) is the reconciliation baseline on both sides.
 * No write statement is ever issued here.
 */
import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";

export const MIGRATION_FORMAT = "pln-migracao-v1";
export const ROW_PAGE_SIZE = 200;
const R2_PAGE_SIZE = 500;
const SAFE_IDENT = /^[a-z][a-z0-9_]{0,63}$/;

type Scope = "owner" | "catalog_child";
export type ExportCell = null | number | string | { b64: string } | { int: string };
export type MigrationTable = {
  name: string;
  scope: Scope | "skipped";
  columns: string[];
  rows: number;
  centsSums: Record<string, string>;
  skippedReason?: string;
};
export type MigrationManifest = {
  format: typeof MIGRATION_FORMAT;
  generatedAt: string;
  ownerId: string;
  tables: MigrationTable[];
  r2Prefixes: string[];
};
export type R2Entry = { key: string; size: number; etag: string; uploaded: string; sha256: string | null };

function db(): D1Database {
  if (!env.DB) throw new CatalogError("Banco indisponível.", 503);
  return env.DB;
}
function bucket(): R2Bucket {
  if (!env.BUCKET) throw new CatalogError("Armazenamento indisponível.", 503);
  return env.BUCKET;
}
function quoteIdent(name: string): string {
  if (!SAFE_IDENT.test(name)) throw new CatalogError("Nome de tabela inválido.", 400);
  return `"${name}"`;
}

async function listTables(): Promise<string[]> {
  const result = await db()
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name")
    .all<{ name: string }>();
  return result.results.map(row => row.name).filter(name => SAFE_IDENT.test(name));
}

async function tableColumns(table: string): Promise<string[]> {
  const result = await db().prepare(`PRAGMA table_info(${quoteIdent(table)})`).all<{ name: string }>();
  return result.results.map(row => row.name);
}

function scopeOf(columns: string[]): Scope | null {
  if (columns.includes("owner_id")) return "owner";
  if (columns.includes("catalog_id")) return "catalog_child";
  return null;
}

function whereClause(scope: Scope): string {
  return scope === "owner"
    ? "owner_id = ?1"
    : "catalog_id IN (SELECT id FROM catalogs WHERE owner_id = ?1)";
}

async function describeTable(table: string, ownerId: string): Promise<MigrationTable> {
  const columns = await tableColumns(table);
  const scope = scopeOf(columns);
  if (!scope) {
    const total = await db().prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).first<{ n: number }>();
    return { name: table, scope: "skipped", columns, rows: total?.n ?? 0, centsSums: {}, skippedReason: "sem_owner_id" };
  }
  const cents = columns.filter(column => column.endsWith("_cents") && SAFE_IDENT.test(column));
  // SUM over INTEGER is exact in SQLite; cast to TEXT to avoid JS double rounding.
  const sums = cents.map((column, index) => `CAST(COALESCE(SUM(${quoteIdent(column)}),0) AS TEXT) AS s${index}`);
  const row = await db()
    .prepare(`SELECT COUNT(*) AS n${sums.length ? "," + sums.join(",") : ""} FROM ${quoteIdent(table)} WHERE ${whereClause(scope)}`)
    .bind(ownerId)
    .first<Record<string, number | string>>();
  const centsSums: Record<string, string> = {};
  cents.forEach((column, index) => { centsSums[column] = String(row?.[`s${index}`] ?? "0"); });
  return { name: table, scope, columns, rows: Number(row?.n ?? 0), centsSums };
}

async function ownerHash(ownerId: string): Promise<string> {
  // Must match receiptKey() in fiscal-distribution-store.ts.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ownerId));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

const PHOTOS_PREFIX = "photos/";

/** Prefixes scanned for the owner. Photos are listed once under "photos/" and filtered by product owner. */
async function r2Prefixes(ownerId: string): Promise<string[]> {
  const companies = await db()
    .prepare("SELECT id FROM fiscal_companies WHERE owner_id = ?1 ORDER BY id")
    .bind(ownerId)
    .all<{ id: string }>()
    .catch(() => ({ results: [] as { id: string }[] }));
  return [
    PHOTOS_PREFIX,
    ...companies.results.map(row => `fiscal-vault/${row.id}/`),
    `fiscal/cofre/distribuicao/hml/${await ownerHash(ownerId)}/`,
  ];
}

function photoProductId(key: string): string | null {
  const parts = key.split("/");
  return parts.length === 3 && parts[0] === "photos" && parts[1] && parts[2] ? parts[1] : null;
}

/** Product ids (from the given list) that belong to the owner. One query per page via json_each. */
async function ownedProducts(ownerId: string, productIds: string[]): Promise<Set<string>> {
  if (!productIds.length) return new Set();
  const result = await db()
    .prepare("SELECT id FROM products WHERE owner_id = ?1 AND id IN (SELECT value FROM json_each(?2))")
    .bind(ownerId, JSON.stringify([...new Set(productIds)]))
    .all<{ id: string }>();
  return new Set(result.results.map(row => row.id));
}

export async function buildManifest(ownerId: string): Promise<MigrationManifest> {
  const tables: MigrationTable[] = [];
  for (const table of await listTables()) tables.push(await describeTable(table, ownerId));
  return { format: MIGRATION_FORMAT, generatedAt: new Date().toISOString(), ownerId, tables, r2Prefixes: await r2Prefixes(ownerId) };
}

function encodeCell(value: unknown): ExportCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return { int: value.toString() };
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || Array.isArray(value)) {
    const bytes = value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : Uint8Array.from(value as number[]);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return { b64: btoa(binary) };
  }
  throw new CatalogError("Tipo de valor não suportado na exportação.", 500);
}

export async function exportRows(ownerId: string, table: string, afterRowid: number) {
  if (!(await listTables()).includes(table)) throw new CatalogError("Tabela não encontrada.", 404);
  const columns = await tableColumns(table);
  const scope = scopeOf(columns);
  if (!scope) throw new CatalogError("Tabela fora do escopo do usuário.", 403);
  if (!Number.isSafeInteger(afterRowid) || afterRowid < 0) throw new CatalogError("Cursor inválido.", 400);
  const select = columns.map(quoteIdent).join(",");
  const result = await db()
    .prepare(`SELECT rowid AS "__rowid",${select} FROM ${quoteIdent(table)} WHERE ${whereClause(scope)} AND rowid > ?2 ORDER BY rowid LIMIT ${ROW_PAGE_SIZE}`)
    .bind(ownerId, afterRowid)
    .all<Record<string, unknown>>();
  const rows = result.results.map(row => columns.map(column => encodeCell(row[column])));
  const last = result.results.at(-1);
  const nextAfter = result.results.length === ROW_PAGE_SIZE && last ? Number(last.__rowid) : null;
  return { table, columns, rows, nextAfter };
}

async function assertOwnedPrefix(ownerId: string, prefix: string): Promise<void> {
  if (!(await r2Prefixes(ownerId)).includes(prefix)) throw new CatalogError("Prefixo fora do escopo do usuário.", 403);
}

export async function listR2(ownerId: string, prefix: string, cursor: string | undefined) {
  await assertOwnedPrefix(ownerId, prefix);
  const listed = await bucket().list({ prefix, cursor, limit: R2_PAGE_SIZE });
  let visible = listed.objects;
  if (prefix === PHOTOS_PREFIX) {
    const owned = await ownedProducts(ownerId, visible.map(object => photoProductId(object.key)).filter((id): id is string => !!id));
    visible = visible.filter(object => { const id = photoProductId(object.key); return !!id && owned.has(id); });
  }
  const objects: R2Entry[] = visible.map(object => ({
    key: object.key,
    size: object.size,
    etag: object.etag,
    uploaded: object.uploaded.toISOString(),
    sha256: object.customMetadata?.sha256 ?? null,
  }));
  return { prefix, objects, cursor: listed.truncated ? listed.cursor : null };
}

export async function getR2Object(ownerId: string, key: string): Promise<Response> {
  if (key.includes("..")) throw new CatalogError("Arquivo fora do escopo do usuário.", 403);
  const productId = photoProductId(key);
  const allowed = productId
    ? (await ownedProducts(ownerId, [productId])).has(productId)
    : (await r2Prefixes(ownerId)).some(prefix => prefix !== PHOTOS_PREFIX && key.startsWith(prefix));
  if (!allowed) throw new CatalogError("Arquivo fora do escopo do usuário.", 403);
  const object = await bucket().get(key);
  if (!object) throw new CatalogError("Arquivo não encontrado.", 404);
  const headers = new Headers({ "Content-Type": "application/octet-stream", "Content-Length": String(object.size), ETag: object.httpEtag });
  if (object.httpMetadata?.contentType) headers.set("X-PLN-Content-Type", object.httpMetadata.contentType);
  if (object.customMetadata) headers.set("X-PLN-Custom-Metadata", JSON.stringify(object.customMetadata));
  return new Response(object.body, { headers });
}
