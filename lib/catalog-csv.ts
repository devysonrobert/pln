import type { CatalogDetail, Product } from "./catalog-types";
import { CATALOG_LIMITS, normalizeCatalogReference, normalizeColorKey, parseCatalogQuantity } from "./catalog-commercial";

export type CatalogCsvField = "reference" | "color" | "quantity" | "notes" | "description";
export type CatalogCsvMapping = Partial<Record<CatalogCsvField, number>>;
export type CatalogCsvDelimiter = ";" | "," | "\t";
export interface CatalogCsvRow {
  id: string;
  record: number;
  sourceLines: number[];
  sourceLineEnd?: number;
  reference: string;
  color: string;
  quantityText: string;
  notes: string;
  description?: string;
  structuralErrors: string[];
}
export interface ParsedCatalogCsv {
  rows: CatalogCsvRow[];
  headers: string[];
  mapping: CatalogCsvMapping;
  suggestedMapping: CatalogCsvMapping;
  delimiter: CatalogCsvDelimiter;
  delimiterAmbiguous: boolean;
  errors: string[];
  mappingRequired: boolean;
  unknownColumns: { index: number; header: string }[];
  totalRecords: number;
  tooManyRows: boolean;
  hasNotesColumn: boolean;
}

type RawRecord = { cells: string[]; line: number; endLine: number; errors: string[] };
const REQUIRED = ["reference", "color", "quantity"] as const;
const FIELD_LABELS: Record<CatalogCsvField, string> = { reference: "Referência", color: "Cor", quantity: "Quantidade", notes: "Observação", description: "Descrição" };
const ALIASES: Record<CatalogCsvField, Set<string>> = {
  reference: new Set(["referencia", "ref", "ref."]),
  color: new Set(["cor", "cor selecionada"]),
  quantity: new Set(["quantidade", "qtd", "qtd.", "qtde", "qtde."]),
  notes: new Set(["observacao", "observacoes", "obs", "obs."]),
  description: new Set(["descricao", "nome", "descricao do produto"]),
};
const normalizeHeader = (value: string) => value.replace(/^\uFEFF/u, "").trim().normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/gu, " ");

/** Counts logical records and tracks physical origins, including quoted newlines. */
function scanCsv(text: string, delimiter: CatalogCsvDelimiter, stopAfter = Infinity) {
  const records: RawRecord[] = [];
  let total = 0, field = "", fields: string[] = [], quoted = false, closedQuote = false;
  let line = 1, startLine = 1, rowErrors: string[] = [];
  const endField = () => { fields.push(field); field = ""; closedQuote = false; };
  const endRecord = () => {
    endField();
    if (fields.some(cell => cell.trim() !== "") || rowErrors.length) {
      total++;
      // Above-limit files remain blocked; count all records but bound diagnostic storage.
      if (records.length < CATALOG_LIMITS.rows + 2) records.push({ cells: fields, line: startLine, endLine: line, errors: [...new Set(rowErrors)] });
    }
    fields = []; rowErrors = [];
  };
  text = text.replace(/^\uFEFF/u, "");
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index++; }
        else { quoted = false; closedQuote = true; }
      } else if (char === "\r" || char === "\n") {
        if (char === "\r" && text[index + 1] === "\n") index++;
        field += "\n"; line++;
      } else field += char;
      continue;
    }
    if (char === delimiter) { endField(); continue; }
    if (char === "\r" || char === "\n") {
      endRecord();
      if (total >= stopAfter) return { records, total };
      if (char === "\r" && text[index + 1] === "\n") index++;
      line++; startLine = line; continue;
    }
    if (char === '"') {
      if (!field && !closedQuote) { quoted = true; continue; }
      rowErrors.push("Há aspas fora de um campo delimitado corretamente.");
      field += char; continue;
    }
    if (closedQuote) {
      if (char === " " || (char === "\t" && delimiter !== "\t")) continue;
      rowErrors.push("Há conteúdo após o fechamento das aspas; confira o delimitador.");
      closedQuote = false;
    }
    field += char;
  }
  if (quoted) rowErrors.push("O campo entre aspas não foi fechado.");
  if (field || fields.length || rowErrors.length || closedQuote) endRecord();
  return { records, total };
}

function findMapping(headers: string[]) {
  const mapping: CatalogCsvMapping = {};
  const duplicates: CatalogCsvField[] = [];
  for (const field of Object.keys(ALIASES) as CatalogCsvField[]) {
    const matches = headers.flatMap((header, index) => ALIASES[field].has(normalizeHeader(header)) ? [index] : []);
    if (matches.length === 1) mapping[field] = matches[0];
    if (matches.length > 1) duplicates.push(field);
  }
  return { mapping, duplicates };
}

