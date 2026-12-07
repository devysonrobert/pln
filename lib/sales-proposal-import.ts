import { Inflate } from "fflate";
import { normalizeCatalogReference, normalizeColorKey } from "./catalog-commercial";
import type { Product } from "./catalog-types";
import type { SalesKind } from "./sales-types";
import { calculateLineTotal, parseBRLInput, parseQuantityInput } from "./sales-money";

export const PROPOSAL_IMPORT_LIMITS = {
  fileBytes: 5 * 1024 * 1024, rows: 10_000, columns: 64, cellLength: 4000,
  metadataLength: 200, xmlBytes: 32 * 1024 * 1024, unzippedBytes: 64 * 1024 * 1024,
} as const;

export interface ProposalImportRow {
  id: string;
  sourceRow: number;
  reference: string;
  color: string;
  quantityText: string;
  unitPriceText: string;
  notes: string;
  /** Permanent source/structure errors only. Editable values are checked by validateProposalRow. */
  errors: string[];
}
export interface ProposalImportMetadata { customerName: string; title: string }
export interface ParsedProposalImport {
  fileName: string;
  fileSize: number;
  format: "CSV" | "XLSX";
  sheetName?: string;
  rows: ProposalImportRow[];
  metadata: ProposalImportMetadata;
  warnings: string[];
  errors: string[];
}
export type ParsedProposalContents = Omit<ParsedProposalImport, "fileName" | "fileSize" | "format">;

type Field = "customerName" | "title" | "reference" | "color" | "quantityText" | "unitPriceText" | "notes";
interface Cell { text: string; numeric?: boolean }
interface CellRow { sourceRow: number; cells: Cell[]; errors: string[] }
const FIELD_LABELS: Record<Field, string> = {
  customerName: "Cliente", title: "Título da proposta", reference: "Referência", color: "Cor",
  quantityText: "Quantidade", unitPriceText: "Preço unitário", notes: "Observação",
};
const REQUIRED_FIELDS: Field[] = ["reference", "quantityText", "unitPriceText"];
const INVALID_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const SINGLE_LINE_CONTROL = /[\u0000-\u001f\u007f]/u;

function headerKey(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}
const ALIASES: Record<string, Field> = Object.create(null);
for (const [field, names] of Object.entries({
  customerName: ["cliente", "nome cliente", "nome do cliente", "customer", "customer name", "razao social"],
  title: ["titulo da proposta", "titulo proposta", "titulo do pedido", "titulo pedido", "pedido", "titulo", "proposta", "proposal title", "order title", "title"],
  reference: ["referencia", "ref", "codigo referencia", "codigo", "reference", "sku"],
  color: ["cor", "color", "colour"],
  quantityText: ["quantidade", "qtd", "qtde", "quantity", "quantity text"],
  unitPriceText: ["preco unitario", "valor unitario", "preco unit", "valor unit", "preco", "unit price", "unit price text"],
  notes: ["observacao", "observacoes", "obs", "nota", "notas", "notes"],
})) for (const name of names) ALIASES[headerKey(name)] = field as Field;

function errorMessage(cause: unknown): string { return cause instanceof Error ? cause.message : "Valor inválido."; }
function unique(values: string[]): string[] { return [...new Set(values)]; }

