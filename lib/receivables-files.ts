import { unzipSync } from "fflate";
import { createReceivablesChunks, parseReceivablesCsv, parseReceivablesRows, type ReceivablesCellRow } from "./receivables-csv";
import { RECEIVABLES_LIMITS, type ReceivablesImportKind, type ReceivablesParsedFile } from "./receivables-types";

export interface ReceivablesReadFile extends ReceivablesParsedFile {
  fileName: string; fileHash: string; fileSize: number; sheetName?: string;
  /** Upload boundaries are sized in the parser worker, never by re-parsing on the UI thread. */
  chunkSizes: number[];
}

const MAX_XML_BYTES = 32 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 64 * 1024 * 1024;

function xmlText(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, entity => {
    const named: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
    if (named[entity]) return named[entity];
    const hexadecimal = /^&#x/i.test(entity);
    const code = Number.parseInt(entity.slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);
    if (!Number.isSafeInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Error("A planilha contém um caractere XML inválido.");
    return String.fromCodePoint(code);
  });
}

function attribute(tag: string, name: string): string {
  const found = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return found ? xmlText(found[1] ?? found[2]) : "";
}

function elements(xml: string, name: string): RegExpMatchArray[] {
  return [...xml.matchAll(new RegExp(`<(?:(?:[\\w.-]+):)?${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>)`, "g"))];
}

function plainText(xml: string): string {
  return elements(xml, "t").map(part => xmlText(part[2] || "")).join("");
}

function readXml(files: Record<string, Uint8Array>, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`A estrutura da planilha está incompleta (${path.split("/").pop()}). Salve o arquivo novamente como XLSX.`);
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("A planilha contém recursos XML não permitidos. Exporte uma cópia simples em CSV.");
  return xml;
}

function columnIndex(address: string): number {
  const letters = /^[A-Z]+/i.exec(address)?.[0];
  if (!letters) throw new Error("Há uma célula sem endereço válido na planilha.");
  let index = 0;
  for (const letter of letters.toUpperCase()) index = index * 26 + letter.charCodeAt(0) - 64;
  if (index > RECEIVABLES_LIMITS.columns) throw new Error(`A planilha excede ${RECEIVABLES_LIMITS.columns} colunas. Use apenas as colunas do modelo.`);
  return index - 1;
}

/** Spreadsheet XML gives exact decimal text. Expansion avoids converting identifiers through Number. */
function expandNumericIdentifier(value: string): string {
  const match = /^(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match || !match[3]) return value;
  const exponent = Number(match[3]);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 30) throw new Error("Uma nota fiscal está em formato numérico inválido. Formate a coluna como texto.");
  const digits = match[1] + (match[2] || ""), decimalPosition = match[1].length + exponent;
  if (decimalPosition < 0) return "0." + "0".repeat(-decimalPosition) + digits;
  if (decimalPosition === 0) return "0." + digits;
  if (decimalPosition >= digits.length) return digits + "0".repeat(decimalPosition - digits.length);
  return digits.slice(0, decimalPosition) + "." + digits.slice(decimalPosition);
}

function* sheetRows(xml: string, sharedStrings: string[]): Generator<ReceivablesCellRow> {
  let count = 0, headerWidth = 0;
  for (const row of elements(xml, "row")) {
    const line = Number(attribute(row[1], "r"));
    if (!Number.isInteger(line) || line < 1 || line > 10_000_000) throw new Error("A planilha contém uma linha com endereço inválido.");
    const cells: string[] = [];
    for (const cell of elements(row[2] || "", "c")) {
      const address = attribute(cell[1], "r"), index = columnIndex(address);
      if (cells[index] !== undefined) throw new Error(`A célula ${address} está repetida na planilha.`);
      const body = cell[2] || "";
      if (/<(?:(?:[\w.-]+):)?f\b/.test(body)) throw new Error(`A célula ${address} contém uma fórmula. Cole os resultados como valores antes de importar.`);
      const type = attribute(cell[1], "t");
      const raw = xmlText(elements(body, "v")[0]?.[2] || "");
      let value = "";
      if (type === "s") {
        const stringIndex = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(stringIndex) || stringIndex >= sharedStrings.length) throw new Error(`A célula ${address} possui uma referência de texto inválida.`);
        value = sharedStrings[stringIndex];
      } else if (type === "inlineStr") value = plainText(body);
      else if (type === "e") throw new Error(`A célula ${address} contém um erro do Excel. Corrija antes de importar.`);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else value = type === "str" ? raw : expandNumericIdentifier(raw);
      if (value.length > RECEIVABLES_LIMITS.cellLength) throw new Error(`A célula ${address} excede o tamanho permitido.`);
      cells[index] = value;
    }
    if (!cells.some(value => value?.trim())) continue;
    count++;
    if (count === 1) headerWidth = cells.length;
    if (count > RECEIVABLES_LIMITS.rows + 1) throw new Error(`A planilha aceita até ${RECEIVABLES_LIMITS.rows.toLocaleString("pt-BR")} linhas.`);
    yield { cells: Array.from({ length: Math.max(headerWidth, cells.length) }, (_, index) => cells[index] || ""), line };
  }
}