function detectDelimiter(text: string): { delimiter: CatalogCsvDelimiter; ambiguous: boolean } {
  const candidates = ([";", ",", "\t"] as const).map(delimiter => {
    const result = scanCsv(text, delimiter, 24);
    const headers = result.records[0]?.cells ?? [];
    const map = findMapping(headers).mapping;
    const known = REQUIRED.filter(field => map[field] !== undefined).length;
    const consistent = result.records.slice(1).filter(record => record.cells.length === headers.length).length;
    const errors = result.records.reduce((count, record) => count + record.errors.length, 0);
    const score = known * 100 + (headers.length > 1 ? 10 : 0) + consistent - errors * 5;
    return { delimiter, score };
  }).sort((a, b) => b.score - a.score);
  return { delimiter: candidates[0].delimiter, ambiguous: candidates[0].score === candidates[1].score };
}

export function parseCatalogCsv(text: string, options: { delimiter?: CatalogCsvDelimiter; mapping?: CatalogCsvMapping; ignoreUnknownColumns?: boolean } = {}): ParsedCatalogCsv {
  const detected = options.delimiter ? { delimiter: options.delimiter, ambiguous: false } : detectDelimiter(text);
  const raw = scanCsv(text, detected.delimiter);
  const header = raw.records[0];
  const headers = header?.cells ?? [];
  const suggested = findMapping(headers);
  const mapping = { ...(options.mapping ?? suggested.mapping) };
  const errors = [...(header?.errors ?? [])];
  const missing = REQUIRED.filter(field => mapping[field] === undefined || mapping[field]! < 0 || mapping[field]! >= headers.length);
  if (!headers.length) errors.push("O arquivo está vazio. Baixe o modelo e preencha a seleção.");
  if (missing.length) errors.push(`Associe as colunas obrigatórias: ${missing.map(field => FIELD_LABELS[field]).join(", ")}.`);
  if (!options.mapping) for (const field of suggested.duplicates) errors.push(`Há mais de uma coluna para ${FIELD_LABELS[field]}. Escolha a coluna correta no mapeamento.`);
  const mappedIndices = Object.values(mapping).filter((index): index is number => Number.isInteger(index) && index >= 0 && index < headers.length);
  if (new Set(mappedIndices).size !== mappedIndices.length) errors.push("Uma coluna do arquivo não pode representar dois campos diferentes.");
  for (const field of Object.keys(mapping) as CatalogCsvField[]) {
    const index = mapping[field];
    if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= headers.length)) delete mapping[field];
  }
  const used = new Set(Object.values(mapping));
  const unknownColumns = headers.flatMap((header, index) => used.has(index) ? [] : [{ index, header: header || `Coluna ${index + 1}` }]);
  const totalRecords = Math.max(0, raw.total - (header ? 1 : 0));
  const tooManyRows = totalRecords > CATALOG_LIMITS.rows;
  if (tooManyRows) errors.push(`O arquivo contém ${totalRecords.toLocaleString("pt-BR")} registros; o limite é ${CATALOG_LIMITS.rows.toLocaleString("pt-BR")}. A importação está bloqueada. Ajuste o arquivo; a prévia exibe somente os primeiros ${(CATALOG_LIMITS.rows + 1).toLocaleString("pt-BR")} registros.`);
  if (header && totalRecords === 0) errors.push("O arquivo contém somente o cabeçalho. Preencha pelo menos uma referência; sua seleção atual foi preservada.");
  const cell = (record: RawRecord, field: CatalogCsvField) => mapping[field] === undefined ? "" : record.cells[mapping[field]!] ?? "";
  const rows = raw.records.slice(1).map((record, index): CatalogCsvRow => ({
    id: `csv-${index + 1}-${record.line}`,
    record: index + 1,
    sourceLines: [record.line],
    sourceLineEnd: record.endLine,
    reference: cell(record, "reference"),
    color: cell(record, "color"),
    quantityText: cell(record, "quantity"),
    notes: cell(record, "notes"),
    description: cell(record, "description"),
    structuralErrors: [...record.errors, ...(record.cells.length !== headers.length ? [`O registro possui ${record.cells.length} colunas; o cabeçalho possui ${headers.length}. Confira delimitadores e aspas.`] : [])],
  }));
  return {
    rows, headers, mapping, suggestedMapping: suggested.mapping, delimiter: detected.delimiter,
    delimiterAmbiguous: detected.ambiguous, errors: [...new Set(errors)],
    mappingRequired: missing.length > 0 || (!options.mapping && suggested.duplicates.length > 0) || new Set(mappedIndices).size !== mappedIndices.length || (unknownColumns.length > 0 && !options.ignoreUnknownColumns),
    unknownColumns, totalRecords, tooManyRows, hasNotesColumn: mapping.notes !== undefined,
  };
}

