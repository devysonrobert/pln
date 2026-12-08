import {
  PORTFOLIO_LIMITS, emptyPortfolioMeasures,
  type PortfolioEncoding, type PortfolioIssue, type PortfolioMeasures, type PortfolioParsedCsv,
  type PortfolioParsedFile, type PortfolioRow, type PortfolioSourceRecord,
} from "./portfolio-types";

const REQUIRED = ["CODIGO_EMPRESA", "PEDIDO", "ENTREGA", "GRUPO_ECONOMICO", "ART", "ARTIGO", "GRUPO", "COR", "NOME_COR", "COLECAO", "VENDIDO", "FATURADO", "SALDO", "UNITARIO", "VALOR_FATURADO", "VALOR_SALDO"];
const encoder = new TextEncoder();
const monetaryLimit = BigInt(Number.MAX_SAFE_INTEGER);

export function normalizePortfolioText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9@#]+/g, " ").trim().replace(/\s+/g, " ");
}
export function normalizePortfolioHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase().replace(/[\s-]+/g, "_");
}

/** Dates stay together; other words narrow results across any source fields. */
export function portfolioSearchTerms(value: string): string[] {
  const query = value.trim().slice(0, 300);
  const parts = query.match(/\d{4}-\d{1,2}(?:-\d{1,2})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|[^\s]+/g) || [];
  return [...new Set(parts.flatMap(part => {
    const normalized = normalizePortfolioText(part);
    if (/^\d{4}-\d|^\d{1,2}\/\d/.test(part)) return normalized ? [normalized] : [];
    return normalized.split(" ").filter(Boolean);
  }))].slice(0, 12);
}

function fail(row: number, message: string): never { throw new Error(`Linha ${row}: ${message}`); }
function safeSum(a: number, b: number): number {
  const value = a + b;
  if (!Number.isSafeInteger(value)) throw new Error("A soma dos valores excede o limite de precisão permitido.");
  return value;
}

/** Decimal strings are parsed without binary floating-point rounding. ERP exports use decimal comma. */
export function parsePortfolioNumber(value: string, decimals: 0 | 2, row = 0, field = "valor"): number {
  let text = value.trim().replace(/\u00a0/g, "").replace(/^R\$\s*/i, "");
  if (!text) fail(row, `${field} está vazio.`);
  if (/\s/.test(text)) fail(row, `${field} contém um número inválido.`);
  if (text.includes(",")) {
    if (!/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(text)) fail(row, `${field} contém um número inválido.`);
    text = text.replace(/\./g, "").replace(",", ".");
  } else {
    if (/^[+-]?\d+(?:\.\d{3})+$/.test(text)) fail(row, `${field} usa um separador ambíguo. Informe 1000 ou 1.000,00 para mil.`);
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) fail(row, `${field} contém um número inválido.`);
  }
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) fail(row, `${field} contém um número inválido.`);
  const fraction = match[3] || "";
  if (fraction.slice(decimals).replace(/0/g, "")) fail(row, `${field} deve ser ${decimals === 0 ? "uma quantidade inteira" : "um valor com até duas casas decimais"}.`);
  const minor = BigInt(match[2]) * (decimals === 2 ? 100n : 1n) + BigInt(fraction.slice(0, decimals).padEnd(decimals, "0") || "0");
  const signed = match[1] === "-" ? -minor : minor;
  if (signed < 0n || signed > monetaryLimit) fail(row, `${field} deve ser um número positivo ou zero, dentro do limite permitido.`);
  return Number(signed);
}

export function parsePortfolioDate(value: string, row = 0, field = "ENTREGA", required = true): string {
  const text = value.trim();
  if (!text && !required) return "";
  let year: number, month: number, day: number;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (br) { day = Number(br[1]); month = Number(br[2]); year = Number(br[3]); }
  else if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
  else fail(row, `${field} deve conter uma data válida (dd/mm/aaaa).`);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) fail(row, `${field} contém uma data inválida.`);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function sourceRecord(input: unknown): PortfolioSourceRecord {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Uma linha do CSV é inválida.");
  const source = input as Record<string, unknown>;
  if (!Number.isSafeInteger(source.sourceRow) || Number(source.sourceRow) < 2 || Number(source.sourceRow) > 10_000_000) throw new Error("Número da linha de origem inválido.");
  const row = Number(source.sourceRow);
  if (!source.values || typeof source.values !== "object" || Array.isArray(source.values)) fail(row, "os campos de origem são inválidos.");
  const entries = Object.entries(source.values as Record<string, unknown>);
  if (entries.length > PORTFOLIO_LIMITS.columns) fail(row, "há mais colunas que o permitido.");
  const values: Record<string, string> = Object.create(null);
  for (const [key, value] of entries) {
    if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(key)) fail(row, "um cabeçalho não foi reconhecido.");
    if (typeof value !== "string" || value.length > PORTFOLIO_LIMITS.cellLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) fail(row, `o campo ${key} é inválido ou muito longo.`);
    values[key] = value.trim();
  }
  for (const field of REQUIRED) if (!(field in values)) fail(row, `a coluna ${field} não está presente.`);
  return { sourceRow: row, values };
}

