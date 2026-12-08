import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { CREDIT_CATEGORIES, CREDIT_RULE_KINDS, estimateInputCredit, normalizeRuleValue, type CreditCategory, type CreditDocument, type CreditRule, type CreditRuleKind } from "./fiscal-tax-credit";
import { extractNfeTaxes, taxFlow, TaxExtractError, TAX_EXTRACTOR_VERSION, type TaxItem } from "./fiscal-tax-extract";
import { TAX_MONTH_BATCH, type TaxDay, type TaxDocumentIssue, type TaxFlowTotals, type TaxMonthResult } from "./fiscal-tax-types";

function db(): D1Database { if (!env.DB) throw new CatalogError("O fiscal está sendo preparado. Tente novamente.", 503); return env.DB; }

/**
 * Source of the month: NF-e imported in the financial module plus authorized production NF-e (modelo 55) of the
 * Cofre de Notas that are not already there (same key). The cache table keys both by their own document id.
 */
const SOURCE = `src AS (
  SELECT d.id, d.owner_id, d.xml_sha256, d.issued_on, d.company_cnpj, d.created_at, d.number, d.series, d.counterparty_name, d.counterparty_cnpj, d.direction, d.original_xml, NULL AS object_key
    FROM finance_documents d WHERE d.owner_id=? AND d.company_cnpj=? AND d.issued_on BETWEEN ? AND ?
  UNION ALL
  SELECT v.id, v.owner_id, v.xml_sha256, v.issued_on, v.company_cnpj, v.created_at, v.number, v.series,
         CASE WHEN v.issuer_doc=v.company_cnpj THEN v.recipient_name ELSE v.issuer_name END,
         CASE WHEN v.issuer_doc=v.company_cnpj THEN v.recipient_doc ELSE v.issuer_doc END,
         CASE WHEN v.issuer_doc=v.company_cnpj THEN 'receivable' ELSE 'payable' END, NULL, v.object_key
    FROM fiscal_vault_documents v
   WHERE v.owner_id=? AND v.company_cnpj=? AND v.issued_on BETWEEN ? AND ? AND v.doc_type='nfe' AND v.status='authorized' AND v.environment='production'
     AND NOT EXISTS (SELECT 1 FROM finance_documents x WHERE x.owner_id=v.owner_id AND x.company_cnpj=v.company_cnpj AND x.nf_key=v.doc_key))`;
const sourceArgs = (owner: string, companyCnpj: string, first: string, last: string) => [owner, companyCnpj, first, last, owner, companyCnpj, first, last];
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");

function companyCnpjOf(raw: unknown): string {
  const companyCnpj = (typeof raw === "string" ? raw : "").replace(/[.\-/\s]/g, "").toUpperCase();
  if (!/^[A-Z0-9]{12}[0-9]{2}$/.test(companyCnpj)) throw new CatalogError("Selecione a empresa para acompanhar os impostos.");
  return companyCnpj;
}

export function parseTaxMonthQuery(params: Record<string, string>): { companyCnpj: string; month: string } {
  const companyCnpj = companyCnpjOf(params.companyCnpj);
  const month = params.month ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < "2000-01" || month > "2100-12") throw new CatalogError("Informe o mês no formato AAAA-MM.");
  return { companyCnpj, month };
}

export function monthRange(month: string): { first: string; last: string; days: string[] } {
  const [year, monthNumber] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  return { first: days[0], last: days[days.length - 1], days };
}

export const emptyTotals = (): TaxFlowTotals => ({ documents: 0, productsCents: 0, invoiceCents: 0, icmsBaseCents: 0, icmsCents: 0, icmsStCents: 0, fcpCents: 0, fcpStCents: 0, ipiCents: 0, ipiDevolCents: 0, pisCents: 0, cofinsCents: 0 });
const MONEY_KEYS = ["productsCents", "invoiceCents", "icmsBaseCents", "icmsCents", "icmsStCents", "fcpCents", "fcpStCents", "ipiCents", "ipiDevolCents", "pisCents", "cofinsCents"] as const;

function add(target: TaxFlowTotals, source: TaxFlowTotals): void {
  target.documents += source.documents;
  for (const key of MONEY_KEYS) {
    const sum = target[key] + source[key];
    if (!Number.isSafeInteger(sum)) throw new CatalogError("O total do mês excede a precisão permitida.", 500);
    target[key] = sum;
  }
}

