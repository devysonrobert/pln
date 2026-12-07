import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { normalizeFiscalCnpj } from "./fiscal-xml";
import { FISCAL_STATES, type FiscalCompany, type FiscalCompanyCommandResult, type FiscalCompaniesResult, type FiscalCompanyQuery, type FiscalState } from "./fiscal-types";

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
function db(): D1Database { if (!env.DB) throw new CatalogError("O módulo fiscal está sendo preparado. Tente novamente.", 503); return env.DB; }
function object(raw: unknown): Record<string, unknown> { if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CatalogError("Informe os dados da empresa."); return raw as Record<string, unknown>; }
function text(raw: unknown, label: string, max = 200, required = true): string {
  if (raw === undefined || raw === null) { if (required) throw new CatalogError(`Informe ${label}.`); return ""; }
  if (typeof raw !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const value = raw.trim();
  if ((required && !value) || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new CatalogError(`O campo ${label} é inválido.`);
  return value;
}
function state(raw: unknown): FiscalState { const value = text(raw, "UF", 2).toUpperCase(); if (!(FISCAL_STATES as readonly string[]).includes(value)) throw new CatalogError("Selecione uma UF brasileira válida."); return value as FiscalState; }
function cnpj(raw: unknown): string { try { return normalizeFiscalCnpj(text(raw, "CNPJ", 30)); } catch (error) { if (error instanceof CatalogError) throw error; throw new CatalogError(error instanceof Error ? error.message : "CNPJ inválido."); } }
function revision(raw: unknown): number { if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1 || raw >= Number.MAX_SAFE_INTEGER) throw new CatalogError("Informe a revisão atual da empresa."); return raw; }
function active(raw: unknown): boolean { if (typeof raw !== "boolean") throw new CatalogError("A situação da empresa deve ser ativa ou arquivada."); return raw; }
function onlyFields(input: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new CatalogError("O envio contém campos não permitidos. Este cadastro não recebe certificados, senhas ou credenciais.");
}
function conflict(): CatalogError { return new CatalogError("Esta empresa mudou. Atualize a lista antes de continuar.", 409); }
const columns = "id,cnpj,legal_name AS legalName,trade_name AS tradeName,state,active,revision,created_at AS createdAt,updated_at AS updatedAt,(SELECT COUNT(*) FROM fiscal_certificates fc WHERE fc.owner_id=fiscal_companies.owner_id AND fc.company_id=fiscal_companies.id AND fc.status='active') AS certificateCount";
type CompanyRow = Omit<FiscalCompany, "active" | "readiness" | "connection"> & { active: number; certificateCount: number };
function publicCompany(row: CompanyRow): FiscalCompany { const { certificateCount, ...rest } = row; return { ...rest, active: !!row.active, readiness: certificateCount ? "certificate_stored" : "not_configured", connection: { status: "not_configured", provider: null, certificateConfigured: !!certificateCount, lastSyncAt: null } }; }
export async function getFiscalCompany(owner: string, id: unknown): Promise<FiscalCompany> {
  const row = await db().prepare(`SELECT ${columns} FROM fiscal_companies WHERE owner_id=? AND id=?`).bind(owner, text(id, "empresa", 128)).first<CompanyRow>();
  if (!row) throw new CatalogError("Empresa não encontrada.", 404); return publicCompany(row);
}
export async function listFiscalCompanies(owner: string, input: FiscalCompanyQuery = {}): Promise<FiscalCompaniesResult> {
  if (input.includeArchived !== undefined && ![true, false, "true", "false"].includes(input.includeArchived)) throw new CatalogError("Filtro de empresas arquivadas inválido.");
  const clauses = ["owner_id=?"], args: string[] = [owner];
  if (input.includeArchived !== true && input.includeArchived !== "true") clauses.push("active=1");
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = normalize(text(input.q, "busca", 160, false)), cnpjQuery = q.replace(/[.\-/\s]/g, "");
  const rows = await db().prepare(`SELECT ${columns} FROM fiscal_companies WHERE ${clauses.join(" AND ")} ORDER BY active DESC,legal_name COLLATE NOCASE,id`).bind(...args).all<CompanyRow>();
  // This is the small company configuration registry, not the fiscal document/title collection.
  // SQLite lower() does not fold Portuguese accents; normalize this registry before matching.
  const items = rows.results.filter(row => !q || normalize(`${row.legalName} ${row.tradeName}`).includes(q) || (!!cnpjQuery && row.cnpj.toLowerCase().includes(cnpjQuery))).map(publicCompany);
  return { items, total: items.length };
}
type RequestRow = { action: string; payloadHash: string; companyId: string };
type Operation = { action: string; requestId: string; payloadHash: string; token: string; previous: RequestRow | null; gate: string; args: string[] };
async function requestRecord(owner: string, requestId: string): Promise<RequestRow | null> { return db().prepare("SELECT action,payload_hash AS payloadHash,company_id AS companyId FROM fiscal_requests WHERE owner_id=? AND request_id=?").bind(owner, requestId).first<RequestRow>(); }
function sameRequest(record: RequestRow, op: Pick<Operation, "action" | "payloadHash">): void { if (record.action !== op.action || record.payloadHash !== op.payloadHash) throw new CatalogError("Esta tentativa já foi usada para outros dados. Inicie uma nova operação.", 409); }
async function operation(owner: string, action: string, input: Record<string, unknown>, payload: unknown): Promise<Operation> {
  const requestId = text(input.requestId, "identificador da tentativa", 128), bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
  const payloadHash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join(""), token = uuid(), previous = await requestRecord(owner, requestId);
  const op = { action, requestId, payloadHash, token, previous, gate: "EXISTS(SELECT 1 FROM fiscal_requests WHERE owner_id=? AND request_id=? AND write_token=?)", args: [owner, requestId, token] };
  if (previous) sameRequest(previous, op); return op;
}
async function commit(owner: string, op: Operation, companyId: string, statements: D1PreparedStatement[]): Promise<FiscalCompanyCommandResult> {
  const header = [
    db().prepare("INSERT INTO fiscal_requests(owner_id,request_id,action,payload_hash,company_id,write_token,valid,created_at) VALUES(?,?,?,?,?,?,1,?) ON CONFLICT(owner_id,request_id) DO NOTHING").bind(owner, op.requestId, op.action, op.payloadHash, companyId, op.token, now()),
    db().prepare("UPDATE fiscal_requests SET valid=CASE WHEN action=? AND payload_hash=? THEN 1 ELSE 0 END WHERE owner_id=? AND request_id=?").bind(op.action, op.payloadHash, owner, op.requestId),
  ];
  try { await db().batch([...header, ...statements]); }
  catch (error) {
    let saved: RequestRow | null = null; try { saved = await requestRecord(owner, op.requestId); } catch { /* Original error remains actionable; same request can be retried. */ }
    if (saved) { sameRequest(saved, op); return { company: await getFiscalCompany(owner, saved.companyId) }; }
    if (error instanceof Error && /UNIQUE constraint failed.*fiscal_companies.*cnpj/i.test(error.message)) throw new CatalogError("Este CNPJ já está cadastrado, inclusive entre empresas arquivadas. Reative o cadastro existente.", 409);
    if (error instanceof Error && /fiscal_.*(?:valid|revision)|UNIQUE constraint failed|FOREIGN KEY constraint failed/i.test(error.message)) throw conflict();
    throw error;
  }
  const saved = await requestRecord(owner, op.requestId); if (!saved) throw conflict(); sameRequest(saved, op); return { company: await getFiscalCompany(owner, saved.companyId) };
}
function event(owner: string, op: Operation, id: string, revision: number, data: unknown): D1PreparedStatement {
  return db().prepare(`INSERT INTO fiscal_company_events(id,owner_id,company_id,revision,action,details_json,created_at) SELECT ?,?,?,?,?,?,? WHERE ${op.gate}`).bind(uuid(), owner, id, revision, op.action, JSON.stringify(data), now(), ...op.args);
}
export async function executeFiscalCommand(owner: string, raw: unknown): Promise<FiscalCompanyCommandResult> {
  const input = object(raw);
  if (input.action === "create_company") {
    onlyFields(input, ["action", "requestId", "cnpj", "legalName", "tradeName", "state"]);
    const clean = { cnpj: cnpj(input.cnpj), legalName: text(input.legalName, "razão social"), tradeName: text(input.tradeName, "nome fantasia", 200, false), state: state(input.state) };
    const op = await operation(owner, "create_company", input, clean); if (op.previous) return { company: await getFiscalCompany(owner, op.previous.companyId) };
    const id = uuid(), time = now();
    return commit(owner, op, id, [
      db().prepare(`INSERT INTO fiscal_companies(id,owner_id,cnpj,legal_name,trade_name,state,active,revision,write_token,created_at,updated_at) SELECT ?,?,?,?,?,?,1,1,?,?,? WHERE ${op.gate}`).bind(id, owner, clean.cnpj, clean.legalName, clean.tradeName, clean.state, op.token, time, time, ...op.args),
      event(owner, op, id, 1, { ...clean, active: true }),
    ]);
  }
  if (input.action === "update_company" || input.action === "archive_company") {
    const archive = input.action === "archive_company";
    onlyFields(input, ["action", "requestId", "id", "expectedRevision", ...(archive ? [] : ["legalName", "tradeName", "state", "active"])]);
    const id = text(input.id, "empresa", 128), expectedRevision = revision(input.expectedRevision), patch: { legalName?: string; tradeName?: string; state?: FiscalState; active?: boolean } = {};
    if (archive) patch.active = false;
    else {
      if (input.legalName !== undefined) patch.legalName = text(input.legalName, "razão social");
      if (input.tradeName !== undefined) patch.tradeName = text(input.tradeName, "nome fantasia", 200, false);
      if (input.state !== undefined) patch.state = state(input.state);
      if (input.active !== undefined) patch.active = active(input.active);
      if (!Object.keys(patch).length) throw new CatalogError("Informe ao menos um campo para atualizar.");
    }
    const op = await operation(owner, input.action, input, { id, expectedRevision, patch }); if (op.previous) return { company: await getFiscalCompany(owner, op.previous.companyId) };
    const current = await getFiscalCompany(owner, id); if (current.revision !== expectedRevision) throw conflict();
    const next = { legalName: patch.legalName ?? current.legalName, tradeName: patch.tradeName ?? current.tradeName, state: patch.state ?? current.state, active: patch.active ?? current.active };
    return commit(owner, op, id, [
      db().prepare(`UPDATE fiscal_companies SET revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END,legal_name=?,trade_name=?,state=?,active=?,write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${op.gate}`).bind(expectedRevision, next.legalName, next.tradeName, next.state, next.active ? 1 : 0, op.token, now(), owner, id, ...op.args),
      event(owner, op, id, expectedRevision + 1, { cnpj: current.cnpj, before: { legalName: current.legalName, tradeName: current.tradeName, state: current.state, active: current.active }, after: next }),
    ]);
  }
  throw new CatalogError("Operação fiscal não disponível. A conexão externa ainda não está configurada.");
}