/** Keeps the physical source line, including line breaks inside quoted CSV cells. */
function* csvRecords(text: string, delimiter: string, probeHeader = false): Generator<CellRow> {
  let sourceRow = 1, line = 1, cells: Cell[] = [], field = "", state: "plain" | "quoted" | "closed" = "plain", errors: string[] = [];
  const add = (value: string) => {
    field += value;
    if (!probeHeader && field.length > PROPOSAL_IMPORT_LIMITS.cellLength) throw new Error(`A célula na linha ${sourceRow} excede 4.000 caracteres. Reduza o conteúdo antes de importar.`);
  };
  const finishCell = () => {
    cells.push({ text: field }); field = ""; state = "plain";
    if (!probeHeader && cells.length > PROPOSAL_IMPORT_LIMITS.columns) throw new Error("O arquivo excede 64 colunas. Use apenas as colunas do modelo.");
  };
  const finishRow = (): CellRow => {
    finishCell();
    const result = { sourceRow, cells, errors: unique(errors) };
    cells = []; errors = [];
    return result;
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (state === "quoted") {
      if (char === '"') {
        if (text[index + 1] === '"') { add('"'); index++; }
        else state = "closed";
      } else if (char === "\r" || char === "\n") {
        if (char === "\r" && text[index + 1] === "\n") index++;
        add("\n"); line++;
      } else add(char);
      continue;
    }
    if (char === delimiter) { finishCell(); continue; }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      const row = finishRow();
      if (row.errors.length || row.cells.some(cell => cell.text.trim())) yield row;
      line++; sourceRow = line;
      continue;
    }
    if (state === "closed") {
      if (char === " " || char === "\t") continue;
      errors.push("Há texto após o fechamento de aspas. Corrija a separação das colunas no arquivo.");
      add(char); continue;
    }
    if (char === '"') {
      if (!field.trim()) { field = ""; state = "quoted"; }
      else { errors.push("Há aspas no meio de uma célula sem escape. Corrija o CSV."); add(char); }
    } else add(char);
  }
  if (state === "quoted") errors.push("Há uma célula com aspas sem fechamento. Corrija o CSV.");
  if (cells.length || field || state !== "plain" || errors.length) {
    const row = finishRow();
    if (row.errors.length || row.cells.some(cell => cell.text.trim())) yield row;
  }
}

function detectDelimiter(text: string): string {
  const candidates = [";", ",", "\t"].map(delimiter => {
    const header = csvRecords(text, delimiter, true).next().value as CellRow | undefined;
    const fields = new Set((header?.cells ?? []).map(cell => ALIASES[headerKey(cell.text)]).filter(Boolean));
    const score = REQUIRED_FIELDS.filter(field => fields.has(field)).length * 100 + fields.size * 10;
    return { delimiter, score };
  }).sort((a, b) => b.score - a.score);
  return candidates[0].delimiter;
}

/** OOXML numbers are decimals, never Brazilian thousands-grouped strings. No floating-point rounding. */
function spreadsheetNumber(raw: string): string {
  if (!raw.trim()) return "";
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
  if (!match) throw new Error("Há um número inválido na planilha. Cole o conteúdo como texto ou corrija a célula.");
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > PROPOSAL_IMPORT_LIMITS.cellLength) throw new Error("Um número da planilha excede o tamanho permitido.");
  const digits = match[2] + (match[3] || ""), position = match[2].length + exponent;
  let expanded = position <= 0 ? `0.${"0".repeat(-position)}${digits}` : position >= digits.length ? digits + "0".repeat(position - digits.length) : `${digits.slice(0, position)}.${digits.slice(position)}`;
  if (expanded.includes(".")) expanded = expanded.replace(/0+$/, "").replace(/\.$/, "");
  if (match[1] === "-") expanded = `-${expanded}`;
  if (expanded.length > PROPOSAL_IMPORT_LIMITS.cellLength) throw new Error("Um número da planilha excede 4.000 caracteres.");
  return expanded;
}