export async function decodeCatalogCsvFile(file: Blob, encoding: "auto" | "utf-8" | "windows-1252" = "auto"): Promise<{ text: string; encoding: "utf-8" | "windows-1252"; needsEncodingConfirmation: boolean }> {
  if (file.size > CATALOG_LIMITS.bytes) throw new Error("O CSV excede 5 MiB. Divida o arquivo antes de importar.");
  const bytes = await file.arrayBuffer();
  if (encoding === "windows-1252") return { text: new TextDecoder("windows-1252").decode(bytes), encoding, needsEncodingConfirmation: false };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8", needsEncodingConfirmation: false };
  } catch {
    if (encoding === "utf-8") throw new Error("O arquivo não está em UTF-8 válido. Escolha Windows-1252 e confira a prévia ou salve novamente como CSV UTF-8.");
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252", needsEncodingConfirmation: true };
  }
}

export function validateCatalogCsvRow(row: CatalogCsvRow, product?: Product): { errors: string[]; warnings: string[]; quantity: number | null } {
  const errors = [...row.structuralErrors], warnings: string[] = [];
  const reference = normalizeCatalogReference(row.reference);
  if (!reference) errors.push("Informe a referência.");
  else if (reference.length > 80 || /[\u0000-\u001f\u007f]/u.test(reference)) errors.push("A referência deve ter até 80 caracteres válidos, sem quebras de linha.");
  else if (!product || normalizeCatalogReference(product.reference) !== reference) errors.push("Referência não encontrada no seu acervo. Corrija o código ou remova esta linha.");
  const color = row.color.trim(), colorKey = normalizeColorKey(color);
  if (!color) errors.push("Informe a cor selecionada.");
  else if (color.length > CATALOG_LIMITS.color || /[\u0000-\u001f\u007f]/u.test(color)) errors.push(`A cor deve ter até ${CATALOG_LIMITS.color} caracteres, sem quebras de linha.`);
  else {
    if (/[,;]|\s+e\s+/iu.test(color)) warnings.push("Esta célula pode conter uma lista de cores. Confirme uma única variação comercial ou separe as linhas.");
    if (product) {
      const master = normalizeColorKey(product.colors ?? "");
      const known = master ? master.split(/[,;\n|]/u).map(normalizeColorKey) : [];
      if (master !== colorKey && !known.includes(colorKey)) warnings.push("Cor não confirmada no texto do acervo. Confirme seu uso neste catálogo; o cadastro mestre será preservado.");
    }
  }
  const quantity = parseCatalogQuantity(row.quantityText);
  if (quantity.error) errors.push(quantity.error);
  if (row.notes.length > CATALOG_LIMITS.variationNotes || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(row.notes)) errors.push(`A observação deve ter até ${CATALOG_LIMITS.variationNotes} caracteres válidos.`);
  return { errors: [...new Set(errors)], warnings, quantity: quantity.value };
}

export function catalogCsvTemplate(): string {
  return "\uFEFFReferência;Cor;Quantidade;Observação\r\n";
}
export function catalogCsvExample(): string {
  return catalogCsvTemplate() + "A1341;Preto;120;\r\nA1341;Off-white;80;\r\nA1333;Branco;150;\r\nB1018@;Marsala;40;\r\nB4006#;Marinho;50;\r\n";
}

const FORMULA_PREFIX = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u;
function csvCell(value: string, excelSafe = false): string {
  const text = excelSafe && FORMULA_PREFIX.test(value) ? `\t${value}` : value;
  return /[;"\r\n\t]/u.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export function catalogCsvNeedsSpreadsheetProtection(catalog: CatalogDetail): boolean {
  return catalog.items.some(item => [item.reference, item.name, ...(item.variations ?? []).flatMap(v => [v.color, v.notes ?? ""])].some(value => FORMULA_PREFIX.test(value)));
}
export function catalogToCsv(catalog: CatalogDetail, mode: "data" | "excel" = "data"): string {
  const lines = ["Referência;Descrição;Cor;Quantidade;Observação"];
  for (const item of catalog.items) {
    const variations = item.variations?.length ? item.variations : [{ color: "", quantity: null, notes: "" }];
    for (const variation of variations) {
      if (variation.quantity !== null && (!Number.isSafeInteger(variation.quantity) || variation.quantity < 1)) throw new Error("Corrija as quantidades inválidas antes de exportar.");
      lines.push([item.reference, item.name ?? "", variation.color, variation.quantity == null ? "" : String(variation.quantity), variation.notes ?? ""].map(value => csvCell(value, mode === "excel")).join(";"));
    }
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
