import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont } from "pdf-lib";
import type { ColorTable, ColorTableItem } from "./color-types";

export type ColorExportOperation =
  | { kind: "text"; text: string; x: number; y: number; size: number; bold?: boolean; color: string }
  | { kind: "line"; x: number; y: number; width: number; color: string }
  | { kind: "rect"; x: number; y: number; width: number; height: number; fill: string; border?: string }
  | { kind: "logo"; x: number; y: number; width: number; height: number };
export interface ColorExportPage { operations: ColorExportOperation[] }
export const COLOR_PAGE_WIDTH = PageSizes.A4[0];
export const COLOR_PAGE_HEIGHT = PageSizes.A4[1];
const INK = "#25292F";
const MUTED = "#6B7280";
const RULE = "#E3E5E8";
const MARGIN = 40;
const WIDTH = COLOR_PAGE_WIDTH - MARGIN * 2;
const BOTTOM = COLOR_PAGE_HEIGHT - 72;

function wrap(text: string, width: number, size: number, font: PDFFont) {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/u).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) { current = next; continue; }
      if (current) { lines.push(current); current = ""; }
      for (const char of word) {
        if (current && font.widthOfTextAtSize(current + char, size) > width) { lines.push(current); current = ""; }
        current += char;
      }
    }
    if (current) lines.push(current);
    if (!paragraph.trim()) lines.push("");
  }
  return lines;
}

function color(value: string) {
  const normalized = /^#[\da-f]{6}$/i.test(value) ? value : "#FFFFFF";
  return rgb(parseInt(normalized.slice(1, 3), 16) / 255, parseInt(normalized.slice(3, 5), 16) / 255, parseInt(normalized.slice(5, 7), 16) / 255);
}