type Pending = { id: string; xmlSha256: string; issuedOn: string; originalXml: string | null; objectKey: string | null };

/** Vault XMLs live in R2; the stored hash must match before anything is extracted from them. */
async function pendingXml(row: Pending): Promise<string> {
  if (row.originalXml !== null) return row.originalXml;
  const object = row.objectKey && env.BUCKET ? await env.BUCKET.get(row.objectKey) : null;
  if (!object) throw new TaxExtractError("XML_UNAVAILABLE", "XML do Cofre indisponível.");
  const xml = await object.text();
  if (hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(xml))) !== row.xmlSha256) throw new TaxExtractError("XML_MISMATCH", "XML do Cofre não confere com o registro.");
  return xml;
}

/** Fills the derived cache for at most TAX_MONTH_BATCH documents per call. Idempotent. */
async function extractPending(owner: string, companyCnpj: string, first: string, last: string): Promise<void> {
  const pending = await db().prepare(
    `WITH ${SOURCE} SELECT d.id, d.xml_sha256 AS xmlSha256, d.issued_on AS issuedOn, d.original_xml AS originalXml, d.object_key AS objectKey
       FROM src d
       LEFT JOIN fiscal_tax_documents f ON f.owner_id=d.owner_id AND f.document_id=d.id AND f.xml_sha256=d.xml_sha256 AND f.extractor_version=?
      WHERE f.document_id IS NULL
      ORDER BY d.issued_on, d.id LIMIT ?`,
  ).bind(...sourceArgs(owner, companyCnpj, first, last), TAX_EXTRACTOR_VERSION, TAX_MONTH_BATCH).all<Pending>();
  if (!pending.results.length) return;
  const at = new Date().toISOString();
  const xmls = await Promise.all(pending.results.map(row => pendingXml(row).catch((error: unknown) => error instanceof TaxExtractError ? error : new TaxExtractError("XML_UNAVAILABLE", "XML indisponível."))));
  const statements = pending.results.map((row, index) => {
    let values: unknown[];
    try {
      const xml = xmls[index];
      if (xml instanceof TaxExtractError) throw xml;
      const extraction = extractNfeTaxes(xml);
      const t = extraction.totals;
      const detail = JSON.stringify({ cfops: extraction.cfops, items: extraction.items, discountCents: t.discountCents, freightCents: t.freightCents, insuranceCents: t.insuranceCents, otherCents: t.otherCents, icmsDesonCents: t.icmsDesonCents, icmsStBaseCents: t.icmsStBaseCents });
      values = ["ok", null, taxFlow(companyCnpj, extraction), extraction.purpose, t.productsCents, t.invoiceCents, t.icmsBaseCents, t.icmsCents, t.icmsStCents, t.fcpCents, t.fcpStCents, t.ipiCents, t.ipiDevolCents, t.pisCents, t.cofinsCents, detail];
    } catch (error) {
      const code = error instanceof TaxExtractError ? error.code : "UNEXPECTED";
      values = ["error", code, null, null, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, "{}"];
    }
    return db().prepare(
      `INSERT INTO fiscal_tax_documents (owner_id,document_id,company_cnpj,xml_sha256,extractor_version,issued_on,status,error_code,flow,purpose,products_cents,invoice_cents,icms_base_cents,icms_cents,icms_st_cents,fcp_cents,fcp_st_cents,ipi_cents,ipi_devol_cents,pis_cents,cofins_cents,detail_json,extracted_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(owner_id,document_id) DO UPDATE SET company_cnpj=excluded.company_cnpj,xml_sha256=excluded.xml_sha256,extractor_version=excluded.extractor_version,issued_on=excluded.issued_on,status=excluded.status,error_code=excluded.error_code,flow=excluded.flow,purpose=excluded.purpose,products_cents=excluded.products_cents,invoice_cents=excluded.invoice_cents,icms_base_cents=excluded.icms_base_cents,icms_cents=excluded.icms_cents,icms_st_cents=excluded.icms_st_cents,fcp_cents=excluded.fcp_cents,fcp_st_cents=excluded.fcp_st_cents,ipi_cents=excluded.ipi_cents,ipi_devol_cents=excluded.ipi_devol_cents,pis_cents=excluded.pis_cents,cofins_cents=excluded.cofins_cents,detail_json=excluded.detail_json,extracted_at=excluded.extracted_at`,
    ).bind(owner, row.id, companyCnpj, row.xmlSha256, TAX_EXTRACTOR_VERSION, row.issuedOn, ...values, at);
  });
  await db().batch(statements);
}

