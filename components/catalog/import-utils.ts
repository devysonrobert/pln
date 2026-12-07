import type { PhotoView, Product, ProductInput } from "@/lib/catalog-types";
import { CSV_IMPORT_MAX_ROWS, PRODUCT_IMPORT_FIELD_LIMITS, PRODUCT_IMPORT_FIELD_LABELS } from "@/lib/catalog-import-limits";

/** Preserve suffixes such as @ and #: they can distinguish real references. */
export function parseReferenceList(text: string): string[] {
  return Array.from(
    new Set(
      text
        .replace(/^\uFEFF/, "")
        .split(/[\s,;]+/u)
        .map((value) => value.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function guessPhoto(filename: string): { reference: string; view: PhotoView } {
  const basename = filename.split(/[\\/]/).pop() ?? filename;
  const stem = basename.replace(/\.[^.]+$/, "");
  const referenceMatch = stem.match(
    /(?:^|[^a-z0-9])([a-z]{1,6}\d{2,10}[@#]?)(?=$|[^a-z0-9@#])/i,
  );
  const label = normalizeLabel(stem);
  let view: PhotoView = "outro";

  if (/(?:^|[^a-z])(?:frente|frontal|front)(?:$|[^a-z])/.test(label)) {
    view = "frente";
  } else if (/(?:^|[^a-z])(?:costas|costa|verso|back)(?:$|[^a-z])/.test(label)) {
    view = "costas";
  } else if (/(?:^|[^a-z])(?:lateral|lado|side)(?:$|[^a-z])/.test(label)) {
    view = "lateral";
  } else if (/(?:^|[^a-z])(?:detalhe|detalhes|detail|details|zoom)(?:$|[^a-z])/.test(label)) {
    view = "detalhe";
  }

  return { reference: referenceMatch?.[1].toUpperCase() ?? "", view };
}

type CsvRecord = { cells: string[]; line: number };

function guessDelimiter(text: string): string {
  const counts: Record<string, number> = { ";": 0, ",": 0, "\t": 0 };
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && (char === "\n" || char === "\r")) {
      if (Object.values(counts).some((count) => count > 0)) break;
    } else if (!quoted && Object.prototype.hasOwnProperty.call(counts, char)) {
      counts[char] += 1;
    }
  }
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

function readCsv(text: string, delimiter: string): { records: CsvRecord[]; error?: string } {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;

  const finishRecord = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== "")) {
      records.push({ cells, line: recordLine });
    }
    cells = [];
    cell = "";
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (quoted) {
        quoted = false;
      } else if (cell.trim() === "") {
        cell = "";
        quoted = true;
      } else {
        cell += char;
      }
    } else if (char === delimiter && !quoted) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      if (quoted) cell += "\n";
      else finishRecord();
      line += 1;
      if (!quoted) recordLine = line;
    } else {
      cell += char;
    }
  }

  if (quoted) {
    return { records: [], error: `A partir da linha ${recordLine}, há um campo com aspas sem fechamento. Revise o CSV.` };
  }
  if (cell !== "" || cells.length > 0) finishRecord();
  return { records };
}

const columnAliases: Record<string, keyof ProductInput> = {
  referencia: "reference",
  ref: "reference",
  reference: "reference",
  codigo: "reference",
  codigoreferencia: "reference",
  descricao: "name",
  nome: "name",
  name: "name",
  produto: "name",
  categoria: "category",
  category: "category",
  tecido: "fabric",
  fabric: "fabric",
  cores: "colors",
  cor: "colors",
  colors: "colors",
  tamanhos: "sizes",
  tamanho: "sizes",
  grade: "sizes",
  sizes: "sizes",
  colecao: "collection",
  collection: "collection",
  observacoes: "notes",
  observacao: "notes",
  obs: "notes",
  notes: "notes",
};

