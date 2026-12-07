import { normalizeColorHex, normalizeColorSearch, normalizePantone } from "./color-model";
import type { ColorImportPreview, ColorImportRow, ColorRecord } from "./color-types";

const HEADERS = ["CorID", "VersaoAmostraID", "Colecao", "Tecido", "NomeCor", "CodigoInterno", "Pantone", "HEX", "OrigemAmostra", "ObservacoesInternas"];
export function colorCsvTemplate(): string {
  return "\uFEFF" + HEADERS.join(";") + "\r\n;;;;;;;;;\r\n";
}
function csvCell(value: unknown): string {
  // Exported data is explicitly text; preserve values across our own reimport.
  const original = String(value ?? "");
  const safe = /^['=+\-@\t\r]/u.test(original) ? "'" + original : original;
  return /[;"\r\n]/u.test(safe) ? '"' + safe.replace(/"/gu, '""') + '"' : safe;
}
export function colorsToCsv(colors: ColorRecord[]): string {
  return "\uFEFF" + [HEADERS.join(";"), ...colors.map(color => [color.id, color.revision, color.collection, "", color.name, color.internalCode, color.pantone, color.hex ?? "", color.origin, color.notes].map(csvCell).join(";"))].join("\r\n");
}
function tokenize(text: string, separator: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') { if (quoted && text[i + 1] === '"') { field += '"'; i++; } else if (quoted || !field) quoted = !quoted; else field += char; }
    else if (!quoted && char === separator) { row.push(field); field = ""; }
    else if (!quoted && (char === "\n" || char === "\r")) { if (char === "\r" && text[i + 1] === "\n") i++; row.push(field); if (row.some(cell => cell.trim())) rows.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw new Error("O CSV contém aspas não fechadas.");
  row.push(field); if (row.some(cell => cell.trim())) rows.push(row);
  return rows;
}
export function parseColorCsv(input: string): ColorImportPreview {
  const text = input.replace(/^\uFEFF/u, "");
  if (text.length > 5_000_000) return { rows: [], errors: [{ row: 1, message: "O arquivo de cores aceita até 5 MB." }], warnings: [] };
  const first = text.split(/\r?\n/u)[0] ?? "";
  const separator = first.includes(";") ? ";" : first.includes("\t") ? "\t" : ",";
  let data: string[][];
  try { data = tokenize(text, separator); } catch (error) { return { rows: [], errors: [{ row: 1, message: error instanceof Error ? error.message : "CSV inválido." }], warnings: [] }; }
  if (!data.length) return { rows: [], errors: [{ row: 1, message: "O arquivo está vazio." }], warnings: [] };
  const header = data[0].map(value => normalizeColorSearch(value).replace(/[ _-]/gu, ""));
  const keys: Record<string, keyof ColorImportRow> = { corid: "colorId", versaoamostraid: "sampleRevision", colecao: "collection", tecido: "fabric", nomecor: "name", nome: "name", cor: "name", codigointerno: "internalCode", pantone: "pantone", hex: "hex", origemamostra: "origin", observacoesinternas: "notes" };
  if (!header.some(value => keys[value] === "name")) return { rows: [], errors: [{ row: 1, message: "Inclua a coluna NomeCor." }], warnings: [] };
  const seen = new Set<string>();
  for (const name of header) if (keys[name]) { if (seen.has(keys[name])) return { rows: [], errors: [{ row: 1, message: "Há colunas repetidas no cabeçalho." }], warnings: [] }; seen.add(keys[name]); }
  if (data.length - 1 > 1000) return { rows: [], errors: [{ row: 1, message: "Importe até 1.000 linhas de cores por lote." }], warnings: [] };
  const rows: ColorImportRow[] = []; const errors: ColorImportPreview["errors"] = [];
  data.slice(1).forEach((cells, index) => {
    const rowNumber = index + 2;
    try {
      if (cells.length > header.length) throw new Error("Há mais valores que colunas nesta linha.");
      const values: Record<string, string> = {};
      header.forEach((name, i) => { if (keys[name]) { let value = (cells[i] ?? "").trim(); if (/^'['=+\-@\t\r]/u.test(value)) value = value.slice(1); values[keys[name]] = value; } });
      if (!values.name) throw new Error("Informe o nome da cor.");
      const revision = values.sampleRevision ? Number(values.sampleRevision) : null;
      if (revision !== null && (!Number.isSafeInteger(revision) || revision < 1)) throw new Error("VersaoAmostraID deve ser um inteiro positivo.");
      if (values.colorId && revision === null) throw new Error("Inclua VersaoAmostraID para atualizar uma cor existente.");
      rows.push({ row: rowNumber, colorId: values.colorId || "", sampleRevision: revision, collection: values.collection || "", fabric: values.fabric || "", name: values.name, internalCode: values.internalCode || "", pantone: normalizePantone(values.pantone || ""), hex: normalizeColorHex(values.hex), origin: values.origin || "CSV fornecido pela PLN; amostra digital.", notes: values.notes || "" });
    } catch (error) { errors.push({ row: rowNumber, message: error instanceof Error ? error.message : "Linha inválida." }); }
  });
  return { rows, errors, warnings: rows.some(row => !row.pantone) ? ["Cores sem Pantone serão preservadas sem código."] : [] };
}
