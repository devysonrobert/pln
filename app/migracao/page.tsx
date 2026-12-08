"use client";

import { useCallback, useState } from "react";
import { Zip, ZipPassThrough, unzipSync, strFromU8, strToU8 } from "fflate";
import type { ExportCell, MigrationManifest, R2Entry } from "@/lib/migration-export";

type RowsPage = { table: string; columns: string[]; rows: ExportCell[][]; nextAfter: number | null };
type R2Page = { prefix: string; objects: R2Entry[]; cursor: string | null };
type HashedEntry = R2Entry & { sha256Downloaded: string; contentType: string | null; customMetadata: Record<string, string> | null };
type Downloaded = { bytes: Uint8Array<ArrayBuffer>; contentType: string | null; customMetadata: Record<string, string> | null };
type Phase = { kind: "idle" } | { kind: "running"; step: string } | { kind: "done"; message: string } | { kind: "error"; message: string };
type DiffLine = { item: string; old: string; current: string; ok: boolean };

const API = "/api/migration";

async function getJson<T>(params: Record<string, string>): Promise<T> {
  const response = await fetch(`${API}?${new URLSearchParams(params)}`, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Falha HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function listAllR2(prefixes: string[]): Promise<R2Entry[]> {
  const entries: R2Entry[] = [];
  for (const prefix of prefixes) {
    let cursor: string | null = null;
    do {
      const page: R2Page = await getJson<R2Page>(cursor ? { op: "r2list", prefix, cursor } : { op: "r2list", prefix });
      entries.push(...page.objects);
      cursor = page.cursor;
    } while (cursor);
  }
  return entries;
}

async function downloadObject(key: string): Promise<Downloaded> {
  const response = await fetch(`${API}?${new URLSearchParams({ op: "r2get", key })}`, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(`Falha ao baixar arquivo (${response.status}).`);
  const rawMetadata = response.headers.get("X-PLN-Custom-Metadata");
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get("X-PLN-Content-Type"),
    customMetadata: rawMetadata ? (JSON.parse(rawMetadata) as Record<string, string>) : null,
  };
}

const ZIP_READ_LIMIT = 2 * 1024 ** 3;

/**
 * Reads manifest.json and r2/index.json either from a small .zip or from the two JSON files picked together
 * (extracted package). Big zips cannot be loaded into browser memory, and zips above 4 GiB lack zip64.
 */
async function readPackageSummary(picked: File[]): Promise<{ old: MigrationManifest; oldR2: HashedEntry[] }> {
  if (picked.length === 1 && picked[0].name.toLowerCase().endsWith(".zip")) {
    const [zipFile] = picked;
    if (zipFile.size >= ZIP_READ_LIMIT) throw new Error("Pacote grande demais para ler no navegador. Extraia e selecione juntos manifest.json e r2/index.json.");
    const files = unzipSync(new Uint8Array(await zipFile.arrayBuffer()), { filter: entry => entry.name === "manifest.json" || entry.name === "r2/index.json" });
    if (!files["manifest.json"] || !files["r2/index.json"]) throw new Error("Pacote inválido: faltam manifest.json ou r2/index.json.");
    return {
      old: JSON.parse(strFromU8(files["manifest.json"])) as MigrationManifest,
      oldR2: JSON.parse(strFromU8(files["r2/index.json"])) as HashedEntry[],
    };
  }
  let old: MigrationManifest | null = null;
  let oldR2: HashedEntry[] | null = null;
  for (const file of picked) {
    const parsed: unknown = JSON.parse(await file.text());
    if (Array.isArray(parsed)) oldR2 = parsed as HashedEntry[];
    else if (parsed && typeof parsed === "object" && (parsed as { format?: unknown }).format === "pln-migracao-v1") old = parsed as MigrationManifest;
  }
  if (!old || !oldR2) throw new Error("Selecione juntos o manifest.json e o r2/index.json do pacote (ou um .zip pequeno).");
  return { old, oldR2 };
}

function timestamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

export default function MigrationPage() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [diff, setDiff] = useState<DiffLine[] | null>(null);
  const busy = phase.kind === "running";

  const runExport = useCallback(async () => {
    setDiff(null);
    try {
      setPhase({ kind: "running", step: "Lendo resumo do banco…" });
      const manifest = await getJson<MigrationManifest>({ op: "manifest" });
      const chunks: Uint8Array[] = [];
      let zipError: Error | null = null;
      const zip = new Zip((error, chunk) => { if (error) zipError = error; else chunks.push(chunk); });
      const add = (name: string, data: Uint8Array) => {
        const file = new ZipPassThrough(name);
        zip.add(file);
        file.push(data, true);
      };

      for (const table of manifest.tables.filter(t => t.scope !== "skipped")) {
        const rows: ExportCell[][] = [];
        let after: number | null = 0;
        while (after !== null) {
          setPhase({ kind: "running", step: `Tabela ${table.name}: ${rows.length} de ${table.rows} linhas…` });
          const page: RowsPage = await getJson<RowsPage>({ op: "rows", table: table.name, after: String(after) });
          rows.push(...page.rows);
          after = page.nextAfter;
        }
        if (rows.length !== table.rows) throw new Error(`Tabela ${table.name}: lidas ${rows.length} linhas, esperado ${table.rows}. Houve alteração durante a exportação; repita com o sistema parado.`);
        add(`tabelas/${table.name}.json`, strToU8(JSON.stringify({ table: table.name, columns: table.columns, rows })));
      }

      setPhase({ kind: "running", step: "Listando arquivos (fotos, cofre)…" });
      const entries = await listAllR2(manifest.r2Prefixes);
      const hashed: HashedEntry[] = [];
      for (const [index, entry] of entries.entries()) {
        setPhase({ kind: "running", step: `Arquivo ${index + 1} de ${entries.length}…` });
        const { bytes, contentType, customMetadata } = await downloadObject(entry.key);
        if (bytes.byteLength !== entry.size) throw new Error(`Tamanho divergente em ${entry.key}.`);
        const digest = await sha256Hex(bytes);
        if (entry.sha256 && entry.sha256 !== digest) throw new Error(`SHA-256 divergente em ${entry.key}.`);
        add(`r2/${await sha256Hex(entry.key)}.bin`, bytes);
        hashed.push({ ...entry, sha256Downloaded: digest, contentType, customMetadata });
      }
      add("r2/index.json", strToU8(JSON.stringify(hashed)));
      add("manifest.json", strToU8(JSON.stringify(manifest, null, 2)));
      zip.end();
      if (zipError) throw zipError;

      const blob = new Blob(chunks as BlobPart[], { type: "application/zip" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `pln-migracao-${timestamp()}.zip`;
      link.click();
      URL.revokeObjectURL(link.href);
      const totalRows = manifest.tables.reduce((sum, t) => sum + (t.scope === "skipped" ? 0 : t.rows), 0);
      const skipped = manifest.tables.filter(t => t.scope === "skipped").map(t => `${t.name} (${t.rows})`);
      setPhase({ kind: "done", message: `Exportação concluída: ${totalRows} linhas, ${hashed.length} arquivos.${skipped.length ? ` Fora do escopo: ${skipped.join(", ")}.` : ""}` });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : "Falha desconhecida." });
    }
  }, []);

  const runCheck = useCallback(async (picked: File[]) => {
    setDiff(null);
    try {
      setPhase({ kind: "running", step: "Lendo pacote exportado…" });
      const { old, oldR2 } = await readPackageSummary(picked);

      setPhase({ kind: "running", step: "Lendo resumo atual…" });
      const current = await getJson<MigrationManifest>({ op: "manifest" });
      const lines: DiffLine[] = [];
      const currentTables = new Map(current.tables.map(t => [t.name, t]));
      for (const table of old.tables.filter(t => t.scope !== "skipped")) {
        const now = currentTables.get(table.name);
        lines.push({ item: `${table.name}: linhas`, old: String(table.rows), current: now ? String(now.rows) : "ausente", ok: now?.rows === table.rows });
        for (const [column, sum] of Object.entries(table.centsSums)) {
          const value = now?.centsSums[column];
          lines.push({ item: `${table.name}.${column} (centavos)`, old: sum, current: value ?? "ausente", ok: value === sum });
        }
      }

      setPhase({ kind: "running", step: "Conferindo arquivos…" });
      const currentEntries = new Map((await listAllR2(current.r2Prefixes)).map(e => [e.key, e]));
      let filesOk = 0;
      for (const [index, entry] of oldR2.entries()) {
        setPhase({ kind: "running", step: `Conferindo arquivo ${index + 1} de ${oldR2.length}…` });
        const now = currentEntries.get(entry.key);
        const digest = now ? await sha256Hex((await downloadObject(entry.key)).bytes) : null;
        if (digest === entry.sha256Downloaded && now?.size === entry.size) filesOk += 1;
        else lines.push({ item: `arquivo ${entry.key}`, old: entry.sha256Downloaded.slice(0, 12), current: digest ? digest.slice(0, 12) : "ausente", ok: false });
      }
      lines.push({ item: "arquivos idênticos (SHA-256)", old: String(oldR2.length), current: String(filesOk), ok: filesOk === oldR2.length });
      setDiff(lines);
      const failures = lines.filter(line => !line.ok).length;
      setPhase(failures
        ? { kind: "error", message: `${failures} divergência(s). Não desligue o sistema antigo.` }
        : { kind: "done", message: "Tudo confere: linhas, totais em centavos e arquivos." });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : "Falha desconhecida." });
    }
  }, []);

  return (
    <main className="mx-auto max-w-3xl px-5 py-10 text-sm">
      <h1 className="text-xl font-semibold tracking-tight">Migração de dados</h1>
      <p className="mt-2 text-neutral-600">
        Somente leitura. Exporta os seus registros e arquivos para mudar de hospedagem, e confere o pacote contra o banco atual.
      </p>

      <section className="mt-8 grid gap-3 sm:grid-cols-2">
        <button type="button" disabled={busy} onClick={runExport}
          className="rounded-md bg-neutral-900 px-4 py-3 text-white disabled:opacity-40">
          Exportar pacote (.zip)
        </button>
        <label className={`rounded-md border border-neutral-300 px-4 py-3 text-center ${busy ? "opacity-40" : "cursor-pointer"}`}>
          Conferir pacote contra este banco
          <input type="file" accept=".zip,.json" multiple className="hidden" disabled={busy}
            onChange={event => { const picked = Array.from(event.target.files ?? []); if (picked.length) void runCheck(picked); event.target.value = ""; }} />
        </label>
      </section>
      <p className="mt-2 text-xs text-neutral-500">
        Pacotes grandes (acima de 2 GB): selecione juntos o manifest.json e o r2/index.json da pasta extraída, em vez do .zip.
      </p>

      <div className="mt-6" aria-live="polite">
        {phase.kind === "running" && <p className="text-neutral-700">{phase.step}</p>}
        {phase.kind === "done" && <p className="text-emerald-700">{phase.message}</p>}
        {phase.kind === "error" && <p className="text-red-700">{phase.message}</p>}
      </div>

      {diff && (
        <table className="mt-6 w-full border-collapse text-left">
          <thead><tr className="border-b text-neutral-500"><th className="py-2">Item</th><th>Pacote</th><th>Atual</th><th /></tr></thead>
          <tbody>
            {diff.map(line => (
              <tr key={line.item} className="border-b border-neutral-100">
                <td className="py-1.5 pr-3">{line.item}</td>
                <td className="tabular-nums">{line.old}</td>
                <td className="tabular-nums">{line.current}</td>
                <td className={line.ok ? "text-emerald-700" : "text-red-700"}>{line.ok ? "ok" : "diverge"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