/** Identical geometry and saved attributes power PDF and PNG exports. */
export async function prepareColorTableDocument(table: ColorTable, assets: { regular: Uint8Array; bold: Uint8Array; logo?: Uint8Array; signal?: AbortSignal; headerSummary?: string; groupByCollection?: boolean }) {
  if (!table.items.length) throw new Error("Adicione pelo menos uma cor à tabela antes de baixar.");
  const snapshot = structuredClone(table);
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const regular = await document.embedFont(assets.regular, { subset: false });
  const bold = await document.embedFont(assets.bold, { subset: false });
  const logo = assets.logo ? await document.embedPng(assets.logo) : null;
  const regularCharacters = new Set(regular.getCharacterSet());
  const boldCharacters = new Set(bold.getCharacterSet());
  const strings = [snapshot.name, snapshot.client, snapshot.notes, assets.headerSummary || "", ...snapshot.items.flatMap(item => [item.fabric, item.snapshot.name, item.snapshot.pantone, item.snapshot.internalCode, item.snapshot.collection])];
  for (const text of strings) for (const char of text || "") {
    if (!/\s/u.test(char) && (!regularCharacters.has(char.codePointAt(0)!) || !boldCharacters.has(char.codePointAt(0)!))) throw new Error("Há um caractere incompatível com o PDF. Revise o nome e as observações da tabela.");
  }
  const pages: ColorExportPage[] = [];
  let operations: ColorExportOperation[] = [];
  let y = 0;
  const text = (value: string, x: number, top: number, size: number, isBold = false, fill = INK) => operations.push({ kind: "text", text: value, x, y: top, size, bold: isBold, color: fill });
  const newPage = () => {
    assets.signal?.throwIfAborted();
    operations = [];
    pages.push({ operations });
    operations.push({ kind: "logo", x: MARGIN, y: 36, width: 112, height: 38 });
    const title = wrap(snapshot.name, WIDTH - 146, 13, bold);
    title.forEach((line, i) => text(line, MARGIN + 146, 38 + i * 17, 13, true));
    let headerBottom = 38 + title.length * 17;
    if (snapshot.client) {
      for (const line of wrap(snapshot.client, WIDTH - 146, 9, regular)) { text(line, MARGIN + 146, headerBottom + 3, 9, false, MUTED); headerBottom += 13; }
    }
    text(assets.headerSummary || `${snapshot.items.length.toLocaleString("pt-BR")} cores · revisão ${snapshot.revision || 1}`, MARGIN + 146, headerBottom + 5, 7.5, false, MUTED);
    y = Math.max(92, headerBottom + 31);
    operations.push({ kind: "line", x: MARGIN, y, width: WIDTH, color: RULE });
    y += 23;
  };
  const groups: { fabric: string; items: ColorTableItem[] }[] = [];
  for (const item of snapshot.items) {
    const previous = groups[groups.length - 1];
    const fabric = assets.groupByCollection ? `${item.snapshot.collection || "Sem coleção"} · ${item.fabric || "Sem tecido associado"}` : item.fabric || "Seleção de cores";
    if (previous?.fabric === fabric) previous.items.push(item);
    else groups.push({ fabric, items: [item] });
  }
  newPage();
  if (snapshot.notes) {
    for (const line of wrap(snapshot.notes, WIDTH, 8.5, regular)) {
      if (y + 13 > BOTTOM) newPage();
      text(line, MARGIN, y, 8.5, false, MUTED);
      y += 12.5;
    }
    y += 16;
  }
  const columns = 5;
  const gap = 14;
  const cardWidth = (WIDTH - gap * (columns - 1)) / columns;
  const swatchHeight = cardWidth * .75;
  const prepareCards = (items: ColorTableItem[]) => items.map(item => ({
    item,
    name: wrap(item.snapshot.name, cardWidth, 8.4, bold),
    code: wrap([item.snapshot.internalCode, item.snapshot.pantone].filter(Boolean).join(" · "), cardWidth, 7.5, regular),
    collection: wrap(item.snapshot.collection, cardWidth, 7, regular),
  }));
  const heightOf = (row: ReturnType<typeof prepareCards>) => swatchHeight + 13 + Math.max(...row.map(card => card.name.length * 11 + card.code.length * 10 + card.collection.length * 10)) + 25;
  for (const group of groups) {
    const heading = wrap(group.fabric, WIDTH, 10, bold);
    const headingHeight = heading.length * 13 + 14;
    if (y + headingHeight + heightOf(prepareCards(group.items.slice(0, columns))) > BOTTOM) newPage();
    heading.forEach((line, i) => text(line, MARGIN, y + i * 13, 10, true));
    y += headingHeight;
    for (let offset = 0; offset < group.items.length; offset += columns) {
      const row = prepareCards(group.items.slice(offset, offset + columns));
      const rowHeight = heightOf(row);
      if (rowHeight > BOTTOM - 160) throw new Error("Uma legenda é longa demais para a página. Reduza o nome ou a identificação da cor.");
      if (y + rowHeight > BOTTOM) {
        newPage();
        const continuation = wrap(`${group.fabric} · continuação`, WIDTH, 9, bold);
        continuation.forEach((line, i) => text(line, MARGIN, y + i * 12, 9, true));
        y += continuation.length * 12 + 12;
      }
      row.forEach((card, index) => {
        const x = MARGIN + index * (cardWidth + gap);
        const fill = card.item.snapshot.hex;
        operations.push({ kind: "rect", x, y, width: cardWidth, height: swatchHeight, fill: fill || "#F5F5F5", border: RULE });
        if (!fill) {
          text("Amostra", x + 11, y + swatchHeight / 2 - 8, 8, false, MUTED);
          text("não definida", x + 11, y + swatchHeight / 2 + 5, 8, false, MUTED);
        }
        let top = y + swatchHeight + 11;
        card.name.forEach(line => { text(line, x, top, 8.4, true); top += 11; });
        card.code.forEach(line => { text(line, x, top + 2, 7.5, false, MUTED); top += 10; });
        card.collection.forEach(line => { text(line, x, top + 4, 7, false, MUTED); top += 10; });
      });
      y += rowHeight;
    }
    y += 5;
  }
  pages.forEach((layout, index) => {
    layout.operations.push({ kind: "line", x: MARGIN, y: COLOR_PAGE_HEIGHT - 51, width: WIDTH, color: RULE });
    layout.operations.push({ kind: "text", text: "Referências digitais. Confirme a tonalidade na amostra física.", x: MARGIN, y: COLOR_PAGE_HEIGHT - 40, size: 6.7, color: MUTED });
    layout.operations.push({ kind: "text", text: `${index + 1} / ${pages.length}`, x: COLOR_PAGE_WIDTH - MARGIN - 30, y: COLOR_PAGE_HEIGHT - 40, size: 7, color: MUTED });
    const page = document.addPage(PageSizes.A4);
    for (const operation of layout.operations) {
      if (operation.kind === "text") page.drawText(operation.text, { x: operation.x, y: COLOR_PAGE_HEIGHT - operation.y - operation.size, size: operation.size, font: operation.bold ? bold : regular, color: color(operation.color) });
      else if (operation.kind === "line") page.drawLine({ start: { x: operation.x, y: COLOR_PAGE_HEIGHT - operation.y }, end: { x: operation.x + operation.width, y: COLOR_PAGE_HEIGHT - operation.y }, thickness: .6, color: color(operation.color) });
      else if (operation.kind === "rect") page.drawRectangle({ x: operation.x, y: COLOR_PAGE_HEIGHT - operation.y - operation.height, width: operation.width, height: operation.height, color: color(operation.fill), borderColor: operation.border ? color(operation.border) : undefined, borderWidth: operation.border ? .5 : 0 });
      else if (logo) {
        const scale = Math.min(operation.width / logo.width, operation.height / logo.height);
        const width = logo.width * scale;
        const height = logo.height * scale;
        page.drawImage(logo, { x: operation.x, y: COLOR_PAGE_HEIGHT - operation.y - height, width, height });
      } else page.drawText("PLN", { x: operation.x, y: COLOR_PAGE_HEIGHT - operation.y - 25, size: 25, font: bold, color: color(INK) });
    }
  });
  document.setTitle(snapshot.name);
  document.setAuthor("PLN Confecções Ltda.");
  document.setSubject("Tabela de cores");
  document.setLanguage("pt-BR");
  return { document, pages };
}
