import {
  RECEIVABLES_LIMITS, RECEIVABLES_TITLE_FIELDS,
  type ReceivableTitle, type ReceivablesEncoding, type ReceivablesImportKind,
  type ReceivablesIssue, type ReceivablesParsedFile, type ReceivablesSelectionEntry,
  type ReceivablesSourceRecord,
} from "./receivables-types";

const BASE_REQUIRED = ["CODIGO_EMPRESA", "NOME_FANTASIA", "NOME_CLIENTE", "NOTAFISCAL", "DUPLICATA", "TIPOTITULO", "DATAVENCTO", "VALORDUPLICATA", "SALDODUPLICATA"];
const SELECTION_REQUIRED = ["NOME_FANTASIA", "NOTAFISCAL"];
const monetaryLimit = BigInt(Number.MAX_SAFE_INTEGER);
const encoder = new TextEncoder();
const invalidGroup = /^(?:[.\-–—\s]*|0+|n[aã]o\s+informado|sem\s+grupo)$/i;

export function normalizeReceivableText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9@#]+/g, " ").trim().replace(/\s+/g, " ");
}

export function normalizeReceivableHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase().replace(/[\s-]+/g, "_");
}

/** Only a purely numeric invoice is canonicalized. Original display values remain intact. */
export function normalizeReceivableInvoice(value: string): string {
  const text = value.trim().toUpperCase();
  const numeric = /^(\d+)(?:[.,]0+)?$/.exec(text);
  return numeric ? BigInt(numeric[1]).toString() : text;
}

function fail(row: number, message: string): never { throw new Error(`Linha ${row}: ${message}`); }
function safeSum(a: number, b: number): number {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new Error("A soma dos valores excede o limite de precisão. Divida a posição antes de importar.");
  return result;
}

