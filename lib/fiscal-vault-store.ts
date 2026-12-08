import { env } from "cloudflare:workers";
import { zipSync, strToU8 } from "fflate";
import { CatalogError } from "./catalog-auth";
import { getFiscalCompany } from "./fiscal-store";
import { CANCEL_EVENTS, parseVaultXml, vaultFlow, VaultParseError, type VaultDocument, type VaultEvent } from "./fiscal-vault-parse";
import type { VaultFilters, VaultIngestSummary, VaultItem, VaultListResult, VaultOverview, VaultRun, VaultSource } from "./fiscal-vault-types";

const PAGE = 50, MAX_BATCH_DOWNLOAD = 500, MAX_FILES = 500;
const TYPES = ["nfe", "nfce", "cte", "nfse"] as const;

function db(): D1Database { if (!env.DB) throw new CatalogError("O Cofre está temporariamente indisponível.", 503); return env.DB; }
function bucket(): R2Bucket { if (!env.BUCKET) throw new CatalogError("O armazenamento do Cofre está indisponível.", 503); return env.BUCKET; }
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
const day = /^\d{4}-\d{2}-\d{2}$/;

/** The company comes from the owner's registry; its CNPJ is what every query is scoped to. */
export async function vaultCompany(owner: string, companyId: string) {
  const company = await getFiscalCompany(owner, companyId);
  return { id: company.id, cnpj: company.cnpj, name: company.tradeName || company.legalName };
}

/** dhEmi carries the issuer's local offset; its calendar day is the fiscal day of the document. */
export function issuedDay(issuedAt: string): string {
  const value = issuedAt.slice(0, 10);
  if (!day.test(value)) throw new VaultParseError("DATE", "Data de emissão fora do formato.");
  return value;
}

/**
 * Stores fiscal XMLs for one company. Idempotent: the same document (type + key) is kept once per company;
 * the XML object is content-addressed, so a retry rewrites the same R2 key. Each file is one D1 batch.
 */
export async function ingestVaultXmls(owner: string, actor: string, companyId: string, files: { name: string; xml: string }[], source: VaultSource): Promise<VaultIngestSummary> {
  if (!files.length) throw new CatalogError("Envie ao menos um XML.");
  if (files.length > MAX_FILES) throw new CatalogError(`Envie no máximo ${MAX_FILES} XMLs por vez.`);
  const company = await vaultCompany(owner, companyId), runId = await startVaultRun(owner, actor, company.cnpj, source, files.length);
  const summary: VaultIngestSummary = { runId, received: files.length, stored: 0, duplicates: 0, events: 0, rejected: [] };
  await storeVaultFiles(owner, actor, company.cnpj, files.map(file => ({ ...file, parsed: safeParse(file) })), source, summary);
  await finishVaultRun(owner, runId, summary);
  return summary;
}

export async function startVaultRun(owner: string, actor: string, scope: string, source: VaultSource, received: number): Promise<string> {
  const runId = crypto.randomUUID();
  await db().prepare("INSERT INTO fiscal_vault_runs (owner_id,id,company_cnpj,source,started_at,state,received,created_by) VALUES (?,?,?,?,?,'running',?,?)")
    .bind(owner, runId, scope, source, new Date().toISOString(), received, actor).run();
  return runId;
}
export async function finishVaultRun(owner: string, runId: string, summary: VaultIngestSummary, failure?: string): Promise<void> {
  const state = failure ? "error" : summary.rejected.length === 0 ? "ok" : summary.stored + summary.duplicates + summary.events > 0 ? "partial" : "error";
  const message = failure ?? summary.rejected.slice(0, 3).map(r => r.name + ": " + r.reason).join(" | ");
  await db().prepare("UPDATE fiscal_vault_runs SET finished_at=?, state=?, received=?, stored=?, duplicates=?, rejected=?, message=? WHERE owner_id=? AND id=?")
    .bind(new Date().toISOString(), state, summary.received, summary.stored + summary.events, summary.duplicates, summary.rejected.length, message.slice(0, 500), owner, runId).run();
}

export type ParsedFile = { name: string; xml: string; parsed: VaultDocument | VaultEvent | VaultParseError };
export function safeParse(file: { name: string; xml: string }): ParsedFile["parsed"] {
  try { return parseVaultXml(file.xml); } catch (error) { return error instanceof VaultParseError ? error : new VaultParseError("READ", "XML não pôde ser lido."); }
}