function parseRows(records: Iterable<CellRow>): ParsedProposalContents {
  const result: ParsedProposalContents = { rows: [], metadata: { customerName: "", title: "" }, warnings: [], errors: [] };
  const iterator = records[Symbol.iterator](), first = iterator.next();
  if (first.done) { result.errors.push("O arquivo está vazio. Use o modelo com os cabeçalhos do documento."); return result; }
  const header = first.value, mapping = new Map<Field, number>();
  result.errors.push(...header.errors.map(error => `Cabeçalho: ${error}`));
  const unknown: string[] = [];
  for (let index = 0; index < header.cells.length; index++) {
    const text = header.cells[index].text.trim(), field = ALIASES[headerKey(text)];
    if (!field) { unknown.push(text || `coluna ${index + 1} sem nome`); continue; }
    if (mapping.has(field)) result.errors.push(`O cabeçalho “${FIELD_LABELS[field]}” aparece mais de uma vez. Mantenha apenas uma coluna para esse campo.`);
    else mapping.set(field, index);
  }
  const missing = REQUIRED_FIELDS.filter(field => !mapping.has(field));
  if (missing.length) result.errors.push(`Faltam colunas obrigatórias: ${missing.map(field => FIELD_LABELS[field]).join(", ")}. Use o modelo de importação.`);
  if (unknown.length) result.warnings.push(`Colunas adicionais não serão importadas: ${unknown.join(", ")}.`);
  let numericReference = false;
  for (let next = iterator.next(); !next.done; next = iterator.next()) {
    const input = next.value;
    if (result.rows.length >= PROPOSAL_IMPORT_LIMITS.rows) throw new Error("O arquivo excede 10.000 linhas de itens. A importação foi interrompida sem truncar os dados. Divida o arquivo antes de importar.");
    const getCell = (field: Field): Cell => {
      const index = mapping.get(field);
      return index === undefined ? { text: "" } : input.cells[index] ?? { text: "" };
    };
    const get = (field: Field): string => {
      const cell = getCell(field);
      if (!cell.numeric) return field === "notes" ? cell.text : cell.text.trim();
      const number = spreadsheetNumber(cell.text);
      // A numeric 10.500 in XLSX is 10.5, whereas a CSV 10.500 intentionally follows pt-BR grouping.
      return field === "unitPriceText" || field === "quantityText" ? number.replace(".", ",") : number;
    };
    for (const field of ["customerName", "title"] as const) {
      const value = get(field);
      if (!value) continue;
      if (value.length > PROPOSAL_IMPORT_LIMITS.metadataLength || SINGLE_LINE_CONTROL.test(value)) result.errors.push(`Linha ${input.sourceRow}: ${FIELD_LABELS[field]} deve ter até 200 caracteres, sem quebras de linha.`);
      if (!result.metadata[field]) result.metadata[field] = value;
      else if (normalizeColorKey(result.metadata[field]) !== normalizeColorKey(value)) result.errors.push(`Linha ${input.sourceRow}: ${FIELD_LABELS[field]} difere do primeiro valor informado. Cada arquivo deve conter um único documento comercial para um único cliente.`);
    }
    const errors = [...input.errors];
    if (input.cells.slice(header.cells.length).some(cell => cell.text.trim())) errors.push("Esta linha contém valores além das colunas do cabeçalho. Corrija a separação das colunas no arquivo.");
    numericReference ||= !!getCell("reference").numeric && !!getCell("reference").text.trim();
    result.rows.push({
      id: `proposal-row-${input.sourceRow}`, sourceRow: input.sourceRow,
      reference: normalizeCatalogReference(get("reference")), color: get("color"),
      quantityText: get("quantityText"), unitPriceText: get("unitPriceText"), notes: get("notes"), errors: unique(errors),
    });
  }
  if (numericReference) result.warnings.push("Há referências armazenadas como número no Excel. Confira os códigos na prévia: zeros à esquerda removidos pelo Excel não podem ser recuperados. Preencha a coluna Referência como texto.");
  result.errors = unique(result.errors);
  return result;
}

export function parseProposalCsv(text: string): ParsedProposalContents {
  if (text.length > PROPOSAL_IMPORT_LIMITS.fileBytes) throw new Error("O arquivo excede 5 MiB. Divida o arquivo antes de importar.");
  const clean = text.replace(/^\uFEFF/, "");
  return parseRows(csvRecords(clean, detectDelimiter(clean)));
}

export function validateProposalRow(row: ProposalImportRow, product?: Product, kind: SalesKind = "proposal"): { errors: string[]; warnings: string[]; quantity: number | null; unitPriceCents: number | null } {
  const errors = [...row.errors], warnings: string[] = [];
  const reference = normalizeCatalogReference(row.reference), color = row.color.trim(), colorKey = normalizeColorKey(color);
  if (!reference) errors.push("Informe a referência.");
  else if (reference.length > 80 || SINGLE_LINE_CONTROL.test(reference)) errors.push("A referência deve ter até 80 caracteres válidos, sem quebras de linha.");
  else if (!product || normalizeCatalogReference(product.reference) !== reference) errors.push("Referência não encontrada no acervo. Corrija o código ou remova esta linha.");
  if (!color) {
    if (kind === "order") errors.push("Informe a cor antes de confirmar o pedido.");
    else warnings.push("Cor a definir. A proposta ficará como rascunho até o preenchimento.");
  }
  else if (color.length > 200 || SINGLE_LINE_CONTROL.test(color)) errors.push("A cor deve ter até 200 caracteres, sem quebras de linha.");
  else {
    if (/[,;]|\s+e\s+/iu.test(color)) warnings.push("Esta célula pode conter várias cores. Confira uma única variação ou separe as linhas.");
    if (product) {
      const master = normalizeColorKey(product.colors ?? ""), known = master ? master.split(/[,;\n|]/u).map(normalizeColorKey) : [];
      if (master !== colorKey && !known.includes(colorKey)) warnings.push(`Cor não confirmada no acervo. Ela pode ser usada ${kind === "order" ? "neste pedido" : "nesta proposta"}; confira a informação antes de aplicar.`);
    }
  }
  let quantity: number | null = null, unitPriceCents: number | null = null;
  try { quantity = parseQuantityInput(row.quantityText); if (quantity === null) { if (kind === "order") errors.push("Informe a quantidade antes de confirmar o pedido."); else warnings.push("Quantidade a definir. O campo permanecerá vazio no rascunho."); } }
  catch (cause) { errors.push(errorMessage(cause)); }
  try { unitPriceCents = parseBRLInput(row.unitPriceText, "Preço unitário"); if (unitPriceCents === null) { if (kind === "order") errors.push("Informe o preço unitário antes de confirmar o pedido."); else warnings.push("Preço unitário a definir. O campo permanecerá vazio no rascunho."); } }
  catch (cause) { errors.push(errorMessage(cause)); }
  try { calculateLineTotal(quantity, unitPriceCents); } catch (cause) { errors.push(errorMessage(cause)); }
  if (row.notes.length > PROPOSAL_IMPORT_LIMITS.cellLength || INVALID_CONTROL.test(row.notes)) errors.push("A observação deve ter até 4.000 caracteres válidos.");
  return { errors: unique(errors), warnings: unique(warnings), quantity, unitPriceCents };
}