export function validatePortfolioSourceRecord(input: unknown): PortfolioRow {
  const source = sourceRecord(input), raw = source.values, row = source.sourceRow;
  const text = (key: string, max = 500, required = false) => {
    const value = raw[key] || "";
    if (required && !value) fail(row, `${key} está vazio.`);
    if (value.length > max) fail(row, `${key} excede ${max} caracteres.`);
    return value;
  };
  const quantity = (field: string, optional = false) => parsePortfolioNumber(optional && !raw[field] ? "0" : raw[field] || "", 0, row, field);
  const money = (field: string) => parsePortfolioNumber(raw[field] || "", 2, row, field);
  const deliveryDate = parsePortfolioDate(text("ENTREGA"), row);
  const emissionDate = parsePortfolioDate(text("EMISSAO"), row, "EMISSAO", false);
  const soldQuantity = quantity("VENDIDO"), invoicedQuantity = quantity("FATURADO"), balanceQuantity = quantity("SALDO");
  const canceledQuantity = quantity("CANC", true), reservedQuantity = quantity("RESERVADO", true);
  const unitPriceCents = money("UNITARIO"), invoicedValueCents = money("VALOR_FATURADO"), balanceValueCents = money("VALOR_SALDO");
  const sold = BigInt(soldQuantity) * BigInt(unitPriceCents), canceled = BigInt(canceledQuantity) * BigInt(unitPriceCents);
  if (sold > monetaryLimit || canceled > monetaryLimit) fail(row, "o valor calculado excede o limite de precisão permitido.");
  const soldValueCents = raw.VALOR_VENDIDO ? money("VALOR_VENDIDO") : Number(sold);
  const collection = text("COLECAO", 300, true);
  const reference = text("GRUPO", 80, true).toUpperCase();
  const colorCode = text("COR", 80, true);
  const articleCode = text("ART", 80, true);
  const economicRaw = text("GRUPO_ECONOMICO", 300);
  const economicGroup = /[\p{L}\p{N}]/u.test(economicRaw) ? economicRaw : "Grupo não informado";
  const values: PortfolioRow = {
    sourceRow: row, companyCode: text("CODIGO_EMPRESA", 80, true), companyName: text("NOME_EMPRESA", 300),
    orderCode: text("PEDIDO", 100, true), customerOrder: text("PEDIDO_CLIENTE", 500),
    economicGroup, clientName: text("NOME_CLIENTE", 300),
    clientDocument: text("CNPJ", 100), tradeName: text("FANTASIA", 300) || text("NOMEFANTASIA", 300) || text("NOME_FANTASIA", 300),
    articleCode, article: text("ARTIGO", 300) || articleCode, reference,
    productCode: text("PRODUTO", 200), colorCode, color: text("NOME_COR", 200) || colorCode, size: text("TAM", 80),
    collectionCode: text("COL", 80), collection, isSaldos: normalizePortfolioText(collection) === "saldos",
    emissionDate, deliveryDate, deliveryYear: Number(deliveryDate.slice(0, 4)), deliveryMonth: Number(deliveryDate.slice(5, 7)),
    lineCode: text("LIN", 80), line: text("LINHA", 200), representativeCode: text("REP", 80),
    representative: text("NOME_REPRESENTANTE", 300) || text("NOME_REPRESENANTE", 300), state: text("UF", 80),
    region: text("NOME_REGIAO", 200), depot: text("DEP", 80), status: text("SITUACAO", 200), type: text("TIPO", 200),
    name: text("NOME_GRUPO", 500), description: text("NARRATIVA", 2000),
    soldQuantity, invoicedQuantity, balanceQuantity, canceledQuantity, reservedQuantity,
    unitPriceCents, soldValueCents, invoicedValueCents, balanceValueCents, canceledValueCents: Number(canceled),
    searchText: normalizePortfolioText([...Object.values(raw), deliveryDate, emissionDate, reference, economicGroup].join(" ")),
    raw,
  };
  return values;
}

