#!/usr/bin/env node
/**
 * Importa um pacote gerado em /migracao (sistema antigo) para o D1/R2 novos.
 *
 * Uso (PowerShell, na raiz do projeto, depois de `npx wrangler login`):
 *   node scripts/migration/importar.mjs --pacote C:\caminho\pln-migracao-XXXX.zip --d1 pln-db --r2 pln-arquivos
 *   (sem --aplicar: só valida o pacote e gera os arquivos em .migracao/; nada é gravado na Cloudflare)
 *   node scripts/migration/importar.mjs --pacote ... --d1 pln-db --r2 pln-arquivos --aplicar
 *
 * Segurança: recusa importar se o D1 de destino já tiver linhas nas tabelas do pacote
 * (evita duplicar em reexecução). Depois, confira em /migracao no sistema novo.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const wranglerBin = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const SAFE_IDENT = /^[a-z][a-z0-9_]{0,63}$/;
const STATEMENTS_PER_FILE = 2000;

function args() {
  const out = { pacote: "", d1: "", r2: "", aplicar: false, local: false, config: "" };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    if (name === "--aplicar") out.aplicar = true;
    else if (name === "--local") out.local = true; // testes: grava no D1/R2 local do wrangler
    else if (name === "--pacote" || name === "--d1" || name === "--r2" || name === "--config") out[name.slice(2)] = argv[++i] ?? "";
    else throw new Error(`Argumento desconhecido: ${name}`);
  }
  if (!out.pacote || !out.d1 || !out.r2) throw new Error("Informe --pacote, --d1 e --r2.");
  return out;
}

function wrangler(params, { json = false } = {}) {
  const result = spawnSync(process.execPath, [wranglerBin, ...params], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`wrangler ${params.slice(0, 3).join(" ")} falhou (código ${result.status}):\n${(result.stderr + "\n" + result.stdout).trim().slice(-4000)}`);
  if (!json) return result.stdout;
  const start = result.stdout.indexOf("[");
  return JSON.parse(result.stdout.slice(start));
}

function ident(name) {
  if (!SAFE_IDENT.test(name)) throw new Error(`Identificador inválido no pacote: ${name}`);
  return `"${name}"`;
}

/** SQL literal for one exported cell. Integers stay exact; blobs become X'..'. */
export function sqlLiteral(cell) {
  if (cell === null) return "NULL";
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) throw new Error("Número inválido no pacote.");
    return Number.isInteger(cell) ? cell.toFixed(0) : String(cell);
  }
  if (typeof cell === "string") return `'${cell.replaceAll("'", "''")}'`;
  if (cell && typeof cell === "object" && typeof cell.b64 === "string") return `X'${Buffer.from(cell.b64, "base64").toString("hex")}'`;
  if (cell && typeof cell === "object" && typeof cell.int === "string" && /^-?\d+$/.test(cell.int)) return cell.int;
  throw new Error("Valor desconhecido no pacote.");
}