function xmlText(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, entity => {
    const named: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
    if (named[entity]) return named[entity];
    const hexadecimal = /^&#x/i.test(entity), code = Number.parseInt(entity.slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);
    if (!Number.isSafeInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Error("A planilha contém um caractere XML inválido.");
    return String.fromCodePoint(code);
  });
}
/** Decode each OOXML escape once: _x005F_x000D_ is the literal text _x000D_. */
function spreadsheetText(value: string): string {
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
}
function attribute(tag: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? xmlText(match[1] ?? match[2]) : "";
}
function elements(xml: string, name: string): IterableIterator<RegExpMatchArray> {
  return xml.matchAll(new RegExp(`<(?:(?:[\\w.-]+):)?${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>)`, "g"));
}
function plainText(xml: string): string {
  const withoutPhonetics = xml.replace(/<(?:(?:[\w.-]+):)?rPh\b[^>]*>[\s\S]*?<\/(?:(?:[\w.-]+):)?rPh\s*>/g, "");
  return Array.from(elements(withoutPhonetics, "t"), part => spreadsheetText(xmlText(part[2] || ""))).join("");
}

/** Validate the whole document before extracting cells, so an incomplete final row cannot disappear. */
function checkedXml(xml: string, path: string): string {
  const malformed = (): never => { throw new Error(`O XML da planilha está incompleto ou malformado (${path.split("/").pop()}). Salve uma nova cópia do XLSX antes de importar.`); };
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(xml)) malformed();
  const namePattern = /[A-Za-z_][\w:.-]*/y, closePattern = /<\/([A-Za-z_][\w:.-]*)\s*>/y;
  const entityPattern = /&(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/y;
  const stack: string[] = [], edits: { start: number; end: number; value: string }[] = [];
  let cursor = 0, root = "", rootClosed = false;
  const validateEntities = (value: string) => {
    for (let index = value.indexOf("&"); index !== -1; index = value.indexOf("&", index)) {
      entityPattern.lastIndex = index;
      const entity = entityPattern.exec(value);
      if (!entity) malformed();
      if (entity![0].startsWith("&#")) {
        const hexadecimal = entity![0].startsWith("&#x"), code = Number.parseInt(entity![0].slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);
        if (!(code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) malformed();
      }
      index = entityPattern.lastIndex;
    }
  };
  while (cursor < xml.length) {
    if (xml[cursor] !== "<") {
      const next = xml.indexOf("<", cursor), end = next === -1 ? xml.length : next, text = xml.slice(cursor, end);
      if ((!stack.length && text.trim()) || text.includes("]]>")) malformed();
      validateEntities(text); cursor = end; continue;
    }
    if (xml.startsWith("<!--", cursor)) {
      const end = xml.indexOf("-->", cursor + 4);
      if (end === -1 || xml.slice(cursor + 4, end).includes("--") || xml[end - 1] === "-") malformed();
      edits.push({ start: cursor, end: end + 3, value: "" }); cursor = end + 3; continue;
    }
    if (xml.startsWith("<![CDATA[", cursor)) {
      const end = xml.indexOf("]]>", cursor + 9);
      if (!stack.length || end === -1) malformed();
      const text = xml.slice(cursor + 9, end).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      edits.push({ start: cursor, end: end + 3, value: text }); cursor = end + 3; continue;
    }
    if (xml.startsWith("<?", cursor)) {
      const end = xml.indexOf("?>", cursor + 2);
      namePattern.lastIndex = cursor + 2;
      const target = namePattern.exec(xml);
      if (end === -1 || !target || (target[0].toLowerCase() === "xml" && cursor !== 0)) malformed();
      edits.push({ start: cursor, end: end + 2, value: "" }); cursor = end + 2; continue;
    }
    if (xml.startsWith("</", cursor)) {
      closePattern.lastIndex = cursor;
      const closing = closePattern.exec(xml);
      if (!closing || stack.pop() !== closing[1]) malformed();
      cursor = closePattern.lastIndex;
      if (!stack.length) rootClosed = true;
      continue;
    }
    namePattern.lastIndex = cursor + 1;
    const opening = namePattern.exec(xml);
    if (!opening || rootClosed) malformed();
    const tagName = opening![0], attributes = new Set<string>();
    cursor = namePattern.lastIndex;
    let closed = false, selfClosing = false;
    while (cursor < xml.length) {
      const start = cursor;
      while (/[\t\r\n ]/.test(xml[cursor] ?? "") && cursor < xml.length) cursor++;
      if (xml[cursor] === ">") { cursor++; closed = true; break; }
      if (xml.startsWith("/>", cursor)) { cursor += 2; closed = true; selfClosing = true; break; }
      if (cursor === start) malformed();
      namePattern.lastIndex = cursor;
      const attributeName = namePattern.exec(xml);
      if (!attributeName || attributes.has(attributeName[0])) malformed();
      attributes.add(attributeName![0]); cursor = namePattern.lastIndex;
      while (/[\t\r\n ]/.test(xml[cursor] ?? "") && cursor < xml.length) cursor++;
      if (xml[cursor++] !== "=") malformed();
      while (/[\t\r\n ]/.test(xml[cursor] ?? "") && cursor < xml.length) cursor++;
      const quote = xml[cursor++];
      if (quote !== '"' && quote !== "'") malformed();
      const valueStart = cursor, valueEnd = xml.indexOf(quote, cursor);
      if (valueEnd === -1) malformed();
      const value = xml.slice(valueStart, valueEnd);
      if (value.includes("<")) malformed();
      validateEntities(value);
      // Existing extraction expressions can then safely use > as the tag boundary.
      if (value.includes(">")) edits.push({ start: valueStart, end: valueEnd, value: value.replace(/>/g, "&gt;") });
      cursor = valueEnd + 1;
    }
    if (!closed) malformed();
    if (!stack.length) { if (root) malformed(); root = tagName; }
    if (!selfClosing) { stack.push(tagName); if (stack.length > 256) malformed(); }
    else if (!stack.length) rootClosed = true;
  }
  if (!root || !rootClosed || stack.length) malformed();
  const expectedRoot = path.endsWith("workbook.xml") ? "workbook" : path.endsWith(".rels") ? "Relationships" : path.endsWith("sharedStrings.xml") ? "sst" : "worksheet";
  if (root.split(":").at(-1) !== expectedRoot) malformed();
  if (!edits.length) return xml;
  const parts: string[] = []; let previous = 0;
  for (const edit of edits) { parts.push(xml.slice(previous, edit.start), edit.value); previous = edit.end; }
  parts.push(xml.slice(previous));
  return parts.join("");
}
function readXml(files: Record<string, Uint8Array>, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`A estrutura do XLSX está incompleta (${path.split("/").pop()}). Salve a planilha novamente.`);
  if (bytes.byteLength > PROPOSAL_IMPORT_LIMITS.xmlBytes) throw new Error("A planilha descompactada é muito grande. Exporte apenas os itens do documento.");
  let xml: string;
  try { xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("A planilha contém XML com codificação inválida. Salve uma nova cópia como XLSX."); }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("A planilha contém recursos XML não permitidos. Exporte uma cópia simples em CSV.");
  return checkedXml(xml.replace(/\r\n?/g, "\n"), path);
}
function columnIndex(address: string, row: number): number {
  const match = /^([A-Z]+)([1-9]\d*)$/i.exec(address);
  if (!match || Number(match[2]) !== row) throw new Error(`Há uma célula com endereço inválido na linha ${row}.`);
  let index = 0;
  for (const letter of match[1].toUpperCase()) {
    index = index * 26 + letter.charCodeAt(0) - 64;
    if (index > PROPOSAL_IMPORT_LIMITS.columns) throw new Error("A planilha excede 64 colunas. Use apenas as colunas do modelo.");
  }
  return index - 1;
}
function* sheetRows(xml: string, sharedStrings: string[]): Generator<CellRow> {
  let count = 0;
  const seenRows = new Set<number>();
  for (const row of elements(xml, "row")) {
    const sourceRow = Number(attribute(row[1], "r"));
    if (!Number.isInteger(sourceRow) || sourceRow < 1 || sourceRow > 1_048_576 || seenRows.has(sourceRow)) throw new Error("A planilha contém uma linha com endereço inválido ou repetido.");
    seenRows.add(sourceRow);
    const cells: Cell[] = [];
    for (const cell of elements(row[2] || "", "c")) {
      const address = attribute(cell[1], "r"), index = columnIndex(address, sourceRow), body = cell[2] || "";
      if (cells[index] !== undefined) throw new Error(`A célula ${address} está repetida na planilha.`);
      if (/<(?:(?:[\w.-]+):)?f\b/.test(body)) throw new Error(`A célula ${address} contém uma fórmula. Cole os resultados como valores antes de importar.`);
      const type = attribute(cell[1], "t"), raw = xmlText(elements(body, "v").next().value?.[2] || "");
      let text: string, numeric = false;
      if (type === "s") {
        const stringIndex = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(stringIndex) || stringIndex >= sharedStrings.length) throw new Error(`A célula ${address} possui uma referência de texto inválida.`);
        text = sharedStrings[stringIndex];
      } else if (type === "inlineStr") text = plainText(body);
      else if (type === "e") throw new Error(`A célula ${address} contém um erro do Excel. Corrija antes de importar.`);
      else if (type === "b") {
        if (raw !== "0" && raw !== "1") throw new Error(`A célula ${address} contém um valor lógico inválido.`);
        text = raw === "1" ? "TRUE" : "FALSE";
      } else if (!type || type === "n") { text = spreadsheetNumber(raw); numeric = !!raw.trim(); }
      else if (type === "str" || type === "d") text = type === "str" ? spreadsheetText(raw) : raw;
      else throw new Error(`A célula ${address} usa um formato não reconhecido. Cole o conteúdo como valores.`);
      if (text.length > PROPOSAL_IMPORT_LIMITS.cellLength) throw new Error(`A célula ${address} excede 4.000 caracteres.`);
      cells[index] = { text, numeric };
    }
    if (!cells.some(cell => cell?.text.trim())) continue;
    if (++count > PROPOSAL_IMPORT_LIMITS.rows + 1) throw new Error("A planilha excede 10.000 linhas de itens. A importação foi interrompida sem truncar os dados.");
    yield { sourceRow, cells: Array.from({ length: cells.length }, (_, index) => cells[index] ?? { text: "" }), errors: [] };
  }
}

