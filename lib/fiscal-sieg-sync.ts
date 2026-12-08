import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { createSiegClient, siegConfig, SiegError, SIEG_TAKE, type SiegFetch, type SiegType } from "./fiscal-sieg-client";
import { vaultFlow } from "./fiscal-vault-parse";
import { finishVaultRun, safeParse, startVaultRun, storeVaultFiles, type ParsedFile } from "./fiscal-vault-store";
import type { VaultIngestSummary, VaultRun } from "./fiscal-vault-types";

/** Version of the consent shown before the first read of the SIEG account. */
export const SIEG_CONSENT = "cofre-sieg-leitura-v1";
const SCOPE = "conta", SOURCE = "sieg" as const, TYPES: SiegType[] = ["nfe", "cte", "nfse"];
/** Calls to the SIEG API per run: bounded to respect its consumption limits and the Worker subrequest budget. */
export const SIEG_CALLS_PER_RUN = 12;
const RUN_LOCK_MS = 10 * 60_000;

export type SiegTypeStatus = { type: SiegType; nextDay: string | null; lastRunAt: string | null; lastState: string; lastMessage: string; stored: number };
export type SiegStatus = { configured: boolean; missing: string[]; consentGiven: boolean; today: string; types: SiegTypeStatus[]; runs: VaultRun[] };
export type SiegSyncResult = { runId: string; summary: VaultIngestSummary; outsideCompanies: number; calls: number; complete: boolean; error: string | null; status: SiegStatus };

