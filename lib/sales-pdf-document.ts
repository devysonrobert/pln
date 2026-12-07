import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { salesStatusLabel, type SalesDocument, type SalesLine } from "./sales-types";
import { calculateLineTotal, calculateSalesTotals, formatBRL } from "./sales-money";

export type SalesPdfOptions = {
  regularFont: Uint8Array;
  boldFont: Uint8Array;
  logo?: Uint8Array;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  yieldControl?: () => Promise<void>;
};

const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4;
const MARGIN = 40;
const WIDTH = PAGE_WIDTH - MARGIN * 2;
const BOTTOM = 57;
const INK = rgb(32 / 255, 36 / 255, 43 / 255);
const MUTED = rgb(103 / 255, 113 / 255, 126 / 255);
const LINE = rgb(229 / 255, 231 / 255, 235 / 255);
const PAPER = rgb(246 / 255, 247 / 255, 249 / 255);
const ACCENT = rgb(182 / 255, 134 / 255, 44 / 255);

export function salesLineTotal(line: Pick<SalesLine, "quantity" | "unitPriceCents">): number | null {
  return calculateLineTotal(line.quantity, line.unitPriceCents);
}

export function salesDate(value: string): string {
  if (!value) return "Não informada";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00-03:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? "Não informada" : date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function wrap(value: string, font: PDFFont, size: number, width: number): string[] {
  const result: string[] = [];
  for (const paragraph of String(value || "").replace(/\r\n?/g, "\n").replace(/\t/g, " ").split("\n")) {
    const words = paragraph.trim().split(/\s+/u).filter(Boolean);
    if (!words.length) { result.push(""); continue; }
    let line = "";
    for (const word of words) {
      if (font.widthOfTextAtSize(line ? `${line} ${word}` : word, size) <= width) { line = line ? `${line} ${word}` : word; continue; }
      if (line) { result.push(line); line = ""; }
      if (font.widthOfTextAtSize(word, size) <= width) { line = word; continue; }
      for (const character of Array.from(word)) {
        if (line && font.widthOfTextAtSize(line + character, size) > width) { result.push(line); line = ""; }
        line += character;
      }
    }
    if (line) result.push(line);
  }
  return result;
}

function drawTextLines(page: PDFPage, lines: string[], x: number, top: number, font: PDFFont, size: number, leading: number, color = INK) {
  lines.forEach((line, index) => { if (line) page.drawText(line, { x, y: top - size - index * leading, size, font, color }); });
}

/** A commercial snapshot, independent of the photo catalog and current master data. */
export async function buildSalesPdf(document: SalesDocument, lines: readonly SalesLine[], options: SalesPdfOptions): Promise<Uint8Array> {
  if (!lines.length || lines.length > 10_200) throw new Error("O documento precisa conter entre 1 e 10.200 linhas comerciais.");
  const totals = calculateSalesTotals(lines, document.discountBps, document.shippingCents);
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
    if (totals[key] !== document.totals[key]) throw new Error("Os totais do documento mudaram. Atualize a proposta ou o pedido e exporte novamente.");
  }
  const checkAbort = () => options.signal?.throwIfAborted();
  const yieldControl = async () => { checkAbort(); await options.yieldControl?.(); checkAbort(); };
  checkAbort();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(options.regularFont, { subset: false });
  const bold = await pdf.embedFont(options.boldFont, { subset: false });
  const validCharacters = new Set(regular.getCharacterSet());
  const boldCharacters = new Set(bold.getCharacterSet());
  const customer = document.customerSnapshot;
  const strings = [document.title, document.code, document.customerName, document.paymentTerms, document.notes, document.sourceCatalogName,
    customer.name, customer.document, customer.contactName, customer.email, customer.phone, customer.address,
    ...lines.flatMap(line => [line.reference, line.name, line.color, line.fabric, line.sizes, line.notes])];
  for (const value of strings) for (const character of Array.from(value || "")) {
    if (/\s/u.test(character)) continue;
    const code = character.codePointAt(0)!;
    if (!validCharacters.has(code) || !boldCharacters.has(code)) throw new Error(`A fonte do PDF não suporta o caractere ${JSON.stringify(character)}. Revise o texto antes de exportar.`);
  }
  const logo: PDFImage | null = options.logo ? await pdf.embedPng(options.logo) : null;
  const kindLabel = document.kind === "proposal" ? "PROPOSTA COMERCIAL" : "PEDIDO COMERCIAL";
  const statusLabel = salesStatusLabel(document.kind, document.status);
  pdf.setTitle(`${document.code} - ${document.title}`);
  pdf.setAuthor("PLN Confecções Ltda.");
  pdf.setCreator("PLN Referências - Comercial");
  pdf.setSubject(`${kindLabel} para ${customer.name}`);
  pdf.setLanguage("pt-BR");
  pdf.setKeywords(["PLN", "comercial", document.code, `revisão ${document.revision}`]);

  let page!: PDFPage;
  let cursor = 0;
  let tableActive = false;
  const columns = [
    { label: "REFERÊNCIA", width: 72, align: "left" },
    { label: "DESCRIÇÃO", width: WIDTH - 72 - 77 - 56 - 80 - 92, align: "left" },
    { label: "COR", width: 77, align: "left" },
    { label: "QTD.", width: 56, align: "right" },
    { label: "UNITÁRIO", width: 80, align: "right" },
    { label: "TOTAL", width: 92, align: "right" },
  ];

  function divider(y: number, x = MARGIN, width = WIDTH) {
    page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: .6, color: LINE });
  }
  function tableHeader() {
    page.drawRectangle({ x: MARGIN, y: cursor - 25, width: WIDTH, height: 25, color: PAPER });
    let x = MARGIN;
    for (const column of columns) {
      const size = 7;
      const textWidth = bold.widthOfTextAtSize(column.label, size);
      page.drawText(column.label, { x: column.align === "right" ? x + column.width - 8 - textWidth : x + 8, y: cursor - 16, font: bold, size, color: MUTED });
      x += column.width;
    }
    cursor -= 25;
  }
  function newPage() {
    checkAbort();
    page = pdf.addPage(PageSizes.A4);
    const top = PAGE_HEIGHT - MARGIN;
    if (logo) {
      const scale = Math.min(112 / logo.width, 33 / logo.height);
      page.drawImage(logo, { x: MARGIN, y: top - 34, width: logo.width * scale, height: logo.height * scale });
    } else {
      page.drawText("PLN", { x: MARGIN, y: top - 26, font: bold, size: 29, color: INK });
      page.drawText("CONFECÇÕES LTDA.", { x: MARGIN, y: top - 37, font: regular, size: 7, color: MUTED });
    }
    const right = MARGIN + WIDTH;
    page.drawText(kindLabel, { x: right - bold.widthOfTextAtSize(kindLabel, 7.5), y: top - 9, font: bold, size: 7.5, color: MUTED });
    const codeLines = wrap(document.code, bold, 14, WIDTH - 160);
    codeLines.forEach((value, index) => page.drawText(value, { x: right - bold.widthOfTextAtSize(value, 14), y: top - 28 - index * 16, font: bold, size: 14, color: INK }));
    const meta = `${statusLabel}  ·  Rev. ${document.revision}`;
    const statusY = top - 43 - Math.max(0, codeLines.length - 1) * 16;
    page.drawText(meta, { x: right - regular.widthOfTextAtSize(meta, 8), y: statusY, font: regular, size: 8, color: document.status === "draft" ? ACCENT : MUTED });
    const headerBottom = Math.min(top - 57, statusY - 13);
    divider(headerBottom);
    cursor = headerBottom - 19;
    if (tableActive) tableHeader();
  }
  function ensure(height: number) { if (cursor - height < BOTTOM) newPage(); }
  async function paragraph(label: string, text: string, options: { size?: number; color?: RGB } = {}) {
    if (!text.trim()) return;
    const size = options.size || 9;
    const leading = size + 4;
    const prepared = wrap(text, regular, size, WIDTH);
    ensure(34 + leading);
    page.drawText(label.toUpperCase(), { x: MARGIN, y: cursor - 8, font: bold, size: 7.5, color: MUTED });
    cursor -= 21;
    let start = 0;
    while (start < prepared.length) {
      const capacity = Math.max(1, Math.floor((cursor - BOTTOM) / leading));
      const slice = prepared.slice(start, start + capacity);
      drawTextLines(page, slice, MARGIN, cursor, regular, size, leading, options.color || INK);
      cursor -= slice.length * leading;
      start += slice.length;
      if (start < prepared.length) {
        newPage();
        page.drawText(`${label.toUpperCase()} (CONTINUAÇÃO)`, { x: MARGIN, y: cursor - 8, font: bold, size: 7.5, color: MUTED });
        cursor -= 21;
      }
      await yieldControl();
    }
    cursor -= 15;
  }

  newPage();
  const titleLines = wrap(document.title, bold, 17, WIDTH);
  for (const titleLine of titleLines) {
    ensure(25);
    page.drawText(titleLine, { x: MARGIN, y: cursor - 17, font: bold, size: 17, color: INK });
    cursor -= 23;
  }
  cursor -= 8;
  const dateSummary = [`Emissão: ${salesDate(document.createdAt)}`,
    document.kind === "proposal" && document.validUntil ? `Validade: ${salesDate(document.validUntil)}` : "",
    document.deliveryOn ? `Entrega prevista: ${salesDate(document.deliveryOn)}` : ""].filter(Boolean).join("   ·   ");
  const dateLines = wrap(dateSummary, regular, 8, WIDTH);
  ensure(dateLines.length * 12 + 18);
  drawTextLines(page, dateLines, MARGIN, cursor, regular, 8, 12, MUTED);
  cursor -= dateLines.length * 12 + 8;
  if (document.sourceCatalogName) {
    const origin = `Catálogo: ${document.sourceCatalogName}${document.sourceCatalogRevision === null ? "" : ` - revisão ${document.sourceCatalogRevision}`}`;
    const originLines = wrap(origin, regular, 7.5, WIDTH);
    ensure(originLines.length * 11 + 14);
    drawTextLines(page, originLines, MARGIN, cursor, regular, 7.5, 11, MUTED);
    cursor -= originLines.length * 11 + 8;
  }
  cursor -= 13;

  const customerText = [customer.name,
    customer.document ? `CPF / CNPJ: ${customer.document}` : "",
    customer.contactName ? `Contato: ${customer.contactName}` : "",
    [customer.email, customer.phone].filter(Boolean).join("  |  "),
    customer.address].filter(Boolean).join("\n");
  await paragraph("Cliente", customerText);
  if (document.status === "draft" || totals.totalCents === null || totals.missingColorCount > 0) {
    await paragraph("Rascunho para conferência", totals.totalCents === null || totals.missingColorCount > 0
      ? `Documento com pendências: ${totals.missingQuantityCount} linha(s) sem quantidade, ${totals.missingPriceCount} linha(s) sem preço e ${totals.missingColorCount} linha(s) sem cor.${totals.totalCents === null ? " Valores parciais não representam o total final da negociação." : " Confira as cores antes de formalizar a negociação."}`
      : "Valores sujeitos à conferência e à formalização da negociação.", { size: 8.5, color: MUTED });
  }
  const itemsLabel = `${totals.referenceCount.toLocaleString("pt-BR")} referência(s) · ${totals.lineCount.toLocaleString("pt-BR")} linha(s) · ${totals.knownQuantity.toLocaleString("pt-BR")} peça(s)${totals.missingQuantityCount ? " informadas" : ""}`;
  ensure(68);
  page.drawText("ITENS DA NEGOCIAÇÃO", { x: MARGIN, y: cursor - 8, font: bold, size: 8, color: INK });
  page.drawText(itemsLabel, { x: MARGIN, y: cursor - 24, font: regular, size: 8, color: MUTED });
  cursor -= 37;
  tableActive = true;
  tableHeader();

  for (let index = 0; index < lines.length; index++) {
    checkAbort();
    const line = lines[index];
    const total = salesLineTotal(line);
    const description = [line.name || "Sem descrição", line.fabric ? `Tecido: ${line.fabric}` : "", line.sizes ? `Tamanhos: ${line.sizes}` : ""].filter(Boolean).join("\n");
    const values = [line.reference, description, line.color || "Não informada", line.quantity === null ? "Pendente" : line.quantity.toLocaleString("pt-BR"), line.unitPriceCents === null ? "Pendente" : formatBRL(line.unitPriceCents), total === null ? "Pendente" : formatBRL(total)];
    const cells = values.map((value, column) => wrap(value, column === 0 ? bold : regular, 8, columns[column].width - 16));
    const rowLines = Math.max(...cells.map(cell => cell.length));
    let offset = 0;
    while (offset < rowLines) {
      if (cursor - 30 < BOTTOM) newPage();
      const count = Math.min(rowLines - offset, Math.max(1, Math.floor((cursor - BOTTOM - 14) / 11)));
      const height = count * 11 + 14;
      if (index % 2 === 1) page.drawRectangle({ x: MARGIN, y: cursor - height, width: WIDTH, height, color: rgb(.988, .989, .992) });
      let x = MARGIN;
      cells.forEach((cell, column) => {
        const font = column === 0 ? bold : regular;
        cell.slice(offset, offset + count).forEach((value, cellIndex) => {
          if (!value) return;
          const textWidth = font.widthOfTextAtSize(value, 8);
          page.drawText(value, { x: columns[column].align === "right" ? x + columns[column].width - 8 - textWidth : x + 8, y: cursor - 15 - cellIndex * 11, font, size: 8, color: value === "Pendente" ? MUTED : INK });
        });
        x += columns[column].width;
      });
      cursor -= height;
      offset += count;
      divider(cursor);
      if (offset < rowLines) { newPage(); await yieldControl(); }
    }
    if (line.notes) {
      const noteLines = wrap(`Observações ${line.reference}: ${line.notes}`, regular, 7.8, WIDTH - 16);
      let offset = 0;
      while (offset < noteLines.length) {
        if (cursor - 25 < BOTTOM) newPage();
        const count = Math.min(noteLines.length - offset, Math.max(1, Math.floor((cursor - BOTTOM - 12) / 11)));
        drawTextLines(page, noteLines.slice(offset, offset + count), MARGIN + 8, cursor - 6, regular, 7.8, 11, MUTED);
        cursor -= count * 11 + 12;
        offset += count;
        if (offset < noteLines.length) {
          newPage();
          page.drawText("OBSERVAÇÕES DO ITEM (CONTINUAÇÃO)", { x: MARGIN + 8, y: cursor - 14, font: bold, size: 7, color: MUTED });
          cursor -= 25;
          await yieldControl();
        }
      }
      divider(cursor);
    }
    options.onProgress?.(index + 1, lines.length);
    if (index % 25 === 0) await yieldControl();
  }
  tableActive = false;
  cursor -= 24;
  const summaryWidth = 268;
  const summaryX = MARGIN + WIDTH - summaryWidth;
  const termsWidth = WIDTH - summaryWidth - 30;
  const closingSections = [
    { label: "CONDIÇÕES DE PAGAMENTO", text: document.paymentTerms || "A combinar." },
    { label: "OBSERVAÇÕES COMERCIAIS", text: document.notes },
  ].filter(section => section.text.trim()).map(section => ({ ...section, lines: wrap(section.text, regular, 8, termsWidth) }));
  const closingHeight = closingSections.reduce((height, section) => height + 21 + section.lines.length * 12 + 15, 0);
  // Place ordinary commercial conditions beside the summary so small proposals
  // do not acquire an almost-empty second page. Long text retains full pagination.
  const closingInColumns = closingHeight <= 235;
  ensure(closingInColumns ? Math.max(168, closingHeight) : 168);
  const closingTop = cursor;
  const summaryRows: [string, string][] = totals.totalCents === null ? [
    ["Subtotal parcial informado", formatBRL(totals.knownSubtotalCents)],
    ["Desconto previsto", `${(document.discountBps / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`],
    ["Frete informado", formatBRL(document.shippingCents)],
  ] : [
    ["Subtotal dos itens", formatBRL(totals.subtotalCents!)],
    [`Desconto (${(document.discountBps / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%)`, `- ${formatBRL(totals.discountCents!)}`],
    ["Frete", formatBRL(document.shippingCents)],
  ];
  for (const [label, value] of summaryRows) {
    page.drawText(label, { x: summaryX, y: cursor - 9, font: regular, size: 8.5, color: MUTED });
    page.drawText(value, { x: MARGIN + WIDTH - regular.widthOfTextAtSize(value, 9), y: cursor - 9, font: regular, size: 9, color: INK });
    cursor -= 24;
  }
  divider(cursor, summaryX, summaryWidth);
  cursor -= 13;
  const finalLabel = totals.totalCents === null ? "TOTAL A DEFINIR" : "TOTAL DA NEGOCIAÇÃO";
  const finalValue = totals.totalCents === null ? "Pendente" : formatBRL(totals.totalCents);
  page.drawText(finalLabel, { x: summaryX, y: cursor - 8, font: bold, size: 7.4, color: MUTED });
  cursor -= 20;
  page.drawText(finalValue, { x: MARGIN + WIDTH - bold.widthOfTextAtSize(finalValue, 18), y: cursor - 18, font: bold, size: 18, color: INK });
  cursor -= 47;
  if (closingInColumns) {
    let leftCursor = closingTop;
    for (const section of closingSections) {
      page.drawText(section.label, { x: MARGIN, y: leftCursor - 8, font: bold, size: 7, color: MUTED });
      leftCursor -= 21;
      drawTextLines(page, section.lines, MARGIN, leftCursor, regular, 8, 12, INK);
      leftCursor -= section.lines.length * 12 + 15;
    }
    cursor = Math.min(cursor, leftCursor);
  } else {
    await paragraph("Condições de pagamento", document.paymentTerms || "A combinar.");
    await paragraph("Observações comerciais", document.notes);
  }

  const pages = pdf.getPages();
  pages.forEach((item, index) => {
    item.drawLine({ start: { x: MARGIN, y: 40 }, end: { x: MARGIN + WIDTH, y: 40 }, thickness: .6, color: LINE });
    item.drawText("PLN Confecções Ltda.  ·  Documento comercial - Não é documento fiscal", { x: MARGIN, y: 26, font: regular, size: 6.8, color: MUTED });
    const pagination = `${index + 1} / ${pages.length}`;
    item.drawText(pagination, { x: MARGIN + WIDTH - regular.widthOfTextAtSize(pagination, 7), y: 26, font: regular, size: 7, color: MUTED });
  });
  await yieldControl();
  return pdf.save({ useObjectStreams: true, objectsPerTick: 30 });
}