type AggregateRow = TaxFlowTotals & { issuedOn: string; flow: "saida" | "entrada"; purpose: string };

export async function getTaxMonth(owner: string, params: Record<string, string>): Promise<TaxMonthResult> {
  const { companyCnpj, month } = parseTaxMonthQuery(params);
  const { first, last, days } = monthRange(month);
  await extractPending(owner, companyCnpj, first, last);
  const src = sourceArgs(owner, companyCnpj, first, last);
  const valid = `f.owner_id=d.owner_id AND f.document_id=d.id AND f.xml_sha256=d.xml_sha256 AND f.extractor_version=${TAX_EXTRACTOR_VERSION}`;
  const [count, aggregates, issues] = await db().batch([
    db().prepare(`WITH ${SOURCE} SELECT COUNT(*) AS documents, MAX(d.created_at) AS lastImportAt,
        SUM(CASE WHEN f.status='ok' THEN 1 ELSE 0 END) AS extracted, SUM(CASE WHEN f.status='error' THEN 1 ELSE 0 END) AS failed
        FROM src d LEFT JOIN fiscal_tax_documents f ON ${valid}`).bind(...src),
    db().prepare(`WITH ${SOURCE} SELECT f.issued_on AS issuedOn, f.flow, f.purpose, COUNT(*) AS documents,
        SUM(f.products_cents) AS productsCents, SUM(f.invoice_cents) AS invoiceCents, SUM(f.icms_base_cents) AS icmsBaseCents,
        SUM(f.icms_cents) AS icmsCents, SUM(f.icms_st_cents) AS icmsStCents, SUM(f.fcp_cents) AS fcpCents, SUM(f.fcp_st_cents) AS fcpStCents,
        SUM(f.ipi_cents) AS ipiCents, SUM(f.ipi_devol_cents) AS ipiDevolCents, SUM(f.pis_cents) AS pisCents, SUM(f.cofins_cents) AS cofinsCents
        FROM fiscal_tax_documents f JOIN src d ON ${valid}
        WHERE f.owner_id=? AND f.company_cnpj=? AND f.issued_on BETWEEN ? AND ? AND f.status='ok' AND d.company_cnpj=f.company_cnpj
        GROUP BY f.issued_on, f.flow, f.purpose`).bind(...src, owner, companyCnpj, first, last),
    db().prepare(`WITH ${SOURCE} SELECT d.id AS documentId, d.number, d.series, d.issued_on AS issuedOn, d.counterparty_name AS counterpartyName, f.error_code AS errorCode
        FROM fiscal_tax_documents f JOIN src d ON ${valid}
        WHERE f.owner_id=? AND f.company_cnpj=? AND f.issued_on BETWEEN ? AND ? AND f.status='error'
        ORDER BY d.issued_on, d.number LIMIT 50`).bind(...src, owner, companyCnpj, first, last),
  ]);
  const countRow = (count.results[0] ?? {}) as { documents?: number; lastImportAt?: string | null; extracted?: number | null; failed?: number | null };
  const documents = countRow.documents ?? 0, extracted = countRow.extracted ?? 0, failed = countRow.failed ?? 0;
  const byDay = new Map<string, TaxDay>(days.map(date => [date, { date, saida: emptyTotals(), entrada: emptyTotals() }]));
  const fromXml = { saida: emptyTotals(), entrada: emptyTotals() };
  const returns = { saida: 0, entrada: 0 }, adjustments = { saida: 0, entrada: 0 };
  for (const raw of aggregates.results as AggregateRow[]) {
    const day = byDay.get(raw.issuedOn);
    if (!day || (raw.flow !== "saida" && raw.flow !== "entrada")) continue;
    const totals = emptyTotals(); totals.documents = Number(raw.documents);
    for (const key of MONEY_KEYS) totals[key] = Number(raw[key] ?? 0);
    add(day[raw.flow], totals); add(fromXml[raw.flow], totals);
    if (raw.purpose === "4") returns[raw.flow] += totals.documents;
    if (raw.purpose === "2" || raw.purpose === "3") adjustments[raw.flow] += totals.documents;
  }
  const [ruleRows, creditRows] = await db().batch([
    db().prepare("SELECT kind, value, category FROM fiscal_tax_credit_rules WHERE owner_id=? AND company_cnpj=? ORDER BY kind, value").bind(owner, companyCnpj),
    db().prepare(`WITH ${SOURCE} SELECT f.document_id AS documentId, f.purpose, d.direction, d.counterparty_cnpj AS supplierCnpj, d.counterparty_name AS supplierName, f.detail_json AS detailJson
        FROM fiscal_tax_documents f JOIN src d ON ${valid}
        WHERE f.owner_id=? AND f.company_cnpj=? AND f.issued_on BETWEEN ? AND ? AND f.status='ok' AND f.flow='entrada' AND d.company_cnpj=f.company_cnpj
        ORDER BY f.issued_on, f.document_id`).bind(...src, owner, companyCnpj, first, last),
  ]);
  const rules = ruleRows.results as CreditRule[];
  const creditDocuments: CreditDocument[] = (creditRows.results as Array<{ documentId: string; purpose: string; direction: string; supplierCnpj: string; supplierName: string; detailJson: string }>).map(row => {
    const detail = JSON.parse(row.detailJson) as { items?: TaxItem[] };
    // payable = the company is the recipient, so the counterparty issued it; receivable + entrada = the company issued its own entry.
    return { documentId: row.documentId, purpose: row.purpose, issuedByCompany: row.direction !== "payable", supplierCnpj: row.supplierCnpj, supplierName: row.supplierName, items: detail.items ?? [] };
  });
  const inputCredit = { ...estimateInputCredit(creditDocuments, rules), rules };
  return {
    inputCredit,
    companyCnpj, month, generatedAt: new Date().toISOString(), lastImportAt: countRow.lastImportAt ?? null,
    coverage: { documents, extracted, failed, pending: Math.max(0, documents - extracted - failed), returns, adjustments },
    fromXml,
    estimate: {
      icmsBalanceCents: fromXml.saida.icmsCents - fromXml.entrada.icmsCents,
      ipiBalanceCents: fromXml.saida.ipiCents - fromXml.entrada.ipiCents,
      pisBalanceCents: fromXml.saida.pisCents - inputCredit.pisCents,
      cofinsBalanceCents: fromXml.saida.cofinsCents - inputCredit.cofinsCents,
    },
    days: [...byDay.values()],
    issues: issues.results as TaxDocumentIssue[],
  };
}

