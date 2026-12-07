import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { parseFiscalXml } from "./fiscal-xml";
import { FINANCE_LIMITS, type FinanceCommandResult, type FinanceDirection, type FinanceDocument, type FinancePage, type FinanceQuery, type FinanceSummary, type FinanceTitle } from "./finance-types";

const encoder = new TextEncoder();
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function db(): D1Database { if (!env.DB) throw new CatalogError("O financeiro está sendo preparado. Tente novamente.", 503); return env.DB; }
function obj(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Informe os dados da operação."); return value as Record<string, unknown>; }
function text(value: unknown, label: string, max = 300, required = false): string {
  if (value === undefined || value === null) { if (required) throw new CatalogError(`Informe ${label}.`); return ""; }
  if (typeof value !== "string") throw new CatalogError(`O campo ${label} deve ser texto.`);
  const s = value.trim(); if ((required && !s) || s.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s)) throw new CatalogError(`O campo ${label} é inválido.`); return s;
}
function integer(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new CatalogError(`Informe ${label} em número inteiro válido.`); return value; }
function date(value: unknown, label: string): string { const v = text(value, label, 10, true); const d = new Date(`${v}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v || v < "2000-01-01" || v > "2100-12-31") throw new CatalogError(`Informe ${label} válido.`); return v; }
function direction(value: unknown): FinanceDirection { if (value !== "payable" && value !== "receivable") throw new CatalogError("Selecione contas a pagar ou a receber."); return value; }
function normalized(value: string): string { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9@#]+/g, " ").trim().replace(/\s+/g, " "); }
function cnpj(value: unknown, required = false): string { const v = text(value, "CNPJ", 30, required).replace(/[.\-/\s]/g, "").toUpperCase(); if (v && !/^[A-Z0-9]{12}[0-9]{2}$/.test(v)) throw new CatalogError("Informe um CNPJ com 14 caracteres."); return v; }
function safeTotal(values: number[]): number { const sum = values.reduce((s, n) => s + BigInt(integer(n, "valor em centavos")), 0n); if (sum > BigInt(Number.MAX_SAFE_INTEGER)) throw new CatalogError("O total excede a precisão financeira permitida."); return Number(sum); }
function conflict(): CatalogError { return new CatalogError("Este registro mudou ou já foi concluído. Atualize a tela antes de continuar.", 409); }
const digest = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), b => b.toString(16).padStart(2, "0")).join("");

const titleColumns = `t.id,t.direction,t.counterparty_name AS counterpartyName,t.counterparty_cnpj AS counterpartyCnpj,t.company_cnpj AS companyCnpj,t.economic_group AS economicGroup,t.due_on AS dueOn,t.amount_cents AS amountCents,t.settled_cents AS settledCents,t.balance_cents AS balanceCents,t.status,t.source,t.document_id AS documentId,t.installment_number AS installmentNumber,t.notes,t.revision,t.created_at AS createdAt,t.updated_at AS updatedAt`;
const documentColumns = `d.id,d.nf_key AS nfKey,d.number,d.series,d.company_cnpj AS companyCnpj,d.company_name AS companyName,d.counterparty_name AS counterpartyName,d.counterparty_cnpj AS counterpartyCnpj,d.economic_group AS economicGroup,d.direction,d.issued_on AS issuedOn,d.total_cents AS totalCents,d.status,d.source,d.draft_json AS draftJson,d.xml_sha256 AS xmlSha256,d.auto_created_titles AS autoCreatedTitles,d.notes,d.revision,d.created_at AS createdAt,d.updated_at AS updatedAt,(SELECT COUNT(*) FROM finance_titles t WHERE t.owner_id=d.owner_id AND t.document_id=d.id) AS titleCount`;
type DocumentRow = Omit<FinanceDocument, "installments" | "warnings" | "authorization" | "verification" | "autoCreatedTitles" | "scheduledCents" | "unscheduledCents"> & { draftJson: string; xmlSha256: string; autoCreatedTitles: number };
function publicDocument(row: DocumentRow): FinanceDocument {
  const { draftJson, xmlSha256: _hash, autoCreatedTitles, ...rest } = row, draft = JSON.parse(draftJson);
  const installments = draft.installments || [], scheduledCents = row.status === "confirmed" ? safeTotal(installments.map((item: { amountCents: number }) => item.amountCents)) : 0;
  return { ...rest, autoCreatedTitles: !!autoCreatedTitles, scheduledCents, unscheduledCents: row.totalCents - scheduledCents, installments, warnings: draft.warnings || [], authorization: draft.authorization, verification: { signatureVerified: false, sefazConsulted: false, currentStatusVerified: false } };
}
export async function getFinanceTitle(owner: string, id: unknown): Promise<FinanceTitle> { const row = await db().prepare(`SELECT ${titleColumns} FROM finance_titles t WHERE t.owner_id=? AND t.id=?`).bind(owner, text(id, "título", 128, true)).first<FinanceTitle>(); if (!row) throw new CatalogError("Título não encontrado.", 404); return row; }
async function documentRow(owner: string, id: unknown): Promise<DocumentRow> { const row = await db().prepare(`SELECT ${documentColumns} FROM finance_documents d WHERE d.owner_id=? AND d.id=?`).bind(owner, text(id, "documento", 128, true)).first<DocumentRow>(); if (!row) throw new CatalogError("Nota não encontrada.", 404); return row; }
export async function getFinanceDocument(owner: string, id: unknown): Promise<FinanceDocument> { return publicDocument(await documentRow(owner, id)); }

type RequestRow = { action: string; payloadHash: string; entityType: "title" | "document"; entityId: string };
type Operation = { requestId: string; action: string; payloadHash: string; token: string; previous: RequestRow | null; gate: string; args: string[] };
async function requestRecord(owner: string, requestId: string): Promise<RequestRow | null> { return db().prepare("SELECT action,payload_hash AS payloadHash,entity_type AS entityType,entity_id AS entityId FROM finance_requests WHERE owner_id=? AND request_id=?").bind(owner, requestId).first<RequestRow>(); }
function sameRequest(row: RequestRow, op: Operation): void { if (row.action !== op.action || row.payloadHash !== op.payloadHash) throw new CatalogError("Esta tentativa já corresponde a outros dados. Inicie uma nova operação.", 409); }
async function result(owner: string, row: RequestRow): Promise<FinanceCommandResult> { return row.entityType === "title" ? { title: await getFinanceTitle(owner, row.entityId) } : { document: await getFinanceDocument(owner, row.entityId) }; }
async function operation(owner: string, action: string, input: Record<string, unknown>, payload: unknown): Promise<Operation> {
  const requestId = text(input.requestId, "identificador da tentativa", 128, true), payloadHash = await digest(JSON.stringify(payload)), token = uuid();
  const previous = await requestRecord(owner, requestId);
  const op = { requestId, action, payloadHash, token, previous, gate: "EXISTS(SELECT 1 FROM finance_requests WHERE owner_id=? AND request_id=? AND write_token=?)", args: [owner, requestId, token] };
  if (previous) sameRequest(previous, op); return op;
}
async function commit(owner: string, op: Operation, entityType: "title" | "document", entityId: string, statements: D1PreparedStatement[]): Promise<FinanceCommandResult> {
  const header = [
    db().prepare("INSERT INTO finance_requests(owner_id,request_id,action,payload_hash,entity_type,entity_id,write_token,valid,created_at) VALUES(?,?,?,?,?,?,?,1,?) ON CONFLICT(owner_id,request_id) DO NOTHING").bind(owner, op.requestId, op.action, op.payloadHash, entityType, entityId, op.token, now()),
    db().prepare("UPDATE finance_requests SET valid=CASE WHEN action=? AND payload_hash=? THEN 1 ELSE 0 END WHERE owner_id=? AND request_id=?").bind(op.action, op.payloadHash, owner, op.requestId),
  ];
  try { await db().batch([...header, ...statements]); }
  catch (error) {
    let saved: RequestRow | null = null; try { saved = await requestRecord(owner, op.requestId); } catch { /* Preserve the original error; a retry uses the same identity. */ }
    if (saved) { sameRequest(saved, op); return result(owner, saved); }
    if (error instanceof Error && /finance_.*(?:valid|revision)|UNIQUE constraint failed|FOREIGN KEY constraint failed/i.test(error.message)) throw conflict();
    throw error;
  }
  const saved = await requestRecord(owner, op.requestId); if (!saved) throw conflict(); sameRequest(saved, op); return result(owner, saved);
}
function event(owner: string, op: Operation, entityType: "title" | "document", entityId: string, revision: number, amountCents: number, occurredOn: string, details: unknown): D1PreparedStatement {
  return db().prepare(`INSERT INTO finance_events(id,owner_id,entity_type,entity_id,revision,action,amount_cents,occurred_on,details_json,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${op.gate}`).bind(uuid(), owner, entityType, entityId, revision, op.action, amountCents, occurredOn, JSON.stringify(details), now(), ...op.args);
}
function titleInserts(owner: string, op: Operation, rows: Omit<FinanceTitle, "createdAt" | "updatedAt" | "revision">[]): D1PreparedStatement[] {
  const time = now(), payload = JSON.stringify(rows.map(r => ({ ...r, searchText: normalized([r.counterpartyName, r.counterpartyCnpj, r.companyCnpj, r.economicGroup, r.installmentNumber, r.notes].join(" ")) })));
  return [db().prepare(`INSERT INTO finance_titles(id,owner_id,direction,counterparty_name,counterparty_cnpj,company_cnpj,economic_group,due_on,amount_cents,settled_cents,balance_cents,status,source,document_id,installment_number,notes,search_text,revision,write_token,created_at,updated_at)
    SELECT json_extract(j.value,'$.id'),?,json_extract(j.value,'$.direction'),json_extract(j.value,'$.counterpartyName'),json_extract(j.value,'$.counterpartyCnpj'),json_extract(j.value,'$.companyCnpj'),json_extract(j.value,'$.economicGroup'),json_extract(j.value,'$.dueOn'),json_extract(j.value,'$.amountCents'),0,json_extract(j.value,'$.amountCents'),'open',json_extract(j.value,'$.source'),json_extract(j.value,'$.documentId'),json_extract(j.value,'$.installmentNumber'),json_extract(j.value,'$.notes'),json_extract(j.value,'$.searchText'),1,?,?,? FROM json_each(?) j WHERE ${op.gate}`).bind(owner, op.token, time, time, payload, ...op.args),
    db().prepare(`INSERT INTO finance_events(id,owner_id,entity_type,entity_id,revision,action,amount_cents,occurred_on,details_json,created_at) SELECT lower(hex(randomblob(16))),?,'title',json_extract(j.value,'$.id'),1,'create_title',json_extract(j.value,'$.amountCents'),?,json_object('source',json_extract(j.value,'$.source'),'documentId',json_extract(j.value,'$.documentId')),? FROM json_each(?) j WHERE ${op.gate}`).bind(owner, today(), time, payload, ...op.args)];
}
function installmentPlan(value: unknown, totalCents: number, allowDifference = false): { number: string; dueOn: string; amountCents: number }[] {
  if (!Array.isArray(value) || !value.length || value.length > FINANCE_LIMITS.installments) throw new CatalogError("Informe de 1 a 100 parcelas antes de confirmar.");
  const numbers = new Set<string>();
  const plan = value.map(raw => { const i = obj(raw), number = text(i.number, "número da parcela", 60, true); if (numbers.has(number)) throw new CatalogError("Há números de parcela repetidos."); numbers.add(number); return { number, dueOn: date(i.dueOn, "vencimento da parcela"), amountCents: integer(i.amountCents, "valor da parcela em centavos", 1) }; });
  const sum = safeTotal(plan.map(i => i.amountCents));
  if (sum > totalCents) throw new CatalogError("A soma das parcelas excede o total da nota. Revise os valores; nenhum título foi criado.");
  if (!allowDifference && sum !== totalCents) throw new CatalogError("A soma das parcelas difere do total da nota. Confira a diferença antes de criar os títulos.");
  return plan;
}
function invoiceTitles(document: Pick<FinanceDocument, "id" | "direction" | "counterpartyName" | "counterpartyCnpj" | "companyCnpj" | "economicGroup">, plan: { number: string; dueOn: string; amountCents: number }[], notes = "") {
  return plan.map(i => ({ id: uuid(), direction: document.direction, counterpartyName: document.counterpartyName, counterpartyCnpj: document.counterpartyCnpj, companyCnpj: document.companyCnpj, economicGroup: document.economicGroup, dueOn: i.dueOn, amountCents: i.amountCents, settledCents: 0, balanceCents: i.amountCents, status: "open" as const, source: "imported_xml" as const, documentId: document.id, installmentNumber: i.number, notes }));
}

async function createTitle(owner: string, input: Record<string, unknown>): Promise<FinanceCommandResult> {
  const counterpartyName = text(input.counterpartyName, "nome do cliente ou fornecedor", 300, true);
  const clean = { direction: direction(input.direction), counterpartyName, counterpartyCnpj: cnpj(input.counterpartyCnpj), companyCnpj: cnpj(input.companyCnpj), economicGroup: text(input.economicGroup, "grupo econômico", 300) || counterpartyName, dueOn: date(input.dueOn, "vencimento"), amountCents: integer(input.amountCents, "valor em centavos", 1), notes: text(input.notes, "observações", 2000) };
  const op = await operation(owner, "create_title", input, clean); if (op.previous) return result(owner, op.previous);
  const id = uuid(); const rows = [{ ...clean, id, settledCents: 0, balanceCents: clean.amountCents, status: "open" as const, source: "manual" as const, documentId: null, installmentNumber: "" }];
  return commit(owner, op, "title", id, titleInserts(owner, op, rows));
}
async function settleTitle(owner: string, input: Record<string, unknown>): Promise<FinanceCommandResult> {
  const clean = { id: text(input.id, "título", 128, true), expectedRevision: integer(input.expectedRevision, "revisão", 1, Number.MAX_SAFE_INTEGER - 1), amountCents: integer(input.amountCents, "valor da baixa em centavos", 1), settledOn: date(input.settledOn, "data da baixa"), notes: text(input.notes, "observações", 2000) };
  if (clean.settledOn > today()) throw new CatalogError("A data da baixa não pode estar no futuro.");
  const op = await operation(owner, "settle_title", input, clean); if (op.previous) return result(owner, op.previous);
  const title = await getFinanceTitle(owner, clean.id); if (title.revision !== clean.expectedRevision || !["open", "partial"].includes(title.status)) throw conflict();
  if (clean.amountCents > title.balanceCents) throw new CatalogError("O valor da baixa excede o saldo do título.");
  return commit(owner, op, "title", title.id, [
    db().prepare(`UPDATE finance_titles SET revision=CASE WHEN revision=? AND status IN ('open','partial') AND balance_cents>=? THEN revision+1 ELSE 0 END,settled_cents=settled_cents+?,balance_cents=balance_cents-?,status=CASE WHEN balance_cents=? THEN 'settled' ELSE 'partial' END,write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${op.gate}`).bind(clean.expectedRevision, clean.amountCents, clean.amountCents, clean.amountCents, clean.amountCents, op.token, now(), owner, title.id, ...op.args),
    event(owner, op, "title", title.id, title.revision + 1, clean.amountCents, clean.settledOn, { notes: clean.notes, previousBalanceCents: title.balanceCents }),
  ]);
}
async function cancelTitle(owner: string, input: Record<string, unknown>): Promise<FinanceCommandResult> {
  const clean = { id: text(input.id, "título", 128, true), expectedRevision: integer(input.expectedRevision, "revisão", 1, Number.MAX_SAFE_INTEGER - 1), reason: text(input.reason, "motivo do cancelamento", 1000, true) };
  const op = await operation(owner, "cancel_title", input, clean); if (op.previous) return result(owner, op.previous);
  const title = await getFinanceTitle(owner, clean.id); if (title.revision !== clean.expectedRevision || !["open", "partial"].includes(title.status)) throw conflict();
  return commit(owner, op, "title", title.id, [
    db().prepare(`UPDATE finance_titles SET revision=CASE WHEN revision=? AND status IN ('open','partial') THEN revision+1 ELSE 0 END,status='canceled',write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${op.gate}`).bind(clean.expectedRevision, op.token, now(), owner, title.id, ...op.args),
    event(owner, op, "title", title.id, title.revision + 1, 0, today(), { reason: clean.reason, canceledBalanceCents: title.balanceCents }),
  ]);
}
async function importXml(owner: string, input: Record<string, unknown>): Promise<FinanceCommandResult> {
  if (typeof input.xml !== "string" || !input.xml.trim()) throw new CatalogError("Selecione um XML de NF-e autorizada.");
  if (encoder.encode(input.xml).byteLength > FINANCE_LIMITS.xmlBytes) throw new CatalogError("O XML deve ter até 1 MiB.", 413);
  const selectedDirection = direction(input.direction), companyCnpj = cnpj(input.companyCnpj, true);
  const xmlHash = await digest(input.xml), op = await operation(owner, "import_xml", input, { xmlHash, direction: selectedDirection, companyCnpj }); if (op.previous) return result(owner, op.previous);
  let draft: Awaited<ReturnType<typeof parseFiscalXml>>;
  try { draft = await parseFiscalXml(input.xml, { companyCnpj, direction: selectedDirection }); }
  catch (error) { throw new CatalogError(error instanceof Error ? error.message : "O XML não pôde ser validado."); }
  if (draft.installments.length > FINANCE_LIMITS.installments) throw new CatalogError("Esta versão permite até 100 parcelas por nota. O XML não foi importado; revise o plano de cobrança.");
  const existing = await db().prepare("SELECT id,xml_sha256 AS xmlSha256,direction,company_cnpj AS companyCnpj FROM finance_documents WHERE owner_id=? AND company_cnpj=? AND direction=? AND nf_key=?").bind(owner, companyCnpj, selectedDirection, draft.nfKey).first<{ id: string; xmlSha256: string; direction: string; companyCnpj: string }>();
  if (existing) { if (existing.xmlSha256 !== xmlHash || existing.direction !== selectedDirection || existing.companyCnpj !== companyCnpj) throw new CatalogError("Esta NF-e já foi importada com outro conteúdo ou empresa. O documento original foi preservado.", 409); return commit(owner, op, "document", existing.id, []); }
  const id = uuid(), time = now(), company = selectedDirection === "receivable" ? draft.issuer : draft.recipient, counterpart = selectedDirection === "receivable" ? draft.recipient : draft.issuer;
  const totalCents = integer(draft.totalCents, "total da nota em centavos", 1), issuedOn = date(draft.issuedOn, "emissão");
  const { originalXml: _xml, ...normalizedDraft } = draft;
  // Fiscal structure, purpose or duplicate tags do not establish an obligation to pay.
  // Every new document needs the user's explicit financial confirmation, in either direction.
  const draftJson = JSON.stringify({ ...normalizedDraft, requiresReview: true, warnings: [...draft.warnings, "Confira se esta operação gera obrigação financeira antes de confirmar as parcelas. A importação do XML não cria títulos automaticamente."] });
  if (encoder.encode(draftJson).byteLength + encoder.encode(input.xml).byteLength > 1_800_000) throw new CatalogError("Os dados deste XML excedem o tamanho de armazenamento permitido.", 413);
  const searchText = normalized([draft.nfKey, draft.number, draft.series, company.name, companyCnpj, counterpart.name, counterpart.cnpj].join(" "));
  const statements = [db().prepare(`INSERT INTO finance_documents(id,owner_id,nf_key,number,series,direction,company_cnpj,company_name,counterparty_cnpj,counterparty_name,economic_group,issued_on,total_cents,status,source,xml_sha256,original_xml,draft_json,notes,auto_created_titles,search_text,revision,write_token,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,'imported_xml',?,?,?,'',?,?,1,?,?,? WHERE ${op.gate}`)
    .bind(id, owner, draft.nfKey, draft.number, draft.series, selectedDirection, companyCnpj, company.name, counterpart.cnpj, counterpart.name, counterpart.name, issuedOn, totalCents, "draft", xmlHash, input.xml, draftJson, 0, searchText, op.token, time, time, ...op.args),
    event(owner, op, "document", id, 1, totalCents, today(), { source: "imported_xml", autoCreatedTitles: false, requiresFinancialConfirmation: true, signatureVerified: false, sefazConsulted: false }),
  ];
  return commit(owner, op, "document", id, statements);
}
async function confirmDocument(owner: string, input: Record<string, unknown>): Promise<FinanceCommandResult> {
  const id = text(input.id, "nota", 128, true), expectedRevision = integer(input.expectedRevision, "revisão", 1, Number.MAX_SAFE_INTEGER - 1);
  const doc = await documentRow(owner, id), plan = installmentPlan(input.installments, doc.totalCents, true), economicGroup = text(input.economicGroup, "grupo econômico", 300) || doc.counterpartyName, notes = text(input.notes, "observações", 2000);
  const scheduledCents = safeTotal(plan.map(item => item.amountCents)), unscheduledCents = doc.totalCents - scheduledCents, acknowledgeDifference = input.acknowledgeDifference === true;
  if (unscheduledCents && (!acknowledgeDifference || !notes)) throw new CatalogError("Há uma diferença entre a nota e as parcelas. Confirme que deseja manter essa diferença sem agendamento e informe o motivo; nenhum pagamento será presumido.");
  const op = await operation(owner, "confirm_document", input, { id, expectedRevision, plan, economicGroup, notes, acknowledgeDifference }); if (op.previous) return result(owner, op.previous);
  if (doc.status !== "draft" || doc.revision !== expectedRevision) throw conflict();
  const financialReview = { scheduledCents, unscheduledCents, acknowledgeDifference, notes };
  const draft = { ...JSON.parse(doc.draftJson), installments: plan, requiresReview: false, financialReview };
  return commit(owner, op, "document", id, [
    db().prepare(`UPDATE finance_documents SET revision=CASE WHEN revision=? AND status='draft' THEN revision+1 ELSE 0 END,status='confirmed',draft_json=?,economic_group=?,notes=?,write_token=?,updated_at=? WHERE owner_id=? AND id=? AND ${op.gate}`).bind(expectedRevision, JSON.stringify(draft), economicGroup, notes, op.token, now(), owner, id, ...op.args),
    ...titleInserts(owner, op, invoiceTitles({ ...doc, economicGroup }, plan, notes)),
    event(owner, op, "document", id, expectedRevision + 1, scheduledCents, today(), { installmentCount: plan.length, reviewed: true, ...financialReview }),
  ]);
}

export async function executeFinanceCommand(owner: string, raw: unknown): Promise<FinanceCommandResult> {
  const input = obj(raw);
  switch (input.action) {
    case "create_title": return createTitle(owner, input);
    case "settle_title": return settleTitle(owner, input);
    case "cancel_title": return cancelTitle(owner, input);
    case "import_xml": return importXml(owner, input);
    case "confirm_document": return confirmDocument(owner, input);
    default: throw new CatalogError("Operação financeira não reconhecida.");
  }
}
function queryWhere(owner: string, input: FinanceQuery, document = false): { sql: string; params: unknown[] } {
  const alias = document ? "d" : "t", clauses = [`${alias}.owner_id=?`], params: unknown[] = [owner];
  if (input.direction) { clauses.push(`${alias}.direction=?`); params.push(direction(input.direction)); }
  if (input.companyCnpj) { clauses.push(`${alias}.company_cnpj=?`); params.push(cnpj(input.companyCnpj, true)); }
  if (input.month) {
    const month = text(input.month, "mês", 7, true); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new CatalogError("Selecione um mês válido.");
    const from = date(`${month}-01`, "mês"), [y, m] = month.split("-").map(Number), to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    clauses.push(`${alias}.${document ? "issued_on" : "due_on"}>=? AND ${alias}.${document ? "issued_on" : "due_on"}<=?`); params.push(from, to);
  }
  const status = input.status || "all";
  if (status !== "all") {
    if (!document && status === "outstanding") clauses.push("t.status IN ('open','partial')");
    else { const allowed = document ? ["draft", "confirmed"] : ["open", "partial", "settled", "canceled"]; if (!allowed.includes(status)) throw new CatalogError("Selecione uma situação válida."); clauses.push(`${alias}.status=?`); params.push(status); }
  }
  for (const term of normalized(text(input.q, "busca", 160)).split(" ").filter(Boolean)) { clauses.push(`instr(${alias}.search_text,?)>0`); params.push(term); }
  return { sql: clauses.join(" AND "), params };
}
function pagination(input: FinanceQuery) { return { page: integer(Number(input.page || 1), "página", 1, 100_000), pageSize: integer(Number(input.pageSize || FINANCE_LIMITS.pageSize), "tamanho da página", 1, FINANCE_LIMITS.maximumPageSize) }; }
export async function getFinanceSection(owner: string, section: unknown, input: FinanceQuery = {}): Promise<FinancePage<FinanceTitle> | FinancePage<FinanceDocument> | FinanceSummary | FinanceCommandResult> {
  if ((section === "titles" || section === "documents") && input.id) {
    const item = section === "titles" ? await getFinanceTitle(owner, input.id) : await getFinanceDocument(owner, input.id);
    if ((input.companyCnpj && item.companyCnpj !== cnpj(input.companyCnpj, true)) || (input.direction && item.direction !== direction(input.direction))) throw new CatalogError("Registro não encontrado para a empresa e direção selecionadas.", 404);
    return section === "titles" ? { title: item as FinanceTitle } : { document: item as FinanceDocument };
  }
  if (section === "titles" || section === "documents") {
    const isDocument = section === "documents", w = queryWhere(owner, input, isDocument), p = pagination(input), source = isDocument ? "finance_documents d" : "finance_titles t";
    const result = await db().batch([
      db().prepare(`SELECT ${isDocument ? documentColumns : titleColumns} FROM ${source} WHERE ${w.sql} ORDER BY ${isDocument ? "d.issued_on DESC,d.created_at DESC,d.id" : "t.due_on,t.created_at,t.id"} LIMIT ? OFFSET ?`).bind(...w.params, p.pageSize, (p.page - 1) * p.pageSize),
      db().prepare(`SELECT COUNT(*) AS total FROM ${source} WHERE ${w.sql}`).bind(...w.params),
    ]);
    return { ...p, total: Number((result[1].results[0] as { total: number }).total), items: isDocument ? (result[0].results as unknown as DocumentRow[]).map(publicDocument) : result[0].results as unknown as FinanceTitle[] } as FinancePage<FinanceTitle> | FinancePage<FinanceDocument>;
  }
  if (section === "summary") {
    const w = queryWhere(owner, input), asOfDate = input.asOfDate ? date(input.asOfDate, "data de referência") : today();
    const sums = await db().prepare(`SELECT COUNT(*) AS titleCount,COALESCE(SUM(status='open'),0) AS openCount,COALESCE(SUM(status='partial'),0) AS partialCount,COALESCE(SUM(status='settled'),0) AS settledCount,COALESCE(SUM(status='canceled'),0) AS canceledCount,COALESCE(SUM(amount_cents),0) AS amountCents,COALESCE(SUM(CASE WHEN status IN ('open','partial') THEN balance_cents ELSE 0 END),0) AS openCents,COALESCE(SUM(CASE WHEN status IN ('open','partial') AND due_on<? THEN balance_cents ELSE 0 END),0) AS overdueCents,COALESCE(SUM(settled_cents),0) AS settledCents,COALESCE(SUM(CASE WHEN status='canceled' THEN balance_cents ELSE 0 END),0) AS canceledCents FROM finance_titles t WHERE ${w.sql}`).bind(asOfDate, ...w.params).first<Omit<FinanceSummary, "direction" | "month" | "asOfDate">>();
    for (const amount of Object.values(sums!)) integer(amount, "total do painel");
    return { ...sums!, direction: input.direction ? direction(input.direction) : "all", month: input.month || "", asOfDate };
  }
  throw new CatalogError("Seção financeira não reconhecida.");
}