/** Parse a header-based CSV; omitted columns remain omitted in update payloads. */
export function parseProductCsv(text: string): { products: ProductInput[]; errors: string[] } {
  const source = text.replace(/^\uFEFF/, "");
  const parsed = readCsv(source, guessDelimiter(source));
  if (parsed.error) return { products: [], errors: [parsed.error] };
  if (parsed.records.length === 0) return { products: [], errors: ["O arquivo CSV está vazio."] };

  const [header, ...records] = parsed.records;
  const columns = header.cells.map((value) =>
    columnAliases[normalizeLabel(value).replace(/[\s_.-]+/g, "")],
  );
  if (!columns.includes("reference")) {
    return { products: [], errors: ["O cabeçalho precisa incluir a coluna Referência, Ref ou Reference."] };
  }
  const recognized = columns.filter(Boolean);
  if (new Set(recognized).size !== recognized.length) {
    return { products: [], errors: ["Há colunas repetidas para o mesmo campo. Mantenha apenas uma coluna de referência e uma de cada informação."] };
  }

  const products: ProductInput[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  if (records.length > CSV_IMPORT_MAX_ROWS) {
    errors.push(`O arquivo tem ${records.length.toLocaleString("pt-BR")} linhas de dados. Apenas as primeiras ${CSV_IMPORT_MAX_ROWS.toLocaleString("pt-BR")} serão consideradas; importe as demais em outro lote.`);
  }

  for (const record of records.slice(0, CSV_IMPORT_MAX_ROWS)) {
    if (record.cells.length > header.cells.length) {
      errors.push(`Linha ${record.line}: há mais campos que no cabeçalho. Confira o separador e as aspas; linha ignorada.`);
      continue;
    }
    const product: ProductInput = { reference: "" };
    columns.forEach((column, index) => {
      if (column && index < record.cells.length) {
        product[column] = record.cells[index].trim();
      }
    });
    product.reference = product.reference.toUpperCase();
    if (!product.reference) {
      errors.push(`Linha ${record.line}: referência não informada; linha ignorada.`);
      continue;
    }
    let invalid = false;
    for (const [field, value] of Object.entries(product) as Array<[keyof ProductInput, string]>) {
      if (value.length > PRODUCT_IMPORT_FIELD_LIMITS[field]) {
        errors.push(`Linha ${record.line}: o campo ${PRODUCT_IMPORT_FIELD_LABELS[field]} aceita até ${PRODUCT_IMPORT_FIELD_LIMITS[field]} caracteres; linha ignorada.`);
        invalid = true;
        break;
      }
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value) || (field === "reference" && /[\r\n\t]/.test(value))) {
        errors.push(`Linha ${record.line}: o campo ${PRODUCT_IMPORT_FIELD_LABELS[field]} contém caracteres inválidos; linha ignorada.`);
        invalid = true;
        break;
      }
    }
    if (invalid) continue;
    if (seen.has(product.reference)) {
      errors.push(`Linha ${record.line}: ${product.reference} está repetida. A primeira ocorrência foi mantida.`);
      continue;
    }
    seen.add(product.reference);
    products.push(product);
  }

  if (records.length === 0) errors.push("O CSV contém apenas o cabeçalho. Preencha as referências antes de importar.");
  return { products, errors };
}

const exportColumns: Array<{ heading: string; key: keyof ProductInput }> = [
  { heading: "Referência", key: "reference" },
  { heading: "Descrição", key: "name" },
  { heading: "Categoria", key: "category" },
  { heading: "Tecido", key: "fabric" },
  { heading: "Cores", key: "colors" },
  { heading: "Tamanhos", key: "sizes" },
  { heading: "Coleção", key: "collection" },
  { heading: "Observações", key: "notes" },
];

function quoteCsv(value: string): string {
  // Quoting alone does not neutralize formulas in spreadsheet applications.
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function productsToCsv(products: Product[]): string {
  const rows = [
    exportColumns.map((column) => quoteCsv(column.heading)).join(";"),
    ...products.map((product) =>
      exportColumns.map((column) => quoteCsv(product[column.key] ?? "")).join(";"),
    ),
  ];
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function templateCsv(): string {
  return `\uFEFF${exportColumns.map((column) => quoteCsv(column.heading)).join(";")}\r\n`;
}