function main() {
  const options = args();
  const target = options.local ? ["--local", "--persist-to", ".wrangler/state"] : ["--remote"];
  const config = options.config ? ["--config", options.config] : [];
  const files = unzipSync(new Uint8Array(readFileSync(options.pacote)));
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  if (manifest.format !== "pln-migracao-v1") throw new Error("Formato de pacote desconhecido.");
  const r2Index = JSON.parse(strFromU8(files["r2/index.json"]));

  const workDir = path.join(root, ".migracao");
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(path.join(workDir, "sql"), { recursive: true });
  mkdirSync(path.join(workDir, "r2"), { recursive: true });

  // 1. Validate tables against the manifest and build INSERT batches.
  const statements = [];
  const tables = manifest.tables.filter(t => t.scope !== "skipped");
  for (const table of tables) {
    const file = files[`tabelas/${table.name}.json`];
    if (!file) throw new Error(`Pacote sem a tabela ${table.name}.`);
    const data = JSON.parse(strFromU8(file));
    if (data.rows.length !== table.rows) throw new Error(`${table.name}: ${data.rows.length} linhas no arquivo, ${table.rows} no manifesto.`);
    const columns = data.columns.map(ident).join(",");
    for (const row of data.rows) {
      if (row.length !== data.columns.length) throw new Error(`${table.name}: linha com número de colunas errado.`);
      statements.push(`INSERT INTO ${ident(table.name)} (${columns}) VALUES (${row.map(sqlLiteral).join(",")});`);
    }
  }
  const sqlFiles = [];
  for (let i = 0; i < statements.length; i += STATEMENTS_PER_FILE) {
    const name = path.join(workDir, "sql", `parte-${String(sqlFiles.length + 1).padStart(4, "0")}.sql`);
    writeFileSync(name, ["PRAGMA defer_foreign_keys = on;", ...statements.slice(i, i + STATEMENTS_PER_FILE)].join("\n"));
    sqlFiles.push(name);
  }

  // 2. Validate every R2 object against its recorded SHA-256 before touching the destination.
  for (const entry of r2Index) {
    const keyHash = createHash("sha256").update(entry.key).digest("hex");
    const bytes = files[`r2/${keyHash}.bin`];
    if (!bytes) throw new Error(`Pacote sem o arquivo ${entry.key}.`);
    if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256Downloaded) throw new Error(`SHA-256 divergente no pacote: ${entry.key}`);
    writeFileSync(path.join(workDir, "r2", `${keyHash}.bin`), bytes);
  }

  const totalRows = tables.reduce((sum, t) => sum + t.rows, 0);
  console.log(`Pacote válido: ${tables.length} tabelas, ${totalRows} linhas, ${r2Index.length} arquivos. SQL em ${workDir}.`);
  const skipped = manifest.tables.filter(t => t.scope === "skipped");
  if (skipped.length) console.log(`Fora do escopo (não importadas): ${skipped.map(t => `${t.name} (${t.rows})`).join(", ")}`);
  if (!options.aplicar) { console.log("Modo conferência: nada foi gravado. Use --aplicar para importar."); return; }

  // 3. Destination must be empty for the imported tables (idempotency guard).
  // D1 caps compound SELECT terms, so count in small groups.
  const nonEmpty = [];
  for (let i = 0; i < tables.length; i += 5) {
    const counts = tables.slice(i, i + 5).map(t => `SELECT '${t.name}' AS t, COUNT(*) AS n FROM ${ident(t.name)}`).join(" UNION ALL ");
    const [{ results }] = wrangler(["d1", "execute", options.d1, ...target, ...config, "--json", "--command", counts], { json: true });
    nonEmpty.push(...results.filter(row => Number(row.n) > 0));
  }
  if (nonEmpty.length) throw new Error(`Destino já tem dados (${nonEmpty.map(r => `${r.t}: ${r.n}`).join(", ")}). Importação cancelada para não duplicar.`);

  for (const [index, file] of sqlFiles.entries()) {
    console.log(`D1: parte ${index + 1} de ${sqlFiles.length}…`);
    wrangler(["d1", "execute", options.d1, ...target, ...config, "--yes", "--file", file]);
  }
  for (const [index, entry] of r2Index.entries()) {
    console.log(`R2: ${index + 1} de ${r2Index.length}`);
    const keyHash = createHash("sha256").update(entry.key).digest("hex");
    const put = ["r2", "object", "put", `${options.r2}/${entry.key}`, ...target, ...config, "--file", path.join(workDir, "r2", `${keyHash}.bin`)];
    if (entry.contentType) put.push("--content-type", entry.contentType);
    wrangler(put);
  }
  console.log("Importação concluída. Agora abra /migracao no sistema novo e use 'Conferir pacote'.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(`ERRO: ${error instanceof Error ? error.message : error}`); process.exit(2); }
}