export async function setCreditRule(owner: string, input: Record<string, unknown>): Promise<{ rules: CreditRule[] }> {
  if (input.action !== "set_credit_rule") throw new CatalogError("Operação fiscal não reconhecida.");
  const companyCnpj = companyCnpjOf(input.companyCnpj);
  const kind = input.kind as CreditRuleKind;
  if (!CREDIT_RULE_KINDS.includes(kind)) throw new CatalogError("Escolha regra por fornecedor, CFOP ou NCM.");
  const value = typeof input.value === "string" ? normalizeRuleValue(kind, input.value) : null;
  if (!value) throw new CatalogError(kind === "supplier" ? "Informe o CNPJ do fornecedor." : kind === "cfop" ? "Informe um CFOP de 4 dígitos." : "Informe o NCM ou o início dele (2 a 8 dígitos).");
  const category = input.category;
  if (category !== null && !CREDIT_CATEGORIES.includes(category as CreditCategory)) throw new CatalogError("Categoria inválida.");
  const company = await db().prepare("SELECT id FROM fiscal_companies WHERE owner_id=? AND cnpj=?").bind(owner, companyCnpj).first<{ id: string }>();
  if (!company) throw new CatalogError("Empresa não encontrada.", 404);
  const at = new Date().toISOString();
  const statement = category === null
    ? db().prepare("DELETE FROM fiscal_tax_credit_rules WHERE owner_id=? AND company_cnpj=? AND kind=? AND value=?").bind(owner, companyCnpj, kind, value)
    : db().prepare("INSERT INTO fiscal_tax_credit_rules (owner_id,company_cnpj,kind,value,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(owner_id,company_cnpj,kind,value) DO UPDATE SET category=excluded.category, updated_at=excluded.updated_at").bind(owner, companyCnpj, kind, value, category, at, at);
  const [, rows] = await db().batch([statement, db().prepare("SELECT kind, value, category FROM fiscal_tax_credit_rules WHERE owner_id=? AND company_cnpj=? ORDER BY kind, value").bind(owner, companyCnpj)]);
  return { rules: rows.results as CreditRule[] };
}