/** Stores already parsed files for one company CNPJ, adding to the summary. One D1 batch per file. */
export async function storeVaultFiles(owner: string, actor: string, companyCnpj: string, files: ParsedFile[], source: VaultSource, summary: VaultIngestSummary): Promise<void> {
  const ownerHash = await sha256(owner), now = new Date().toISOString();
  for (const file of files) {
    if (file.parsed instanceof VaultParseError) { summary.rejected.push({ name: file.name, reason: file.parsed.message }); continue; }
    const sha = await sha256(file.xml), objectKey = `fiscal/cofre/xml/${ownerHash}/${sha}.xml`;
    try {
      if (file.parsed.kind === "event") {
        const event = file.parsed;
        await bucket().put(objectKey, file.xml, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
        const statements = [db().prepare("INSERT INTO fiscal_vault_events (owner_id,doc_type,doc_key,event_type,protocol,event_at,source,object_key,xml_sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
          .bind(owner, event.type, event.key, event.eventType, event.protocol, event.eventAt, source, objectKey, sha, now)];
        if (CANCEL_EVENTS.has(event.eventType)) statements.push(db().prepare(`UPDATE fiscal_vault_documents SET status='cancelled', cancelled_at=?, updated_at=? WHERE owner_id=? AND doc_key=? AND status<>'cancelled' AND doc_type IN (${event.type === "nfe" ? "'nfe','nfce'" : "'cte'"})`)
          .bind(event.eventAt, now, owner, event.key));
        const [inserted] = await db().batch(statements);
        if (inserted.meta.changes) summary.events++; else summary.duplicates++;
        continue;
      }
      const doc = file.parsed, flow = vaultFlow(companyCnpj, doc);
      if (flow === "terceiro") { summary.rejected.push({ name: file.name, reason: "A nota não tem esta empresa como emitente, destinatária ou tomadora." }); continue; }
      const issuedOn = issuedDay(doc.issuedAt);
      await bucket().put(objectKey, file.xml, { httpMetadata: { contentType: "application/xml; charset=utf-8" } });
      const eventType = doc.type === "cte" ? "cte" : "nfe";
      const [inserted] = await db().batch([
        db().prepare(`INSERT INTO fiscal_vault_documents (owner_id,id,company_cnpj,doc_type,doc_key,number,series,issued_at,issued_on,environment,flow,issuer_doc,issuer_name,recipient_doc,recipient_name,taker_doc,taker_name,total_cents,operation_type,status,cancelled_at,source,object_key,xml_sha256,xml_bytes,created_by,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner_id,company_cnpj,doc_type,doc_key) DO NOTHING`).bind(
          owner, crypto.randomUUID(), companyCnpj, doc.type, doc.key, doc.number, doc.series, doc.issuedAt, issuedOn, doc.environment, flow,
          doc.issuer.doc, doc.issuer.name, doc.recipient?.doc ?? "", doc.recipient?.name ?? "", doc.taker?.doc ?? "", doc.taker?.name ?? "",
          doc.totalCents, doc.operationType, doc.cancelled ? "cancelled" : "authorized", doc.cancelled ? doc.issuedAt : null, source, objectKey, sha,
          new TextEncoder().encode(file.xml).byteLength, actor, now, now),
        // A cancellation that arrived before the document is applied now.
        db().prepare(`UPDATE fiscal_vault_documents SET status='cancelled', cancelled_at=(SELECT MIN(e.event_at) FROM fiscal_vault_events e WHERE e.owner_id=fiscal_vault_documents.owner_id AND e.doc_type=? AND e.doc_key=fiscal_vault_documents.doc_key AND e.event_type IN ('110111','110112')), updated_at=?
          WHERE owner_id=? AND company_cnpj=? AND doc_type=? AND doc_key=? AND status='authorized' AND EXISTS (SELECT 1 FROM fiscal_vault_events e WHERE e.owner_id=? AND e.doc_type=? AND e.doc_key=? AND e.event_type IN ('110111','110112'))`)
          .bind(eventType, now, owner, companyCnpj, doc.type, doc.key, owner, eventType, doc.key),
      ]);
      if (inserted.meta.changes) summary.stored++; else summary.duplicates++;
    } catch (error) {
      summary.rejected.push({ name: file.name, reason: error instanceof VaultParseError ? error.message : "Falha ao guardar este XML. Envie de novo." });
    }
  }
}

/** Validates the query string filters; every value is bound, never interpolated. */
export function parseVaultFilters(params: URLSearchParams): VaultFilters {
  const get = (name: string) => { const values = params.getAll(name); if (values.length > 1) throw new CatalogError("Filtro repetido."); return values[0] ?? ""; };
  const from = get("from"), to = get("to"), type = get("type"), flow = get("flow"), status = get("status"), q = get("q").trim(), page = get("page") || "1";
  if (!day.test(from) || !day.test(to) || from > to) throw new CatalogError("Informe um período válido.");
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 370) throw new CatalogError("O período máximo é de 12 meses.");
  if (type && !(TYPES as readonly string[]).includes(type)) throw new CatalogError("Tipo de documento inválido.");
  if (flow && !["entrada", "saida"].includes(flow)) throw new CatalogError("Filtro de entrada/saída inválido.");
  if (status && !["authorized", "cancelled"].includes(status)) throw new CatalogError("Situação inválida.");
  if (q.length > 80) throw new CatalogError("Busca muito longa.");
  if (!/^\d{1,4}$/.test(page) || Number(page) < 1) throw new CatalogError("Página inválida.");
  return { from, to, type: type as VaultFilters["type"], flow: flow as VaultFilters["flow"], status: status as VaultFilters["status"], q, page: Number(page) };
}

function where(owner: string, cnpj: string, f: VaultFilters, withSearch = true) {
  const clauses = ["owner_id=?", "company_cnpj=?", "issued_on>=?", "issued_on<=?"], args: (string | number)[] = [owner, cnpj, f.from, f.to];
  if (f.type) { clauses.push("doc_type=?"); args.push(f.type); }
  if (f.flow) { clauses.push("flow=?"); args.push(f.flow); }
  if (f.status) { clauses.push("status=?"); args.push(f.status); }
  if (withSearch && f.q) {
    const digitsOnly = f.q.replace(/[.\-/\s]/g, "");
    if (/^\d+$/.test(digitsOnly)) {
      // Number, key or CNPJ: exact matches only, so the indexes keep working and nothing unexpected appears.
      clauses.push("(number=? OR doc_key=? OR issuer_doc=? OR recipient_doc=? OR taker_doc=?)"); args.push(String(Number(digitsOnly)), digitsOnly, digitsOnly, digitsOnly, digitsOnly);
    } else {
      const like = "%" + f.q.toUpperCase().replace(/[%_\\]/g, m => "\\" + m) + "%";
      clauses.push("(upper(issuer_name) LIKE ? ESCAPE '\\' OR upper(recipient_name) LIKE ? ESCAPE '\\' OR upper(taker_name) LIKE ? ESCAPE '\\' OR doc_key LIKE ? ESCAPE '\\')"); args.push(like, like, like, like);
    }
  }
  return { sql: clauses.join(" AND "), args };
}

const itemColumns = `id, doc_type AS type, doc_key AS key, number, series, issued_at AS issuedAt, issued_on AS issuedOn, environment, flow,
  issuer_doc AS issuerDoc, issuer_name AS issuerName, recipient_doc AS recipientDoc, recipient_name AS recipientName, taker_doc AS takerDoc, taker_name AS takerName,
  total_cents AS totalCents, status, cancelled_at AS cancelledAt, source, created_at AS createdAt`;

export async function listVault(owner: string, companyId: string, filters: VaultFilters): Promise<VaultListResult> {
  const company = await vaultCompany(owner, companyId), w = where(owner, company.cnpj, filters);
  const [rows, count] = await db().batch([
    db().prepare(`SELECT ${itemColumns} FROM fiscal_vault_documents WHERE ${w.sql} ORDER BY issued_at DESC, id LIMIT ? OFFSET ?`).bind(...w.args, PAGE, (filters.page - 1) * PAGE),
    db().prepare(`SELECT COUNT(*) AS total FROM fiscal_vault_documents WHERE ${w.sql}`).bind(...w.args),
  ]);
  return { company, items: rows.results as VaultItem[], total: Number((count.results[0] as { total: number }).total), page: filters.page, pageSize: PAGE };
}

/** Counts and values per type for the period, from the XML totals. Cancelled documents are counted apart and not summed in. */
export async function vaultOverview(owner: string, companyId: string, filters: VaultFilters): Promise<VaultOverview> {
  const company = await vaultCompany(owner, companyId), w = where(owner, company.cnpj, { ...filters, type: undefined, status: undefined, flow: undefined }, false);
  const [groups, runs, syncs] = await db().batch([
    db().prepare(`SELECT doc_type AS type, flow, status, COUNT(*) AS documents, SUM(total_cents) AS totalCents, SUM(CASE WHEN total_cents IS NULL THEN 1 ELSE 0 END) AS withoutValue
      FROM fiscal_vault_documents WHERE ${w.sql} GROUP BY doc_type, flow, status`).bind(...w.args),
    db().prepare(`SELECT id, source, started_at AS startedAt, finished_at AS finishedAt, state, received, stored, duplicates, rejected, message FROM fiscal_vault_runs WHERE owner_id=? AND company_cnpj=? ORDER BY started_at DESC LIMIT 10`).bind(owner, company.cnpj),
    db().prepare(`SELECT MAX(created_at) AS lastStoredAt, COUNT(*) AS documents FROM fiscal_vault_documents WHERE owner_id=? AND company_cnpj=?`).bind(owner, company.cnpj),
  ]);
  const base = () => ({ documents: 0, totalCents: 0, withoutValue: 0 });
  const byType = Object.fromEntries(TYPES.map(type => [type, { authorized: base(), cancelled: base(), entrada: base(), saida: base() }])) as VaultOverview["byType"];
  for (const row of groups.results as { type: (typeof TYPES)[number]; flow: "entrada" | "saida"; status: "authorized" | "cancelled"; documents: number; totalCents: number | null; withoutValue: number }[]) {
    const target = byType[row.type];
    const add = (bucketValue: { documents: number; totalCents: number; withoutValue: number }) => { bucketValue.documents += row.documents; bucketValue.totalCents += row.totalCents ?? 0; bucketValue.withoutValue += row.withoutValue; };
    add(target[row.status]);
    if (row.status === "authorized") add(target[row.flow]);
  }
  const totals = syncs.results[0] as { lastStoredAt: string | null; documents: number };
  return { company, from: filters.from, to: filters.to, byType, runs: runs.results as VaultRun[], lastStoredAt: totals.lastStoredAt, storedDocuments: Number(totals.documents) };
}

export async function readVaultXml(owner: string, companyId: string, id: string): Promise<{ name: string; xml: string }> {
  const company = await vaultCompany(owner, companyId);
  const row = await db().prepare("SELECT doc_type AS type, doc_key AS key, object_key AS objectKey, xml_sha256 AS sha FROM fiscal_vault_documents WHERE owner_id=? AND company_cnpj=? AND id=?").bind(owner, company.cnpj, id).first<{ type: string; key: string; objectKey: string; sha: string }>();
  if (!row) throw new CatalogError("Documento não encontrado.", 404);
  const object = await bucket().get(row.objectKey);
  if (!object) throw new CatalogError("O XML deste documento não está no armazenamento.", 404);
  const xml = await object.text();
  if (await sha256(xml) !== row.sha) throw new CatalogError("O XML guardado não confere com o registro. Nada foi entregue.", 409);
  return { name: `${row.type.toUpperCase()}-${row.key}.xml`, xml };
}

/** ZIP with the selected XMLs (or every XML matching the filters), at most 500 per file. */
export async function zipVault(owner: string, companyId: string, input: { ids?: string[]; filters?: VaultFilters }): Promise<{ name: string; bytes: Uint8Array; files: number }> {
  const company = await vaultCompany(owner, companyId);
  let rows: { id: string; type: string; key: string; objectKey: string; sha: string; flow: string; issuedOn: string }[];
  const columns = "id, doc_type AS type, doc_key AS key, object_key AS objectKey, xml_sha256 AS sha, flow, issued_on AS issuedOn";
  if (input.ids) {
    if (!input.ids.length || input.ids.length > MAX_BATCH_DOWNLOAD || input.ids.some(id => typeof id !== "string" || id.length > 64)) throw new CatalogError(`Selecione de 1 a ${MAX_BATCH_DOWNLOAD} notas.`);
    const unique = [...new Set(input.ids)];
    rows = [];
    for (let i = 0; i < unique.length; i += 90) {
      const chunk = unique.slice(i, i + 90);
      const result = await db().prepare(`SELECT ${columns} FROM fiscal_vault_documents WHERE owner_id=? AND company_cnpj=? AND id IN (${chunk.map(() => "?").join(",")})`).bind(owner, company.cnpj, ...chunk).all<(typeof rows)[number]>();
      rows.push(...result.results);
    }
  } else if (input.filters) {
    const w = where(owner, company.cnpj, input.filters);
    const count = await db().prepare(`SELECT COUNT(*) AS total FROM fiscal_vault_documents WHERE ${w.sql}`).bind(...w.args).first<{ total: number }>();
    if (!count?.total) throw new CatalogError("Nenhuma nota no filtro.", 404);
    if (count.total > MAX_BATCH_DOWNLOAD) throw new CatalogError(`O filtro tem ${count.total} notas. Baixe no máximo ${MAX_BATCH_DOWNLOAD} por vez: reduza o período.`);
    rows = (await db().prepare(`SELECT ${columns} FROM fiscal_vault_documents WHERE ${w.sql} ORDER BY issued_on`).bind(...w.args).all<(typeof rows)[number]>()).results;
  } else throw new CatalogError("Selecione as notas.");
  if (!rows.length) throw new CatalogError("Nenhuma nota encontrada.", 404);
  const files: Record<string, Uint8Array> = {};
  for (const row of rows) {
    const object = await bucket().get(row.objectKey);
    if (!object) throw new CatalogError(`O XML da chave ${row.key} não está no armazenamento. O ZIP não foi gerado.`, 409);
    const xml = await object.text();
    if (await sha256(xml) !== row.sha) throw new CatalogError(`O XML da chave ${row.key} não confere com o registro. O ZIP não foi gerado.`, 409);
    files[`${row.type.toUpperCase()}/${row.flow}/${row.key}.xml`] = strToU8(xml);
  }
  return { name: `cofre-${company.cnpj}-${new Date().toISOString().slice(0, 10)}.zip`, bytes: zipSync(files, { level: 6 }), files: rows.length };
}

const csvCell = (value: string) => /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const brMoney = (cents: number | null) => cents === null ? "" : (cents < 0 ? "-" : "") + Math.floor(Math.abs(cents) / 100).toString() + "," + String(Math.abs(cents) % 100).padStart(2, "0");
const typeLabel: Record<string, string> = { nfe: "NF-e", nfce: "NFC-e", cte: "CT-e", nfse: "NFS-e" };

/** CSV for Excel (pt-BR): semicolon separator, comma decimals, UTF-8 with BOM. At most 5.000 lines. */
export async function vaultReport(owner: string, companyId: string, filters: VaultFilters): Promise<{ name: string; csv: string }> {
  const company = await vaultCompany(owner, companyId), w = where(owner, company.cnpj, filters);
  const rows = (await db().prepare(`SELECT ${itemColumns} FROM fiscal_vault_documents WHERE ${w.sql} ORDER BY issued_at LIMIT 5001`).bind(...w.args).all<VaultItem>()).results;
  if (rows.length > 5000) throw new CatalogError("O relatório passa de 5.000 notas. Reduza o período.");
  const header = ["Tipo", "Entrada/Saída", "Situação", "Número", "Série", "Emissão", "Chave", "Emitente CNPJ/CPF", "Emitente", "Destinatário CNPJ/CPF", "Destinatário", "Tomador CNPJ/CPF", "Tomador", "Valor (R$)", "Origem"];
  const lines = rows.map(r => [typeLabel[r.type] ?? r.type, r.flow === "saida" ? "Saída" : "Entrada", r.status === "cancelled" ? "Cancelada" : "Autorizada", r.number, r.series, r.issuedOn.split("-").reverse().join("/"), r.key,
    r.issuerDoc, r.issuerName, r.recipientDoc, r.recipientName, r.takerDoc, r.takerName, brMoney(r.totalCents), r.source === "sieg" ? "SIEG" : r.source === "dfe" ? "SEFAZ" : "Envio manual"].map(v => csvCell(String(v ?? ""))).join(";"));
  return { name: `cofre-${company.cnpj}-${filters.from}-a-${filters.to}.csv`, csv: "﻿" + [header.join(";"), ...lines].join("\r\n") + "\r\n" };
}
