import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { strToU8, zip, type AsyncZippable } from "fflate";
import type { ReceivableTitle, ReceivablesContext, ReceivablesFilters, ReceivablesMatrix, ReceivablesSummary } from "./receivables-types";

export interface ReceivablesReport {
  view: "matrix" | "titles";
  monthLabel: string;
  context: ReceivablesContext;
  filters: ReceivablesFilters;
  filterLabels: string[];
  summary?: ReceivablesSummary;
  matrix?: ReceivablesMatrix;
  titles?: ReceivableTitle[];
  totalCents: number;
  titleCount: number;
}
type ExportProgress = { signal?: AbortSignal; onProgress?: (label: string) => void };
const brl = (value: number) => (value / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (value?: string) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : value || "—";
const statusLabel = (value: ReceivableTitle["status"]) => ({ overdue: "Vencido", today: "Vence hoje", future: "A vencer", closed: "Sem saldo", canceled: "Cancelado" })[value || "future"];
const scopeLabel = (report: ReceivablesReport) => report.filters.scope === "all" ? "Base completa" : report.filters.scope === "unselected" ? "Fora da carteira simples" : "Carteira simples";
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function assertMoney(value: number) { if (!Number.isSafeInteger(value)) throw new Error("O relatório contém um valor fora da precisão permitida."); }
export function validateReceivablesReport(report: ReceivablesReport) {
  assertMoney(report.totalCents);
  if (!report.context.base) throw new Error("Importe a base antes de exportar o relatório.");
  if (report.view === "matrix") {
    if (!report.matrix || report.matrix.rows.length !== report.matrix.groupCount) throw new Error("A matriz está incompleta. Atualize os dados e tente novamente.");
    const sums = report.matrix.weeks.map(() => 0);
    const groups = new Set<string>();
    let total = 0;
    for (const row of report.matrix.rows) {
      if (groups.has(row.groupKey)) throw new Error("Um grupo se repetiu na exportação. Atualize a consulta.");
      groups.add(row.groupKey);
      if (row.weeks.length !== sums.length) throw new Error("As semanas do relatório estão inconsistentes.");
      row.weeks.forEach((amount, index) => { assertMoney(amount); sums[index] += amount; });
      if (row.weeks.reduce((a, b) => a + b, 0) !== row.totalCents) throw new Error("Os valores do grupo não conciliam com as semanas.");
      total += row.totalCents;
    }
    if (total !== report.totalCents || sums.some((amount, index) => amount !== report.matrix!.totals[index])) throw new Error("Os totais do relatório não conciliam. Atualize os dados e tente novamente.");
  } else {
    if (!report.titles || report.titles.length !== report.titleCount) throw new Error("A lista de títulos está incompleta. Tente exportar novamente.");
    let total = 0;
    const keys = new Set<string>();
    for (const row of report.titles) {
      assertMoney(row.balanceCents);
      if (keys.has(row.titleKey)) throw new Error("Uma parcela se repetiu na exportação. Atualize a consulta.");
      keys.add(row.titleKey); total += row.canceled ? 0 : row.balanceCents;
    }
    if (total !== report.totalCents) throw new Error("O saldo exportado não concilia com a consulta. Atualize os dados.");
  }
}

type Cell = string | number | { money: number };
function xml(value: unknown) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function column(index: number) { let out = ""; for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + (n - 1) % 26) + out; return out; }
function cellXml(value: Cell, row: number, col: number, header: boolean) {
  const ref = `${column(col)}${row}`;
  if (typeof value === "number") return `<c r="${ref}" s="${header ? 1 : 0}"><v>${value}</v></c>`;
  if (typeof value === "object") { assertMoney(value.money); return `<c r="${ref}" s="2"><v>${(value.money / 100).toFixed(2)}</v></c>`; }
  // Inline strings cannot become formulas, including values beginning with =, +, - or @.
  return `<c r="${ref}" s="${header ? 1 : 0}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
}
async function worksheet(rows: Cell[][], widths: number[], headerRow: number, progress: ExportProgress) {
  const chunks: string[] = [];
  for (let start = 0; start < rows.length; start += 500) {
    progress.signal?.throwIfAborted();
    chunks.push(rows.slice(start, start + 500).map((values, i) => `<row r="${start + i + 1}">${values.map((v, c) => cellXml(v, start + i + 1, c, start + i + 1 === headerRow)).join("")}</row>`).join(""));
    if (start) await tick();
  }
  const end = `${column(widths.length - 1)}${Math.max(rows.length, 1)}`;
  const frozen = headerRow > 0 ? `<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  const filter = headerRow > 0 && rows.length > headerRow ? `<autoFilter ref="A${headerRow}:${end}"/>` : "";
  return strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${end}"/><sheetViews><sheetView workbookViewId="0">${frozen}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="19"/><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${chunks.join("")}</sheetData>${filter}<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`);
}