/** Warnings preserve source figures, so unexplained ERP adjustments never get rewritten. */
export function portfolioRowIssues(row: PortfolioRow): PortfolioIssue[] {
  const issues: PortfolioIssue[] = [];
  const add = (message: string) => issues.push({ row: row.sourceRow, severity: "warning", message });
  if (row.soldQuantity !== row.invoicedQuantity + row.balanceQuantity + row.canceledQuantity) add("VENDIDO difere de FATURADO + SALDO + CANC. Os valores de origem serão preservados.");
  if (BigInt(row.balanceValueCents) !== BigInt(row.balanceQuantity) * BigInt(row.unitPriceCents)) add("VALOR_SALDO difere de SALDO × UNITARIO. O valor de origem será preservado.");
  if (BigInt(row.invoicedValueCents) !== BigInt(row.invoicedQuantity) * BigInt(row.unitPriceCents)) add("VALOR_FATURADO difere de FATURADO × UNITARIO. O valor de origem será preservado.");
  if (!row.color.trim() || !/[\p{L}\p{N}]/u.test(row.color)) add(`Descrição da cor ${row.colorCode} precisa de revisão; o código será preservado.`);
  return issues;
}

function delimiterOf(text: string): string {
  const counts = new Map([[";", 0], [",", 0], ["\t", 0]]);
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (ch === '"') { if (quoted && text[index + 1] === '"') index++; else quoted = !quoted; }
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

/** Single-pass RFC-style reader, including quoted delimiters/newlines and escaped quotes. */
function* csvRecords(text: string, delimiter: string): Generator<{ cells: string[]; line: number }> {
  let cells: string[] = [], cell = "", quoted = false, afterQuote = false, line = 1, startLine = 1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') { if (text[index + 1] === '"') { cell += '"'; index++; } else { quoted = false; afterQuote = true; } }
      else if (char === "\n" || char === "\r") { if (char === "\r" && text[index + 1] === "\n") index++; cell += "\n"; line++; }
      else cell += char;
    } else if (char === delimiter) { cells.push(cell); cell = ""; afterQuote = false; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      cells.push(cell);
      if (cells.some(value => value.trim())) yield { cells, line: startLine };
      line++; startLine = line; cells = []; cell = ""; afterQuote = false;
    } else if (char === '"' && !afterQuote && !cell.trim()) { quoted = true; cell = ""; }
    else if (afterQuote) { if (char !== " " && char !== "\t") fail(startLine, "há caracteres após o fechamento de aspas. Revise o CSV."); }
    else { if (char === '"') fail(startLine, "há aspas em um campo sem delimitação. Revise o CSV."); cell += char; }
    if (cell.length > PORTFOLIO_LIMITS.cellLength) fail(startLine, "um campo excede o tamanho permitido.");
    if (cells.length > PORTFOLIO_LIMITS.columns) fail(startLine, "o arquivo excede o limite de colunas.");
  }
  if (quoted) fail(startLine, "há aspas sem fechamento. Revise o CSV.");
  if (cell || cells.length) { cells.push(cell); if (cells.some(value => value.trim())) yield { cells, line: startLine }; }
}

function addMeasures(totals: PortfolioMeasures, row: PortfolioRow) {
  for (const field of ["soldQuantity", "invoicedQuantity", "balanceQuantity", "canceledQuantity", "reservedQuantity", "soldValueCents", "invoicedValueCents", "balanceValueCents", "canceledValueCents"] as const) totals[field] = safeSum(totals[field], row[field]);
  totals.rowCount++;
}