function db(): D1Database { if (!env.DB) throw new CatalogError("O Cofre está temporariamente indisponível.", 503); return env.DB; }
export const brToday = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
const nextDayOf = (day: string) => new Date(Date.parse(day + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
const defaultStart = (today: string) => { const [y, m] = today.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };

export async function getSiegStatus(owner: string, now = Date.now()): Promise<SiegStatus> {
  const { missing } = siegConfig(env as unknown as Record<string, unknown>);
  const [states, runs] = await db().batch([
    db().prepare("SELECT doc_type AS type, next_day AS nextDay, last_run_at AS lastRunAt, last_state AS lastState, last_message AS lastMessage, stored FROM fiscal_vault_sync WHERE owner_id=? AND company_cnpj=? AND source=?").bind(owner, SCOPE, SOURCE),
    db().prepare("SELECT id, source, started_at AS startedAt, finished_at AS finishedAt, state, received, stored, duplicates, rejected, message FROM fiscal_vault_runs WHERE owner_id=? AND company_cnpj=? AND source=? ORDER BY started_at DESC LIMIT 10").bind(owner, SCOPE, SOURCE),
  ]);
  const byType = new Map((states.results as SiegTypeStatus[]).map(row => [row.type, row]));
  return { configured: missing.length === 0, missing, consentGiven: runs.results.length > 0, today: brToday(now),
    types: TYPES.map(type => byType.get(type) ?? { type, nextDay: null, lastRunAt: null, lastState: "idle", lastMessage: "", stored: 0 }), runs: runs.results as VaultRun[] };
}

/**
 * Reads the SIEG account day by day per document type, from the saved position, and stores each XML for every
 * registered company it involves. Progress is saved after every page, so an interrupted run continues where it stopped.
 */
export async function runSiegSync(owner: string, actor: string, input: { consent?: string; start?: string }, deps: { fetch: SiegFetch; now?: () => number } = { fetch }): Promise<SiegSyncResult> {
  const now = deps.now ?? (() => Date.now());
  const { config, missing } = siegConfig(env as unknown as Record<string, unknown>);
  if (!config) throw new CatalogError("A integração com a SIEG ainda não foi configurada: " + missing.join(", ") + ".", 409);
  const status = await getSiegStatus(owner, now());
  if (!status.consentGiven && input.consent !== SIEG_CONSENT) throw new CatalogError("Confirme a primeira leitura da conta SIEG.", 400);
  if (input.start !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(input.start) || input.start > status.today || input.start < "2020-01-01")) throw new CatalogError("Data inicial inválida.");
  const running = await db().prepare("SELECT id FROM fiscal_vault_runs WHERE owner_id=? AND company_cnpj=? AND source=? AND state='running' AND started_at>? LIMIT 1")
    .bind(owner, SCOPE, SOURCE, new Date(now() - RUN_LOCK_MS).toISOString()).first();
  if (running) throw new CatalogError("Já existe uma sincronização com a SIEG em andamento.", 409);
  const companies = (await db().prepare("SELECT cnpj FROM fiscal_companies WHERE owner_id=? AND active=1").bind(owner).all<{ cnpj: string }>()).results.map(row => row.cnpj);
  if (!companies.length) throw new CatalogError("Cadastre as empresas antes de sincronizar.", 409);

  const client = createSiegClient(config, deps.fetch, now);
  const runId = await startVaultRun(owner, actor, SCOPE, SOURCE, 0);
  const summary: VaultIngestSummary = { runId, received: 0, stored: 0, duplicates: 0, events: 0, rejected: [] };
  let calls = 0, outsideCompanies = 0, error: string | null = null, complete = true;
  for (const type of TYPES) {
    const saved = status.types.find(row => row.type === type)!;
    let day = input.start ?? saved.nextDay ?? defaultStart(status.today), skip = input.start ? 0 : saved.nextDay ? (await db().prepare("SELECT skip FROM fiscal_vault_sync WHERE owner_id=? AND company_cnpj=? AND source=? AND doc_type=?").bind(owner, SCOPE, SOURCE, type).first<{ skip: number }>())?.skip ?? 0 : 0;
    let stored = 0, state: "ok" | "partial" | "error" = "ok", message = "";
    while (day <= status.today) {
      if (calls >= SIEG_CALLS_PER_RUN) { complete = false; state = "partial"; message = "Limite de consultas desta rodada atingido; continua na próxima."; break; }
      let xmls: string[];
      try { calls++; xmls = await client.downloadDay(type, day, skip); }
      catch (failure) {
        state = "error"; message = failure instanceof SiegError ? failure.message : "Falha de comunicação com a SIEG.";
        error = message; complete = false; break;
      }
      summary.received += xmls.length;
      const parsed: ParsedFile[] = xmls.map((xml, index) => ({ name: `SIEG ${type} ${day} #${skip + index + 1}`, xml, parsed: safeParse({ name: "", xml }) }));
      const owners = new Map<string, ParsedFile[]>();
      for (const file of parsed) {
        const value = file.parsed;
        if (value instanceof Error) { summary.rejected.push({ name: file.name, reason: value.message }); continue; }
        // Events are kept once per owner (they carry no company); documents go to every company they involve.
        const targets = value.kind === "event" ? [companies[0]] : companies.filter(cnpj => vaultFlow(cnpj, value) !== "terceiro");
        if (!targets.length) { outsideCompanies++; continue; }
        for (const cnpj of targets) owners.set(cnpj, [...(owners.get(cnpj) ?? []), file]);
      }
      for (const [cnpj, files] of owners) {
        const before = summary.stored;
        await storeVaultFiles(owner, actor, cnpj, files, SOURCE, summary);
        stored += summary.stored - before;
      }
      if (xmls.length === SIEG_TAKE) skip += SIEG_TAKE;
      else if (day < status.today) { day = nextDayOf(day); skip = 0; }
      else { skip = 0; break; } // today stays open: it is read again on the next run
      await saveState(owner, type, day, skip, now(), "partial", "", saved.stored + stored);
    }
    await saveState(owner, type, day, skip, now(), state, message, saved.stored + stored);
    if (error) break;
  }
  await finishVaultRun(owner, runId, summary, error ?? undefined);
  return { runId, summary, outsideCompanies, calls, complete, error, status: await getSiegStatus(owner, now()) };
}

async function saveState(owner: string, type: SiegType, day: string, skip: number, at: number, state: "ok" | "partial" | "error", message: string, stored: number) {
  const stamp = new Date(at).toISOString();
  await db().prepare(`INSERT INTO fiscal_vault_sync (owner_id,company_cnpj,source,doc_type,next_day,skip,last_run_at,last_state,last_message,stored,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(owner_id,company_cnpj,source,doc_type) DO UPDATE SET next_day=excluded.next_day, skip=excluded.skip, last_run_at=excluded.last_run_at, last_state=excluded.last_state, last_message=excluded.last_message, stored=excluded.stored, updated_at=excluded.updated_at`)
    .bind(owner, SCOPE, SOURCE, type, day, skip, stamp, state, message.slice(0, 300), stored, stamp).run();
}