/** Reads OOXML values only: no formulas, macros, links, scripts, or embedded resources are executed. */
export function parseReceivablesXlsx(bytes: Uint8Array): ReceivablesParsedFile & { sheetName: string } {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("O arquivo não é uma planilha XLSX válida. Salve como Pasta de Trabalho do Excel (.xlsx).");
  let declaredBytes = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: entry => {
      if (!/^(?:xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(entry.name)) return false;
      declaredBytes += entry.originalSize;
      if (entry.originalSize > MAX_XML_BYTES || declaredBytes > MAX_UNZIPPED_BYTES) throw new Error("A planilha descompactada é muito grande. Exporte apenas as colunas do modelo em CSV.");
      return true;
    } });
  } catch (cause) {
    if (cause instanceof Error && /muito grande/.test(cause.message)) throw cause;
    throw new Error("Não foi possível ler a planilha. Verifique se o XLSX está íntegro e não possui senha.");
  }
  if (Object.values(files).reduce((sum, entry) => sum + entry.byteLength, 0) > MAX_UNZIPPED_BYTES) throw new Error("A planilha descompactada é muito grande. Exporte a seleção em CSV.");
  const workbook = readXml(files, "xl/workbook.xml"), relationships = readXml(files, "xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>();
  for (const rel of elements(relationships, "Relationship")) {
    if (attribute(rel[1], "TargetMode").toLowerCase() === "external") continue;
    const rawTarget = attribute(rel[1], "Target");
    const target = rawTarget.startsWith("/") ? rawTarget.slice(1) : `xl/${rawTarget.replace(/^\.\//, "")}`;
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(target)) continue;
    targets.set(attribute(rel[1], "Id"), target);
  }
  const sharedStrings = files["xl/sharedStrings.xml"] ? elements(readXml(files, "xl/sharedStrings.xml"), "si").map(item => plainText(item[2] || "")) : [];
  if (sharedStrings.length > RECEIVABLES_LIMITS.rows * 4) throw new Error("A planilha contém textos demais. Exporte apenas a lista de notas.");
  const sheets = elements(workbook, "sheet");
  if (!sheets.length) throw new Error("A planilha não possui uma aba de dados.");
  let firstError: Error | null = null;
  for (const sheet of sheets.slice(0, 20)) {
    const target = targets.get(attribute(sheet[1], "r:id"));
    if (!target) continue;
    try {
      const result = parseReceivablesRows(sheetRows(readXml(files, target), sharedStrings), "selection", "XLSX");
      return { ...result, sheetName: attribute(sheet[1], "name") };
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Não foi possível ler a aba.");
      if (!firstError) firstError = error;
      // An empty/cover worksheet may precede the data. Structural errors in a data sheet remain fatal.
      if (!/está vazio|Faltam colunas obrigatórias|cabeçalho vazio|apenas cabeçalho/.test(error.message)) throw error;
    }
  }
  throw firstError || new Error("Nenhuma aba contém NOME_FANTASIA e NOTAFISCAL. Use o modelo de seleção.");
}

export async function parseReceivablesBuffer(buffer: ArrayBuffer, fileName: string, kind: ReceivablesImportKind): Promise<ReceivablesReadFile> {
  if (!buffer.byteLength || buffer.byteLength > RECEIVABLES_LIMITS.fileBytes) throw new Error("Selecione um arquivo de até 50 MB.");
  const xlsx = /\.xlsx$/i.test(fileName);
  if (kind === "base" && !/\.csv$/i.test(fileName)) throw new Error("A base de recebíveis deve ser um CSV exportado do ERP.");
  if (kind === "selection" && !/\.(?:csv|xlsx)$/i.test(fileName)) throw new Error("Selecione a lista de notas em CSV ou XLSX.");
  let parsed: ReceivablesParsedFile & { sheetName?: string };
  if (xlsx) parsed = parseReceivablesXlsx(new Uint8Array(buffer));
  else {
    let text: string, encoding: "UTF-8" | "Windows-1252" = "UTF-8";
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch { text = new TextDecoder("windows-1252").decode(buffer); encoding = "Windows-1252"; }
    parsed = parseReceivablesCsv(text, kind, encoding);
  }
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const chunkSizes = parsed.errorCount ? [] : createReceivablesChunks(parsed.records, kind).map(chunk => chunk.length);
  return { ...parsed, chunkSizes, fileName, fileSize: buffer.byteLength, fileHash: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("") };
}