interface ZipXmlEntry { name: string; method: number; crc: number; originalSize: number; start: number; end: number }
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** Check both ZIP headers before extraction, then count actual streamed bytes and verify the CRC. */
function extractXlsxXml(bytes: Uint8Array): Record<string, Uint8Array> {
  const corrupt = (): never => { throw new Error("A integridade do XLSX não pôde ser confirmada: há tamanho, conteúdo ou estrutura ZIP inválidos. Salve uma nova cópia da planilha antes de importar."); };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => offset >= 0 && offset + 2 <= bytes.length ? view.getUint16(offset, true) : corrupt();
  const u32 = (offset: number) => offset >= 0 && offset + 4 <= bytes.length ? view.getUint32(offset, true) : corrupt();
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65_557) && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < 0 || end < bytes.length - 65_557 || u16(end + 4) !== 0 || u16(end + 6) !== 0) corrupt();
  const count = u16(end + 10), directorySize = u32(end + 12), directoryStart = u32(end + 16);
  // Large/ZIP64 and split archives are outside the 5 MiB simple-workbook import contract.
  if (count === 0xffff || directorySize === 0xffffffff || directoryStart === 0xffffffff || u16(end + 8) !== count || directoryStart + directorySize !== end) corrupt();
  const entries: ZipXmlEntry[] = [], seen = new Set<string>(), ranges: { start: number; end: number }[] = [];
  let cursor = directoryStart, declaredBytes = 0;
  for (let entryIndex = 0; entryIndex < count; entryIndex++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) corrupt();
    const flags = u16(cursor + 8), method = u16(cursor + 10), crc = u32(cursor + 16);
    const compressedSize = u32(cursor + 20), originalSize = u32(cursor + 24), nameLength = u16(cursor + 28), extraLength = u16(cursor + 30), commentLength = u16(cursor + 32), local = u32(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > end || u16(cursor + 34) !== 0 || compressedSize === 0xffffffff || originalSize === 0xffffffff || local === 0xffffffff || local + 30 > directoryStart || u32(local) !== 0x04034b50 || flags & 0x41) corrupt();
    let name: string;
    try { name = new TextDecoder(flags & 0x800 ? "utf-8" : "windows-1252", { fatal: true }).decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)); }
    catch { corrupt(); }
    if (!name! || seen.has(name!)) corrupt();
    seen.add(name!);
    const localNameLength = u16(local + 26), start = local + 30 + localNameLength + u16(local + 28), dataEnd = start + compressedSize;
    if (u16(local + 6) !== flags || u16(local + 8) !== method || localNameLength !== nameLength || start > directoryStart || dataEnd > directoryStart) corrupt();
    for (let index = 0; index < nameLength; index++) if (bytes[local + 30 + index] !== bytes[cursor + 46 + index]) corrupt();
    const localCrc = u32(local + 14), localCompressed = u32(local + 18), localOriginal = u32(local + 22);
    let entryEnd = dataEnd;
    if (flags & 8) {
      if ((localCrc !== 0 && localCrc !== crc) || (localCompressed !== 0 && localCompressed !== compressedSize) || (localOriginal !== 0 && localOriginal !== originalSize)) corrupt();
      const descriptor = u32(dataEnd) === 0x08074b50 ? dataEnd + 4 : dataEnd;
      entryEnd = descriptor + 12;
      if (entryEnd > directoryStart || u32(descriptor) !== crc || u32(descriptor + 4) !== compressedSize || u32(descriptor + 8) !== originalSize) corrupt();
    } else if (localCrc !== crc || localCompressed !== compressedSize || localOriginal !== originalSize) corrupt();
    ranges.push({ start: local, end: entryEnd });
    if (/^(?:xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(name!)) {
      if ((method !== 0 && method !== 8) || (method === 0 && compressedSize !== originalSize)) corrupt();
      declaredBytes += originalSize;
      if (originalSize > PROPOSAL_IMPORT_LIMITS.xmlBytes || declaredBytes > PROPOSAL_IMPORT_LIMITS.unzippedBytes) throw new Error("A planilha descompactada é muito grande. Exporte apenas os itens do documento em CSV.");
      entries.push({ name: name!, method, crc, originalSize, start, end: dataEnd });
    }
    cursor = next;
  }
  if (cursor !== end) corrupt();
  ranges.sort((a, b) => a.start - b.start);
  for (let index = 1; index < ranges.length; index++) if (ranges[index].start < ranges[index - 1].end) corrupt();
  const files: Record<string, Uint8Array> = Object.create(null);
  let actualBytes = 0;
  for (const entry of entries) {
    const output = new Uint8Array(entry.originalSize);
    let written = 0, crc = 0xffffffff;
    const receive = (chunk: Uint8Array) => {
      if (written + chunk.length > entry.originalSize || actualBytes + chunk.length > PROPOSAL_IMPORT_LIMITS.unzippedBytes) corrupt();
      output.set(chunk, written); written += chunk.length; actualBytes += chunk.length;
      for (const byte of chunk) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    };
    try {
      if (entry.method === 0) receive(bytes.subarray(entry.start, entry.end));
      else {
        const inflater = new Inflate(receive);
        // Small compressed chunks bound temporary inflation even if declared sizes were forged.
        for (let offset = entry.start; offset < entry.end; offset += 1024) inflater.push(bytes.subarray(offset, Math.min(offset + 1024, entry.end)), offset + 1024 >= entry.end);
        if (entry.start === entry.end) corrupt();
      }
    } catch { corrupt(); }
    if (written !== entry.originalSize || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) corrupt();
    files[entry.name] = output;
  }
  return files;
}