export function parsePortfolioCsv(text: string): PortfolioParsedCsv {
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = delimiterOf(clean);
  const iterator = csvRecords(clean, delimiter);
  const first = iterator.next();
  if (first.done) throw new Error("O CSV está vazio.");
  const headers = first.value.cells.map(normalizePortfolioHeader);
  if (new Set(headers).size !== headers.length) throw new Error("O CSV contém cabeçalhos repetidos. Revise o arquivo.");
  if (headers.length > PORTFOLIO_LIMITS.columns) throw new Error("O CSV excede o limite de colunas.");
  const missing = REQUIRED.filter(field => !headers.includes(field));
  if (missing.length) throw new Error(`Faltam colunas obrigatórias: ${missing.join(", ")}. Use o relatório completo de vendidos, faturados e saldos.`);
  if (headers.some(header => !/^[A-Z][A-Z0-9_]{0,79}$/.test(header))) throw new Error("O CSV contém um cabeçalho vazio ou inválido.");
  const result: PortfolioParsedCsv = { headers, records: [], preview: [], totalRows: 0, totals: emptyPortfolioMeasures(), scopes: { regular: emptyPortfolioMeasures(), saldos: emptyPortfolioMeasures() }, years: [], issues: [], errorCount: 0, warningCount: 0, duplicateRowCount: 0, delimiter };
  const years = new Set<number>();
  const orderSets = { all: new Set<string>(), regular: new Set<string>(), saldos: new Set<string>() };
  const refSets = { all: new Set<string>(), regular: new Set<string>(), saldos: new Set<string>() };
  // Identical ERP lines are kept (the source is authoritative), but each repeat is surfaced for reconciliation.
  const firstLineByContent = new Map<string, number>();
  for (const record of iterator) {
    result.totalRows++;
    if (result.totalRows > PORTFOLIO_LIMITS.rows) throw new Error(`O CSV aceita até ${PORTFOLIO_LIMITS.rows.toLocaleString("pt-BR")} linhas. Nenhuma linha foi importada.`);
    try {
      if (record.cells.length !== headers.length) fail(record.line, `foram encontradas ${record.cells.length} colunas; o cabeçalho possui ${headers.length}.`);
      const source: PortfolioSourceRecord = { sourceRow: record.line, values: Object.fromEntries(headers.map((header, i) => [header, record.cells[i].trim()])) };
      const row = validatePortfolioSourceRecord(source);
      result.records.push(source);
      if (result.preview.length < 8) result.preview.push(row);
      const scope = row.isSaldos ? "saldos" : "regular";
      addMeasures(result.totals, row); addMeasures(result.scopes[scope], row);
      const orderKey = JSON.stringify([row.companyCode, row.orderCode]);
      orderSets.all.add(orderKey); orderSets[scope].add(orderKey);
      refSets.all.add(row.reference); refSets[scope].add(row.reference);
      years.add(row.deliveryYear);
      for (const issue of portfolioRowIssues(row)) { result.warningCount++; if (result.issues.length < PORTFOLIO_LIMITS.issues) result.issues.push(issue); }
      const contentKey = JSON.stringify(headers.map(header => source.values[header]));
      const firstLine = firstLineByContent.get(contentKey);
      if (firstLine === undefined) firstLineByContent.set(contentKey, record.line);
      else {
        result.duplicateRowCount++; result.warningCount++;
        if (result.issues.length < PORTFOLIO_LIMITS.issues) result.issues.push({ row: record.line, severity: "warning", message: `Linha idêntica à linha ${firstLine.toLocaleString("pt-BR")}, em todas as colunas. Ela foi mantida e entra nos totais, como no ERP. Confira no Systêxtil se é uma duplicidade.` });
      }
    } catch (error) {
      result.errorCount++;
      if (result.issues.length < PORTFOLIO_LIMITS.issues) result.issues.push({ row: record.line, severity: "error", message: error instanceof Error ? error.message : "Linha inválida." });
    }
  }
  if (!result.totalRows) throw new Error("O CSV contém apenas o cabeçalho; não há linhas para importar.");
  result.totals.orderCount = orderSets.all.size; result.totals.referenceCount = refSets.all.size;
  for (const scope of ["regular", "saldos"] as const) { result.scopes[scope].orderCount = orderSets[scope].size; result.scopes[scope].referenceCount = refSets[scope].size; }
  result.years = [...years].sort((a, b) => a - b);
  return result;
}

export async function readPortfolioFile(file: File): Promise<PortfolioParsedFile> {
  if (!/\.csv$/i.test(file.name)) throw new Error("Selecione o relatório no formato CSV.");
  if (!file.size || file.size > PORTFOLIO_LIMITS.fileBytes) throw new Error("Selecione um CSV de até 50 MB.");
  const bytes = await file.arrayBuffer();
  let encoding: PortfolioEncoding = "UTF-8", text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { encoding = "Windows-1252"; text = new TextDecoder("windows-1252").decode(bytes); }
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  // Give the browser a paint opportunity before validating a large ERP export.
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  const parsed = parsePortfolioCsv(text);
  return { ...parsed, fileName: file.name, fileHash: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join(""), encoding, fileSize: file.size };
}

export function createPortfolioChunks(records: PortfolioSourceRecord[]): PortfolioSourceRecord[][] {
  const chunks: PortfolioSourceRecord[][] = [];
  let chunk: PortfolioSourceRecord[] = [], bytes = 16;
  for (const record of records) {
    const size = encoder.encode(JSON.stringify(record)).byteLength + 1;
    if (size + 16 > PORTFOLIO_LIMITS.chunkBytes) throw new Error(`A linha ${record.sourceRow} é muito grande para envio.`);
    if (chunk.length && (chunk.length >= PORTFOLIO_LIMITS.chunkRows || bytes + size > PORTFOLIO_LIMITS.chunkBytes)) { chunks.push(chunk); chunk = []; bytes = 16; }
    chunk.push(record); bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  if (chunks.length > PORTFOLIO_LIMITS.chunks) throw new Error("O arquivo exige mais partes do que o permitido.");
  return chunks;
}