/** Native XLSX with typed monetary cells and escaped inline strings; no formulas or macros. */
export async function createReceivablesWorkbook(report: ReceivablesReport, progress: ExportProgress = {}): Promise<Uint8Array> {
  validateReceivablesReport(report);
  const base = report.context.base!, selection = report.context.selection;
  const summary: Cell[][] = [
    ["PLN · Contas a receber", "Posição consultada"],
    ["Visão", scopeLabel(report)], ["Período", report.view === "matrix" ? report.monthLabel : report.filters.month || "Todos os vencimentos"],
    ["Data de referência", date(report.filters.asOfDate || report.context.today)],
    ["Base", base.fileName], ["Data da base", date(base.asOfDate)], ["Versão da base", base.id],
    ["Lista de notas", selection?.fileName || "Nenhuma seleção"], ["Data da seleção", date(selection?.asOfDate)], ["Versão da seleção", selection?.id || "none"],
    ["Filtros", report.filterLabels.join(" · ") || "Sem filtros adicionais"],
    ["Títulos na consulta", report.titleCount], ["Saldo da consulta", { money: report.totalCents }],
    ["Critério de data", "Prorrogação válida, quando informada; caso contrário, vencimento original."],
    ["Agrupamento", "Grupo econômico; na ausência, razão social por cliente."],
    ["Seleção", "Uma nota ou parcela fora da seleção não é automaticamente considerada paga ou antecipada."],
    ["Cancelados", "O saldo de origem é preservado nos títulos, mas títulos cancelados não entram no saldo considerado nem nos totais."],
  ];
  if (report.summary) summary.push(["Saldo vencido (todos os meses dos filtros)", { money: report.summary.overdueCents }], ["A receber no restante do mês", { money: report.summary.monthRemainingCents }], ["A receber no restante da semana atual", { money: report.summary.weekRemainingCents }]);
  const sheets: { name: string; rows: Cell[][]; widths: number[]; header: number }[] = [{ name: "Resumo", rows: summary, widths: [49, 100], header: 1 }];
  if (report.view === "matrix") {
    const matrix = report.matrix!;
    const rows: Cell[][] = [["PLN · Previsão mensal", report.monthLabel], ["Base", `${base.fileName} · ${date(base.asOfDate)}`], ["Seleção", selection?.fileName || "Nenhuma seleção"], ["Filtros", report.filterLabels.join(" · ") || "Sem filtros adicionais"], ["Grupo econômico / razão social", ...matrix.weeks.map(week => `${date(week.from)} a ${date(week.to)}`), "Total do mês"]];
    rows.push(...matrix.rows.map(row => [row.group, ...row.weeks.map(money => ({ money })), { money: row.totalCents }]));
    rows.push(["TOTAL", ...matrix.totals.map(money => ({ money })), { money: matrix.totalCents }]);
    sheets.push({ name: "Previsão mensal", rows, widths: [48, ...matrix.weeks.map(() => 26), 24], header: 5 });
  } else {
    const rows: Cell[][] = [["PLN · Títulos a receber", scopeLabel(report)], ["Base", `${base.fileName} · ${date(base.asOfDate)}`], ["Seleção", selection?.fileName || "Nenhuma seleção"], ["Filtros", report.filterLabels.join(" · ") || "Sem filtros adicionais"], ["Empresa (fantasia)", "Código da empresa", "NF", "Duplicata", "Tipo de título", "CNPJ/CPF do cliente", "Razão social", "Grupo / razão social", "Agrupamento por cliente", "Emissão", "Vencimento original", "Prorrogação", "Vencimento considerado", "Valor original", "Saldo na origem", "Situação", "Na carteira simples", "Portador", "Posição", "Pedido", "Pedido do cliente", "Representante", "Cancelamento", "Saldo considerado"]];
    for (let offset = 0; offset < report.titles!.length; offset += 500) {
      progress.signal?.throwIfAborted();
      for (const title of report.titles!.slice(offset, offset + 500)) rows.push([title.companyAlias, title.companyCode, title.note, title.duplicata, title.titleType, title.clientDocument, title.clientName, title.economicGroup, title.groupIsClient ? "Sim" : "Não", date(title.issuedOn), date(title.dueOn), date(title.extendedDueOn), date(title.effectiveDueOn), { money: title.originalCents }, { money: title.balanceCents }, statusLabel(title.status), title.selected ? "Sim" : "Não", title.carrier, title.position, title.order, title.customerOrder, title.representative, title.cancellationReason || title.cancellationCode, { money: title.canceled ? 0 : title.balanceCents }]);
      await tick();
    }
    sheets.push({ name: "Títulos", rows, widths: [23, 19, 16, 23, 33, 24, 46, 40, 24, 17, 22, 18, 24, 21, 21, 18, 24, 28, 28, 21, 24, 32, 30, 23], header: 5 });
  }
  const files: AsyncZippable = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((sheet, i) => `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00;[Red]-&quot;R$&quot; #,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/><color rgb="FF25292F"/></font><font><b/><sz val="11"/><name val="Calibri"/><color rgb="FF25292F"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F3F5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
  };
  for (let i = 0; i < sheets.length; i++) {
    progress.onProgress?.(`Preparando Excel: ${sheets[i].name}…`);
    files[`xl/worksheets/sheet${i + 1}.xml`] = await worksheet(sheets[i].rows, sheets[i].widths, sheets[i].header, progress);
  }
  progress.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let terminate: (() => void) | undefined;
    const cancel = () => { terminate?.(); reject(progress.signal?.reason || new DOMException("Exportação cancelada.", "AbortError")); };
    progress.signal?.addEventListener("abort", cancel, { once: true });
    terminate = zip(files, { level: 6 }, (error, bytes) => { progress.signal?.removeEventListener("abort", cancel); if (progress.signal?.aborted) cancel(); else if (error) reject(error); else resolve(bytes); });
  });
}

/** Searchable, paginated vector PDF. It never depends on a browser print dialog. */
export async function createReceivablesPdf(report: ReceivablesReport, assets: { regular: Uint8Array; bold: Uint8Array; logo?: Uint8Array } & ExportProgress): Promise<Uint8Array> {
  validateReceivablesReport(report);
  const document = await PDFDocument.create(); document.registerFontkit(fontkit);
  const [regular, bold] = await Promise.all([document.embedFont(assets.regular, { subset: false }), document.embedFont(assets.bold, { subset: false })]);
  const logo = assets.logo ? await document.embedPng(assets.logo) : null;
  const width = PageSizes.A4[1], height = PageSizes.A4[0], margin = 36, contentWidth = width - margin * 2, bottom = height - 47;
  const ink = rgb(.145, .16, .185), muted = rgb(.39, .43, .49), rule = rgb(.87, .89, .91), fill = rgb(.965, .97, .98);
  const regularChars = new Set(regular.getCharacterSet()), boldChars = new Set(bold.getCharacterSet());
  function safe(value: string, font: PDFFont) {
    const set = font === bold ? boldChars : regularChars;
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").split("").map(char => /\s/u.test(char) || set.has(char.codePointAt(0)!) ? char : "?").join("");
  }
  function wrap(value: string, maxWidth: number, size: number, font = regular) {
    const lines: string[] = []; let line = "";
    for (const word of safe(value, font).split(/\s+/u).filter(Boolean)) {
      if (font.widthOfTextAtSize(line ? `${line} ${word}` : word, size) <= maxWidth) { line = line ? `${line} ${word}` : word; continue; }
      if (line) { lines.push(line); line = ""; }
      for (const char of word) {
        if (line && font.widthOfTextAtSize(line + char, size) > maxWidth) { lines.push(line); line = ""; }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  }
  let page: PDFPage, y = 0;
  function text(value: string, x: number, top: number, size = 8.5, heavy = false, color = ink, alignWidth?: number) {
    const font = heavy ? bold : regular, clean = safe(value, font);
    page.drawText(clean, { x: alignWidth ? x + alignWidth - font.widthOfTextAtSize(clean, size) : x, y: height - top - size, size, font, color });
  }
  function line(top: number) { page.drawLine({ start: { x: margin, y: height - top }, end: { x: width - margin, y: height - top }, color: rule, thickness: .5 }); }
  const headerLabels = report.view === "matrix" ? ["Grupo econômico / razão social", ...report.matrix!.weeks.map(week => `${date(week.from).slice(0, 5)} a ${date(week.to).slice(0, 5)}`), "Total (R$)"] : ["Empresa", "NF", "Duplicata", "Cliente / grupo", "Vencimento", "Tipo", "Situação", "Seleção", "Saldo (R$)"];
  const widths = report.view === "matrix" ? [215, ...Array.from({ length: report.matrix!.weeks.length + 1 }, () => (contentWidth - 215) / (report.matrix!.weeks.length + 1))] : [60, 48, 80, 176, 68, 92, 78, 70, contentWidth - 672];
  function newPage() {
    assets.signal?.throwIfAborted();
    page = document.addPage([width, height]);
    if (logo) { const ratio = Math.min(100 / logo.width, 35 / logo.height); page.drawImage(logo, { x: margin, y: height - 39 - logo.height * ratio, width: logo.width * ratio, height: logo.height * ratio }); }
    else text("PLN", margin, 33, 24, true);
    text("Contas a receber", margin + 127, 32, 17, true);
    text(`${scopeLabel(report)} · ${report.view === "matrix" || report.filters.month ? report.monthLabel : "Todos os vencimentos"}`, margin + 127, 57, 9, false, muted);
    text(`Posição ${date(report.filters.asOfDate || report.context.today)}`, width - margin - 150, 39, 8.5, false, muted, 150);
    y = 87; line(y); y += 11;
    const metadata = [`Base: ${report.context.base!.fileName} (${date(report.context.base!.asOfDate)}) · Seleção: ${report.context.selection ? `${report.context.selection.fileName} (${date(report.context.selection.asOfDate)})` : "Nenhuma"}`, ...report.filterLabels.length ? [`Filtros: ${report.filterLabels.join(" · ")}`] : []];
    for (const value of metadata) for (const row of wrap(value, contentWidth, 7.8)) { text(row, margin, y, 7.8, false, muted); y += 11; }
    y += 7;
    text(`${report.titleCount.toLocaleString("pt-BR")} títulos na consulta`, margin, y, 8.5, false, muted);
    text(`Saldo: R$ ${brl(report.totalCents)}`, width - margin - 230, y - 1, 10.5, true, ink, 230); y += 25;
    page.drawRectangle({ x: margin, y: height - y - 26, width: contentWidth, height: 26, color: fill });
    let x = margin;
    headerLabels.forEach((label, index) => { text(label, x + 6, y + 8, 7.7, true, muted, index === widths.length - 1 ? widths[index] - 12 : undefined); x += widths[index]; });
    y += 26;
  }
  newPage();
  async function row(values: string[], numericFrom: number, heavy = false) {
    const wrapped = values.map((value, i) => wrap(value, widths[i] - 12, heavy ? 8.5 : 8.1, heavy ? bold : regular));
    const rowHeight = Math.max(29, Math.max(...wrapped.map(lines => lines.length)) * 11 + 15);
    if (rowHeight > bottom - 230) throw new Error("Uma descrição é longa demais para o relatório PDF. Use Excel para preservar o conteúdo completo.");
    if (y + rowHeight > bottom) { newPage(); await tick(); }
    if (heavy) page.drawRectangle({ x: margin, y: height - y - rowHeight, width: contentWidth, height: rowHeight, color: fill });
    let x = margin;
    wrapped.forEach((lines, i) => { lines.forEach((value, n) => text(value, x + 6, y + 8 + n * 11, heavy ? 8.5 : 8.1, heavy, ink, i >= numericFrom ? widths[i] - 12 : undefined)); x += widths[i]; });
    y += rowHeight; line(y);
  }
  if (report.view === "matrix") {
    for (const [index, group] of report.matrix!.rows.entries()) {
      assets.signal?.throwIfAborted();
      await row([group.group, ...group.weeks.map(brl), brl(group.totalCents)], 1);
      if (index % 50 === 0) { assets.onProgress?.(`Preparando PDF: ${index + 1} de ${report.matrix!.rows.length} grupos…`); await tick(); }
    }
    await row(["Total do mês", ...report.matrix!.totals.map(brl), brl(report.totalCents)], 1, true);
  } else {
    for (const [index, title] of report.titles!.entries()) {
      assets.signal?.throwIfAborted();
      await row([title.companyAlias, title.note, title.duplicata, title.groupIsClient || title.economicGroup === title.clientName ? title.clientName : `${title.clientName} · ${title.economicGroup}`, date(title.effectiveDueOn), title.titleType, statusLabel(title.status), title.selected ? "Na carteira" : "Fora", brl(title.canceled ? 0 : title.balanceCents)], 8);
      if (index % 100 === 0) { assets.onProgress?.(`Preparando PDF: ${index + 1} de ${report.titleCount} títulos…`); await tick(); }
    }
    await row(["Total", "", "", "", "", "", "", "", brl(report.totalCents)], 8, true);
  }
  document.getPages().forEach((current, index, pages) => {
    page = current; line(height - 34);
    text("PLN Confecções Ltda. · Valores conforme a base e a seleção consultadas. Cancelados fora dos totais.", margin, height - 25, 7, false, muted);
    text(`${index + 1} / ${pages.length}`, width - margin - 50, height - 25, 7, false, muted, 50);
  });
  document.setTitle(`PLN · Contas a receber · ${report.monthLabel}`); document.setAuthor("PLN Confecções Ltda."); document.setLanguage("pt-BR");
  assets.onProgress?.("Finalizando PDF…"); assets.signal?.throwIfAborted();
  const bytes = await document.save({ objectsPerTick: 30 }); assets.signal?.throwIfAborted(); return bytes;
}