/** Parses decimal strings directly into cents, without binary-floating-point rounding. */
export function parseReceivableMoney(value: string, row = 0, field = "valor"): number {
  let text = value.trim().replace(/\u00a0/g, "").replace(/^R\$\s*/i, "");
  if (!text) fail(row, `${field} está vazio.`);
  if (/\s/.test(text)) fail(row, `${field} contém um número inválido.`);
  if (text.includes(",")) {
    if (!/^[+\-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(text)) fail(row, `${field} contém um número inválido.`);
    text = text.replace(/\./g, "").replace(",", ".");
  } else {
    if (/^[+\-]?\d+(?:\.\d{3})+$/.test(text)) fail(row, `${field} usa um separador ambíguo. Informe 1000 ou 1.000,00 para mil.`);
    if (!/^[+\-]?\d+(?:\.\d+)?$/.test(text)) fail(row, `${field} contém um número inválido.`);
  }
  const parts = /^([+\-]?)(\d+)(?:\.(\d+))?$/.exec(text)!;
  const decimals = parts[3] || "";
  if (decimals.slice(2).replace(/0/g, "")) fail(row, `${field} deve ter no máximo duas casas decimais.`);
  const unsigned = BigInt(parts[2]) * 100n + BigInt(decimals.slice(0, 2).padEnd(2, "0") || "0");
  const cents = parts[1] === "-" ? -unsigned : unsigned;
  if (cents < 0n) fail(row, `${field} contém um valor negativo. Créditos devem ser separados dos recebíveis antes da importação.`);
  if (cents > monetaryLimit) fail(row, `${field} excede o limite de precisão permitido.`);
  return Number(cents);
}

export function parseReceivableDate(value: string, row = 0, field = "vencimento", required = true): string {
  const text = value.trim();
  if (!text && !required) return "";
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!br && !iso) fail(row, `${field} deve conter uma data válida (dd/mm/aaaa).`);
  const year = Number(br ? br[3] : iso![1]), month = Number(br ? br[2] : iso![2]), day = Number(br ? br[1] : iso![3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) fail(row, `${field} contém uma data inválida.`);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function checkedRecord(input: unknown, required: string[]): ReceivablesSourceRecord {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("A linha de origem é inválida.");
  const source = input as Record<string, unknown>;
  if (!Number.isSafeInteger(source.sourceRow) || Number(source.sourceRow) < 2 || Number(source.sourceRow) > 10_000_000) throw new Error("O número da linha de origem é inválido.");
  const row = Number(source.sourceRow);
  if (!source.values || typeof source.values !== "object" || Array.isArray(source.values)) fail(row, "os campos de origem são inválidos.");
  const entries = Object.entries(source.values as Record<string, unknown>);
  if (entries.length > RECEIVABLES_LIMITS.columns) fail(row, "há mais colunas que o permitido.");
  const values: Record<string, string> = Object.create(null);
  for (const [key, value] of entries) {
    if (!/^[A-Z][A-Z0-9_]{0,79}$/.test(key)) fail(row, "um cabeçalho não foi reconhecido.");
    if (typeof value !== "string" || value.length > RECEIVABLES_LIMITS.cellLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) fail(row, `o campo ${key} é inválido ou muito longo.`);
    values[key] = value.trim();
  }
  for (const field of required) if (!(field in values)) fail(row, `a coluna ${field} não está presente.`);
  return { sourceRow: row, values };
}

export function validateReceivableSourceRecord(input: unknown): ReceivableTitle {
  const { sourceRow: row, values: raw } = checkedRecord(input, BASE_REQUIRED);
  const text = (key: string, maximum = 300, required = false) => {
    const value = raw[key] || "";
    if (required && !value) fail(row, `${key} está vazio.`);
    if (value.length > maximum) fail(row, `${key} excede ${maximum} caracteres.`);
    return value;
  };
  const companyCode = normalizeReceivableInvoice(text("CODIGO_EMPRESA", 80, true));
  const companyAlias = text("NOME_FANTASIA", 300, true), companyAliasKey = normalizeReceivableText(companyAlias);
  if (!companyAliasKey) fail(row, "NOME_FANTASIA deve identificar a empresa emissora.");
  const note = text("NOTAFISCAL", 100, true), noteKey = normalizeReceivableInvoice(note);
  const duplicata = text("DUPLICATA", 120, true), duplicataKey = duplicata.toUpperCase();
  const titleType = text("TIPOTITULO", 200, true);
  const code = /^(\d+)\s*(?:[-–]|$)/.exec(titleType);
  const titleTypeKey = code ? BigInt(code[1]).toString() : normalizeReceivableText(titleType);
  if (!titleTypeKey) fail(row, "TIPOTITULO deve identificar o tipo de título.");
  const clientName = text("NOME_CLIENTE", 300, true), clientDocument = text("CNPJ_CPF", 100);
  const economicGroupCode = text("GRU_ECO", 80);
  const groupName = text("GRU_ECONOMICO", 300);
  const groupIsClient = invalidGroup.test(groupName);
  const economicGroup = groupIsClient ? clientName : groupName;
  const documentDigits = clientDocument.replace(/\D/g, "");
  const clientDocumentKey = /^0+$/.test(documentDigits) ? "" : documentDigits;
  const economicGroupKey = groupIsClient
    ? `client:${clientDocumentKey || normalizeReceivableText(clientName)}`
    : `group:${!invalidGroup.test(economicGroupCode) ? normalizeReceivableInvoice(economicGroupCode) : normalizeReceivableText(groupName)}`;
  const dueOn = parseReceivableDate(text("DATAVENCTO", 30, true), row, "DATAVENCTO");
  let extendedDueOn = "";
  try { extendedDueOn = parseReceivableDate(text("DATAPRORROGACAO", 30), row, "DATAPRORROGACAO", false); }
  catch { /* The original valid due date remains authoritative when extension is invalid. Review warns. */ }
  const issuedOn = parseReceivableDate(text("DATAEMISSAO", 30), row, "DATAEMISSAO", false);
  const originalCents = parseReceivableMoney(text("VALORDUPLICATA", 100, true), row, "VALORDUPLICATA");
  const balanceCents = parseReceivableMoney(text("SALDODUPLICATA", 100, true), row, "SALDODUPLICATA");
  const cancellationCode = text("CODCANCELAMENTO", 80);
  const canceled = cancellationCode !== "" && !/^0+(?:[.,]0+)?$/.test(cancellationCode) && !/^[.\-]+$/.test(cancellationCode);
  return {
    sourceRow: row, titleKey: JSON.stringify([companyCode, duplicataKey, titleTypeKey]),
    companyCode, companyName: text("NOME_EMPRESA", 300), companyAlias, companyAliasKey,
    note, noteKey, duplicata, duplicataKey, titleType, titleTypeKey,
    clientDocument, clientName, economicGroupCode, economicGroup, economicGroupKey, groupIsClient,
    representative: text("REPRESENTANTE", 300), order: text("PEDIDOVENDA", 100), customerOrder: text("PEDIDOCLIENTE", 300),
    carrier: text("PORTADOR", 300), position: text("POSICAO", 300), issuedOn, dueOn, extendedDueOn,
    effectiveDueOn: extendedDueOn || dueOn, originalCents, balanceCents, cancellationCode,
    cancellationReason: text("DESCCODCANCELAMENTO", 500), canceled,
    searchText: normalizeReceivableText([...Object.values(raw), dueOn, extendedDueOn, economicGroup, clientDocumentKey].join(" ")),
  };
}

export function validateReceivablesSelectionRecord(input: unknown): ReceivablesSelectionEntry {
  const { sourceRow, values } = checkedRecord(input, SELECTION_REQUIRED);
  const companyAlias = values.NOME_FANTASIA || "", note = values.NOTAFISCAL || "", duplicata = values.DUPLICATA || "";
  if (!normalizeReceivableText(companyAlias) || companyAlias.length > 300) fail(sourceRow, "informe NOME_FANTASIA da empresa emissora.");
  if (!note || note.length > 100) fail(sourceRow, "informe NOTAFISCAL.");
  if (duplicata.length > 120) fail(sourceRow, "DUPLICATA excede 120 caracteres.");
  return { sourceRow, companyAlias, companyAliasKey: normalizeReceivableText(companyAlias), note,
    noteKey: normalizeReceivableInvoice(note), duplicata, duplicataKey: duplicata.toUpperCase(), action: "include" };
}

function delimiterOf(text: string): string {
  const counts = new Map([[";", 0], [",", 0], ["\t", 0]]);
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') { if (quoted && text[index + 1] === '"') index++; else quoted = !quoted; }
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

export interface ReceivablesCellRow { cells: string[]; line: number }

/** Single pass; quoted delimiters/newlines and escaped quotes retain their exact contents. */
export function* receivablesCsvRecords(text: string, delimiter = delimiterOf(text)): Generator<ReceivablesCellRow> {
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
      cells.push(cell); yield { cells, line: startLine };
      line++; startLine = line; cells = []; cell = ""; afterQuote = false;
    } else if (char === '"' && !afterQuote && !cell.trim()) { quoted = true; cell = ""; }
    else if (afterQuote) { if (char !== " " && char !== "\t") fail(startLine, "há caracteres após o fechamento de aspas. Revise o CSV."); }
    else { if (char === '"') fail(startLine, "há aspas em um campo sem delimitação. Revise o CSV."); cell += char; }
    if (cell.length > RECEIVABLES_LIMITS.cellLength) fail(startLine, "um campo excede o tamanho permitido.");
    if (cells.length > RECEIVABLES_LIMITS.columns) fail(startLine, "o arquivo excede o limite de colunas.");
  }
  if (quoted) fail(startLine, "há aspas sem fechamento. Revise o CSV.");
  if (cell || cells.length) { cells.push(cell); yield { cells, line: startLine }; }
}

function footerOf(values: Record<string, string>): boolean {
  if (values.NOTAFISCAL || values.DUPLICATA || values.NOME_FANTASIA || values.NOME_CLIENTE) return false;
  const nonempty = Object.entries(values).filter(([, value]) => value.trim());
  return nonempty.length > 0 && nonempty.every(([key, value]) =>
    /^(?:TOTAL\s*:?)$/i.test(value.trim()) || ((key === "VALORDUPLICATA" || key === "SALDODUPLICATA") && /^(?:R\$\s*)?[\d.,]+$/.test(value.trim())));
}

export function parseReceivablesRows(rows: Iterable<ReceivablesCellRow>, kind: ReceivablesImportKind, encoding: ReceivablesEncoding = "UTF-8"): ReceivablesParsedFile {
  const iterator = rows[Symbol.iterator]();
  let first = iterator.next();
  while (!first.done && !first.value.cells.some(value => value.trim())) first = iterator.next();
  if (first.done) throw new Error("O arquivo está vazio.");
  const headers = first.value.cells.map(normalizeReceivableHeader);
  if (headers.length > RECEIVABLES_LIMITS.columns) throw new Error("O arquivo excede o limite de colunas.");
  if (new Set(headers).size !== headers.length) throw new Error("O arquivo contém cabeçalhos repetidos. Revise a planilha.");
  if (headers.some(header => !/^[A-Z][A-Z0-9_]{0,79}$/.test(header))) throw new Error("Há um cabeçalho vazio ou inválido na planilha.");
  const missing = (kind === "base" ? BASE_REQUIRED : SELECTION_REQUIRED).filter(key => !headers.includes(key));
  if (missing.length) throw new Error(`Faltam colunas obrigatórias: ${missing.join(", ")}. ${kind === "base" ? "Use o relatório de contas a receber do ERP." : "Use o modelo com NOME_FANTASIA e NOTAFISCAL."}`);
  const result: ReceivablesParsedFile = { kind, headers, records: [], totalRows: 0, encoding, issues: [], errorCount: 0, warningCount: 0,
    skippedRows: 0, originalCents: 0, balanceCents: 0, uniqueNotes: 0, duplicateRows: 0, preview: [], typeTotals: [] };
  const notes = new Set<string>(), titles = new Map<string, number>(), selections = new Set<string>();
  const types = new Map<string, { titleType: string; count: number; balanceCents: number }>();
  const selectionCompanies = new Map<string, { inputAlias: string; aliasKey: string; rowCount: number }>();
  let footerOriginal: number | null = null;
  const issue = (value: ReceivablesIssue) => {
    if (value.severity === "error") result.errorCount++; else result.warningCount++;
    if (result.issues.length < RECEIVABLES_LIMITS.issues) result.issues.push(value);
  };
  for (let step = iterator.next(); !step.done; step = iterator.next()) {
    const record = step.value;
    if (!record.cells.some(value => value.trim())) { result.skippedRows++; continue; }
    const values = Object.fromEntries(headers.map((header, i) => [header, (record.cells[i] || "").trim()]));
    if (kind === "base" && footerOf(values)) {
      result.skippedRows++;
      if (values.VALORDUPLICATA) { try { footerOriginal = parseReceivableMoney(values.VALORDUPLICATA, record.line); } catch { /* Footer never becomes a title. */ } }
      continue;
    }
    if (result.totalRows >= RECEIVABLES_LIMITS.rows) throw new Error(`O arquivo aceita até ${RECEIVABLES_LIMITS.rows.toLocaleString("pt-BR")} linhas de dados. Nenhuma linha foi importada.`);
    result.totalRows++;
    try {
      if (record.cells.length !== headers.length) fail(record.line, `foram encontradas ${record.cells.length} colunas; o cabeçalho possui ${headers.length}.`);
      const source: ReceivablesSourceRecord = { sourceRow: record.line, values };
      if (kind === "base") {
        const title = validateReceivableSourceRecord(source);
        const prior = titles.get(title.titleKey);
        if (prior !== undefined) { result.duplicateRows++; fail(record.line, `a duplicata ${title.duplicata} da empresa ${title.companyAlias} e tipo ${title.titleType} já aparece na linha ${prior}. Revise a duplicidade antes de importar.`); }
        titles.set(title.titleKey, title.sourceRow);
        notes.add(JSON.stringify([title.companyCode, title.noteKey]));
        result.originalCents = safeSum(result.originalCents, title.originalCents);
        result.balanceCents = safeSum(result.balanceCents, title.canceled ? 0 : title.balanceCents);
        const type = types.get(title.titleTypeKey) || { titleType: title.titleType, count: 0, balanceCents: 0 };
        type.count++; type.balanceCents = safeSum(type.balanceCents, title.canceled ? 0 : title.balanceCents); types.set(title.titleTypeKey, type);
        if (title.canceled && title.balanceCents > 0) issue({ row: record.line, severity: "warning", message: "Título cancelado com saldo informado. O registro será preservado, mas o saldo ficará fora da previsão de recebimentos." });
        if (values.DATAPRORROGACAO && !title.extendedDueOn) issue({ row: record.line, severity: "warning", message: "DATAPRORROGACAO não contém uma data válida; será usado o vencimento original." });
        if (title.balanceCents > title.originalCents) issue({ row: record.line, severity: "warning", message: "O saldo é maior que o valor original. Os valores do ERP serão preservados para conferência." });
        if (title.groupIsClient && (!title.clientDocument.replace(/\D/g, "") || /^0+$/.test(title.clientDocument.replace(/\D/g, "")))) issue({ row: record.line, severity: "warning", message: "Cliente sem grupo econômico e sem CNPJ/CPF. A razão social será usada também para identificar este cliente." });
        if (result.preview.length < 8) result.preview.push(title);
      } else {
        const entry = validateReceivablesSelectionRecord(source);
        const company = selectionCompanies.get(entry.companyAliasKey) || { inputAlias: entry.companyAlias, aliasKey: entry.companyAliasKey, rowCount: 0 };
        company.rowCount++; selectionCompanies.set(entry.companyAliasKey, company);
        const key = JSON.stringify([entry.companyAliasKey, entry.noteKey, entry.duplicataKey]);
        if (selections.has(key)) result.duplicateRows++; else selections.add(key);
        notes.add(JSON.stringify([entry.companyAliasKey, entry.noteKey]));
        if (result.preview.length < 8 && !result.preview.some(item => "companyAliasKey" in item && JSON.stringify([item.companyAliasKey, item.noteKey, item.duplicataKey]) === key)) result.preview.push(entry);
      }
      result.records.push(source);
    } catch (cause) { issue({ row: record.line, severity: "error", message: cause instanceof Error ? cause.message : "Linha inválida." }); }
  }
  if (!result.totalRows) throw new Error("O arquivo contém apenas cabeçalho e rodapés; não há registros para importar.");
  result.uniqueNotes = notes.size;
  result.typeTotals = [...types.values()].sort((a, b) => a.titleType.localeCompare(b.titleType, "pt-BR"));
  if (kind === "selection") result.selectionCompanies = [...selectionCompanies.values()].sort((a, b) => a.aliasKey < b.aliasKey ? -1 : a.aliasKey > b.aliasKey ? 1 : 0);
  if (kind === "base" && footerOriginal !== null && !result.errorCount && footerOriginal !== result.originalCents) issue({ row: 0, severity: "warning", message: "O total informado no rodapé difere da soma dos títulos. Confira se o relatório está completo antes de confirmar." });
  return result;
}

export function parseReceivablesCsv(text: string, kind: ReceivablesImportKind = "base", encoding: ReceivablesEncoding = "UTF-8"): ReceivablesParsedFile {
  return parseReceivablesRows(receivablesCsvRecords(text.replace(/^\uFEFF/, "")), kind, encoding);
}

export function receivableTitleStorageRecord(title: ReceivableTitle) {
  return Object.fromEntries(RECEIVABLES_TITLE_FIELDS.map(([column, key]) =>
    [column, typeof title[key] === "boolean" ? Number(title[key]) : title[key]]));
}

export function createReceivablesChunks(records: ReceivablesSourceRecord[], kind: ReceivablesImportKind = "base"): ReceivablesSourceRecord[][] {
  const result: ReceivablesSourceRecord[][] = [];
  let current: ReceivablesSourceRecord[] = [], bytes = 16, canonicalBytes = 2;
  for (const record of records) {
    const size = encoder.encode(JSON.stringify(record)).byteLength + 1;
    // A title includes searchable text and normalized fields, so its database
    // representation can be more than twice the size of the original CSV row.
    const canonicalSize = kind === "base"
      ? encoder.encode(JSON.stringify(receivableTitleStorageRecord(validateReceivableSourceRecord(record)))).byteLength + 1
      : 0;
    if (size + 16 > RECEIVABLES_LIMITS.chunkBytes) throw new Error(`A linha ${record.sourceRow} excede o tamanho permitido para envio.`);
    if (canonicalSize + 2 > RECEIVABLES_LIMITS.canonicalChunkBytes) throw new Error(`A linha ${record.sourceRow} contém informações extensas demais. Reduza os campos adicionais e selecione o arquivo novamente.`);
    if (current.length && (current.length >= RECEIVABLES_LIMITS.chunkRows || bytes + size > RECEIVABLES_LIMITS.chunkBytes || canonicalBytes + canonicalSize > RECEIVABLES_LIMITS.canonicalChunkBytes)) {
      result.push(current); current = []; bytes = 16; canonicalBytes = 2;
    }
    current.push(record); bytes += size; canonicalBytes += canonicalSize;
  }
  if (current.length) result.push(current);
  if (result.length > RECEIVABLES_LIMITS.chunks) throw new Error("O arquivo exige mais partes do que o permitido.");
  return result;
}