function parseXlsx(bytes: Uint8Array): ParsedProposalContents {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) throw new Error("O arquivo não é uma planilha XLSX válida. Salve como Pasta de Trabalho do Excel (.xlsx).");
  const files = extractXlsxXml(bytes);
  const workbook = readXml(files, "xl/workbook.xml"), relationships = readXml(files, "xl/_rels/workbook.xml.rels"), targets = new Map<string, string>();
  for (const rel of elements(relationships, "Relationship")) {
    if (attribute(rel[1], "TargetMode").toLowerCase() === "external") continue;
    const raw = attribute(rel[1], "Target"), target = raw.startsWith("/") ? raw.slice(1) : `xl/${raw.replace(/^\.\//, "")}`;
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(target)) targets.set(attribute(rel[1], "Id"), target);
  }
  const sharedStrings: string[] = [];
  if (files["xl/sharedStrings.xml"]) for (const entry of elements(readXml(files, "xl/sharedStrings.xml"), "si")) {
    const text = plainText(entry[2] || "");
    if (text.length > PROPOSAL_IMPORT_LIMITS.cellLength) throw new Error("Uma célula da planilha excede 4.000 caracteres.");
    if (sharedStrings.length >= (PROPOSAL_IMPORT_LIMITS.rows + 1) * PROPOSAL_IMPORT_LIMITS.columns) throw new Error("A planilha contém textos demais. Exporte apenas os itens do documento.");
    sharedStrings.push(text);
  }
  const sheets = Array.from(elements(workbook, "sheet"), sheet => ({ name: attribute(sheet[1], "name"), target: targets.get(attribute(sheet[1], "r:id")) }));
  const dataSheets = sheets.filter(sheet => !["comopreencher", "instrucoes"].includes(headerKey(sheet.name))).sort((a, b) => Number(headerKey(b.name) === "proposta") - Number(headerKey(a.name) === "proposta"));
  let selected: { name: string; rows: CellRow[] } | undefined;
  for (const sheet of dataSheets) {
    if (!sheet.target) throw new Error(`Não foi possível localizar os dados da aba “${sheet.name}”. Salve uma cópia simples em XLSX.`);
    const iterator = sheetRows(readXml(files, sheet.target), sharedStrings), first = iterator.next();
    if (first.done) continue;
    if (selected) throw new Error(`O arquivo contém mais de uma aba com conteúdo (“${selected.name}” e “${sheet.name}”). Mantenha apenas a aba de itens; somente “Como preencher” e “Instruções” são ignoradas.`);
    selected = { name: sheet.name, rows: [first.value, ...iterator] };
  }
  if (!selected) throw new Error("A planilha não contém uma aba com os itens do documento. Use o modelo e preencha uma única aba de itens.");
  return { ...parseRows(selected.rows), sheetName: selected.name };
}

export async function parseProposalBuffer(buffer: ArrayBuffer, fileName: string): Promise<ParsedProposalImport> {
  if (!buffer.byteLength) throw new Error("O arquivo está vazio. Selecione um CSV ou XLSX com os itens do documento.");
  if (buffer.byteLength > PROPOSAL_IMPORT_LIMITS.fileBytes) throw new Error("O arquivo excede 5 MiB. Divida o arquivo antes de importar.");
  if (!/\.(?:csv|xlsx)$/i.test(fileName)) throw new Error("Selecione um arquivo CSV ou XLSX para importar o documento.");
  const format = /\.xlsx$/i.test(fileName) ? "XLSX" : "CSV";
  let result: ParsedProposalContents;
  if (format === "XLSX") result = parseXlsx(new Uint8Array(buffer));
  else {
    let text: string, legacyEncoding = false;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch { text = new TextDecoder("windows-1252").decode(buffer); legacyEncoding = true; }
    result = parseProposalCsv(text);
    if (legacyEncoding) result.warnings.unshift("O CSV foi lido como Windows-1252. Confira acentos e símbolos na prévia; prefira salvar como CSV UTF-8.");
  }
  return { ...result, fileName, fileSize: buffer.byteLength, format };
}

export function proposalCsvTemplate(kind: SalesKind = "proposal"): string {
  return `\uFEFFCliente;Título ${kind === "order" ? "do pedido" : "da proposta"};Referência;Cor;Quantidade;Preço unitário;Observação\r\n`;
}
