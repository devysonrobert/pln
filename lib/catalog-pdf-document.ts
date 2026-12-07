import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import type { CatalogDetail, CatalogProduct, CatalogVariation, ProductPhoto } from "./catalog-types";
import { catalogItemTotals, catalogSelectedPhotos, catalogTotals, validateCatalogSelection } from "./catalog-commercial";
import { catalogColorPalette, catalogTechnicalFields, resolveCatalogPresentation, validSwatchHex } from "./catalog-presentation";

export type PdfImageAsset = { bytes: Uint8Array; format: "png" | "jpg" };
export type CatalogPdfOptions = {
  regularFont: Uint8Array;
  boldFont: Uint8Array;
  logo?: PdfImageAsset;
  loadImage: (url: string, kind: "cover" | "detail", reference: string) => Promise<PdfImageAsset | null>;
  onMissingPhoto?: (reference: string, photoId: string) => void;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
  onStage?: (label: string) => void;
  yieldControl?: () => Promise<void>;
};

const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4;
const MARGIN = 36;
const WIDTH = PAGE_WIDTH - MARGIN * 2;
const BOTTOM = 62;
const INK = rgb(32 / 255, 36 / 255, 43 / 255);
const HEADING = INK;
const MUTED = rgb(103 / 255, 113 / 255, 126 / 255);
const LINE = rgb(229 / 255, 231 / 255, 235 / 255);
const formatNumber = (value: number) => value.toLocaleString("pt-BR");

/** Wrap at actual font widths, including unbroken references and commercial notes. */
function wrapText(value: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of String(value ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ").split("\n")) {
    const words = paragraph.trim().split(/\s+/u).filter(Boolean);
    if (!words.length) { lines.push(""); continue; }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) { lines.push(line); line = ""; }
      if (font.widthOfTextAtSize(word, size) <= width) { line = word; continue; }
      for (const character of Array.from(word)) {
        if (line && font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = ""; }
        line += character;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function drawLines(page: PDFPage, lines: string[], x: number, top: number, font: PDFFont, size: number, leading: number, color: RGB) {
  lines.forEach((line, index) => {
    if (line) page.drawText(line, { x, y: top - size - index * leading, font, size, color });
  });
}

function drawContainedImage(page: PDFPage, image: PDFImage, x: number, y: number, width: number, height: number) {
  const scale = Math.min(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  page.drawImage(image, { x: x + (width - drawWidth) / 2, y: y + (height - drawHeight) / 2, width: drawWidth, height: drawHeight });
}

type PageContext = { kind: "intro" } | { kind: "product"; product: CatalogProduct; index: number } | { kind: "palette"; fabric?: string } | { kind: "summary"; product?: CatalogProduct };
type PreparedPhoto = { id: string; photo?: ProductPhoto; image?: PDFImage };
type Column = { label: string; width: number; align?: "right"; bold?: boolean };

/** A4 editorial document from one snapshot; sequential images and complete fonts. */
export async function buildCatalogPdf(catalog: CatalogDetail, options: CatalogPdfOptions): Promise<Uint8Array> {
  if (!catalog.items?.length) throw new Error("Adicione referências ao catálogo antes de baixar o PDF.");
  validateCatalogSelection(catalog.items);
  const totals = catalogTotals(catalog.items);
  const settings = resolveCatalogPresentation(catalog.presentation);
  const paletteGroups = settings.showColorPalette ? catalogColorPalette(catalog.items) : [];
  const checkAbort = () => options.signal?.throwIfAborted();
  const yieldControl = async () => { checkAbort(); await options.yieldControl?.(); checkAbort(); };
  checkAbort();

  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  // Fontkit subsetting can lose outlines from the instantiated Inter fonts.
  const regular = await document.embedFont(options.regularFont, { subset: false });
  checkAbort();
  const bold = await document.embedFont(options.boldFont, { subset: false });
  const regularCharacters = new Set(regular.getCharacterSet());
  const boldCharacters = new Set(bold.getCharacterSet());
  const textValues = [catalog.name, catalog.client, settings.showGeneralNotes ? catalog.notes : "", ...catalog.items.flatMap(product => [
    product.reference, product.name, ...catalogTechnicalFields(product, settings).map(([, value]) => value),
    settings.showTechnicalNotes ? product.notes : "",
    ...(product.variations || []).flatMap(variation => [variation.color, settings.showCommercialNotes ? variation.notes : "", settings.showPantone ? variation.colorSnapshot?.pantone || "" : ""]),
  ]), ...paletteGroups.flatMap(group => [group.fabric, ...group.colors.flatMap(color => [color.name, settings.showPantone ? color.snapshot?.pantone || "" : ""])])];
  for (const value of textValues) {
    for (const character of Array.from(value || "")) {
      if (/\s/u.test(character)) continue;
      const code = character.codePointAt(0)!;
      if (!regularCharacters.has(code) || !boldCharacters.has(code)) {
        throw new Error(`O texto do catálogo contém um caractere que a fonte do PDF não suporta: ${JSON.stringify(character)}. Revise o texto e tente novamente.`);
      }
    }
  }
  const embedImage = (asset: PdfImageAsset) => asset.format === "png" ? document.embedPng(asset.bytes) : document.embedJpg(asset.bytes);
  const logo = options.logo ? await embedImage(options.logo) : undefined;
  document.setTitle(catalog.name);
  document.setAuthor("PLN Confecções Ltda.");
  document.setSubject(catalog.client ? `Seleção comercial para ${catalog.client}` : "Seleção comercial PLN");
  document.setCreator("PLN Referências - Acervo e Catálogos");
  document.setProducer("PLN Referências");
  document.setLanguage("pt-BR");
  document.setKeywords(["PLN", "catálogo", `revisão ${catalog.revision ?? 0}`]);

  const headerX = MARGIN + 140;
  const headerWidth = WIDTH - 140;
  const titleLines = wrapText(catalog.name, bold, 10.5, headerWidth);
  const clientLines = catalog.client ? wrapText(catalog.client, regular, 8.8, headerWidth) : [];
  const versionDate = new Date(catalog.updatedAt || catalog.createdAt);
  const dateLabel = Number.isNaN(versionDate.getTime()) ? "" : versionDate.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const headerSummary = [dateLabel, `${formatNumber(totals.references)} ${totals.references === 1 ? "referência" : "referências"}`].filter(Boolean).join(" · ");
  const headerHeight = Math.max(39, titleLines.length * 13 + clientLines.length * 11.5 + (clientLines.length ? 4 : 0) + 19);
  let page!: PDFPage;
  let cursor = 0;
  let context: PageContext = { kind: "intro" };

  function newPage(continued = false) {
    checkAbort();
    page = document.addPage(PageSizes.A4);
    const top = PAGE_HEIGHT - MARGIN;
    if (logo) drawContainedImage(page, logo, MARGIN, top - 39, 116, 39);
    else {
      page.drawText("PLN", { x: MARGIN, y: top - 25, font: bold, size: 26, color: INK });
      page.drawText("CONFECÇÕES LTDA.", { x: MARGIN, y: top - 38, font: regular, size: 6.6, color: HEADING });
    }
    drawLines(page, titleLines, headerX, top, bold, 10.5, 13, INK);
    let headerCursor = top - titleLines.length * 13;
    if (clientLines.length) {
      headerCursor -= 4;
      drawLines(page, clientLines, headerX, headerCursor, regular, 8.8, 11.5, HEADING);
      headerCursor -= clientLines.length * 11.5;
    }
    page.drawText(headerSummary, { x: headerX, y: headerCursor - 15, font: regular, size: 7.5, color: MUTED });
    const dividerY = top - headerHeight - 10;
    page.drawLine({ start: { x: MARGIN, y: dividerY }, end: { x: PAGE_WIDTH - MARGIN, y: dividerY }, color: LINE, thickness: 0.7 });
    cursor = dividerY - 18;
    if (!continued) return;
    if (context.kind === "product") {
      const referenceLines = wrapText(`${context.product.reference} · continuação`, bold, 11, WIDTH);
      drawLines(page, referenceLines, MARGIN, cursor, bold, 11, 14, HEADING);
      cursor -= referenceLines.length * 14;
      if (context.product.name) {
        const description = wrapText(context.product.name, regular, 8.5, WIDTH);
        drawLines(page, description, MARGIN, cursor - 4, regular, 8.5, 11.5, MUTED);
        cursor -= description.length * 11.5 + 4;
      }
      cursor -= 16;
    } else if (context.kind === "palette") {
      page.drawText("CARTELA DE CORES · CONTINUAÇÃO", { x: MARGIN, y: cursor - 8, font: bold, size: 8, color: HEADING });
      cursor -= 23;
      if (context.fabric) {
        const lines = wrapText(context.fabric, bold, 10.5, WIDTH);
        drawLines(page, lines, MARGIN, cursor, bold, 10.5, 14, INK);
        cursor -= lines.length * 14 + 14;
      }
    } else if (context.kind === "summary") {
      page.drawText("RESUMO COMERCIAL · CONTINUAÇÃO", { x: MARGIN, y: cursor - 8, font: bold, size: 8, color: HEADING });
      cursor -= 23;
      if (context.product) {
        const group = wrapText(`${context.product.reference}${context.product.name ? ` · ${context.product.name}` : ""}`, regular, 8.5, WIDTH);
        drawLines(page, group, MARGIN, cursor, regular, 8.5, 11.5, MUTED);
        cursor -= group.length * 11.5 + 13;
      }
    } else {
      page.drawText("SOBRE ESTA SELEÇÃO · CONTINUAÇÃO", { x: MARGIN, y: cursor - 8, font: bold, size: 8, color: HEADING });
      cursor -= 25;
    }
  }

  function ensureSpace(height: number) { if (cursor - height < BOTTOM) newPage(true); }

  function paragraph(value: string, size = 9.3, leading = 13.5, color: RGB = INK, font = regular) {
    for (const line of wrapText(value, font, size, WIDTH)) {
      ensureSpace(leading);
      if (line) page.drawText(line, { x: MARGIN, y: cursor - size, font, size, color });
      cursor -= leading;
    }
  }

  function sectionLabel(label: string, reserved = 45) {
    ensureSpace(reserved);
    page.drawText(label, { x: MARGIN, y: cursor - 7.5, font: bold, size: 7.5, color: HEADING });
    cursor -= 19;
  }

  function fieldRows(product: CatalogProduct) {
    const fields = catalogTechnicalFields(product, settings);
    const count = Math.max(1, Math.min(3, fields.length));
    const width = (WIDTH - 22 * (count - 1)) / count;
    return Array.from({ length: Math.ceil(fields.length / count) }, (_, index) => {
      const row = fields.slice(index * count, index * count + count);
      const lines = row.map(([, value]) => wrapText(value, regular, 8.3, width));
      return { row, lines, width, height: 12 + Math.max(...lines.map(value => value.length)) * 11.5 + 11 };
    });
  }

  function drawFields(product: CatalogProduct) {
    for (const { row, lines, width, height } of fieldRows(product)) {
      if (height > PAGE_HEIGHT - MARGIN - headerHeight - BOTTOM - 150) {
        for (const [label, value] of row) { sectionLabel(label); paragraph(value); cursor -= 10; }
        continue;
      }
      ensureSpace(height);
      row.forEach(([label], index) => {
        const x = MARGIN + index * (width + 22);
        page.drawText(label, { x, y: cursor - 6.5, font: regular, size: 6.5, color: MUTED });
        drawLines(page, lines[index], x, cursor - 12, regular, 8.3, 11.5, INK);
      });
      cursor -= height;
    }
  }

  async function preparePhotos(product: CatalogProduct): Promise<PreparedPhoto[]> {
    const selected = catalogSelectedPhotos(product);
    const available = new Map(selected.map(item => [item.id, item]));
    const ids = product.selectedPhotoIds ?? selected.map(item => item.id);
    const prepared: PreparedPhoto[] = [];
    for (let index = 0; index < ids.length; index++) {
      await yieldControl();
      const id = ids[index];
      const item = available.get(id);
      if (!item) { options.onMissingPhoto?.(product.reference, id); prepared.push({ id }); continue; }
      const asset = await options.loadImage(item.url, index === 0 ? "cover" : "detail", product.reference);
      checkAbort();
      prepared.push({ id, photo: item, image: asset ? await embedImage(asset) : undefined });
    }
    return prepared;
  }

  function drawPhoto(slot: PreparedPhoto, x: number, top: number, width: number, height: number) {
    if (slot.image) drawContainedImage(page, slot.image, x, top - height, width, height);
    else {
      const label = "Foto indisponível";
      const size = width < 150 ? 7 : 8.5;
      page.drawText(label, { x: x + Math.max(0, (width - regular.widthOfTextAtSize(label, size)) / 2), y: top - height / 2, font: regular, size, color: MUTED });
    }
  }

  function drawGallery(product: CatalogProduct, photos: PreparedPhoto[]) {
    if (!photos.length) {
      paragraph(product.selectedPhotoIds?.length === 0 ? "Sem fotografia selecionada." : "Sem foto cadastrada.", 8, 11, MUTED);
      cursor -= 13;
      return;
    }
    if (!photos.some(slot => slot.image)) {
      paragraph("Foto indisponível.", 8, 11, MUTED);
      cursor -= 13;
      return;
    }
    const technicalHeight = fieldRows(product).reduce((sum, row) => sum + row.height, 0);
    const variations = product.variations || [];
    const hasNotes = settings.showCommercialNotes && variations.some(item => item.notes.trim());
    const commercialHeight = variations.length ? 60 + variations.slice(0, 6).reduce((sum, variation) => {
      const pantone = settings.showPantone ? variation.colorSnapshot?.pantone || "" : "";
      const colorText = variation.color + (pantone ? ` · ${pantone}` : "");
      const colorLines = wrapText(colorText, regular, 9, hasNotes ? 159 : WIDTH - 144).length;
      const noteLines = hasNotes ? wrapText(variation.notes, regular, 9, WIDTH - 319).length : 1;
      return sum + 10 + Math.max(colorLines, noteLines) * 12.5;
    }, 0) : 22;
    const notesHeight = settings.showTechnicalNotes && product.notes ? Math.min(72, wrapText(product.notes, regular, 8.5, WIDTH).length * 12.5 + 20) : 0;
    const available = cursor - BOTTOM;
    let height = Math.min(460, Math.max(180, available - technicalHeight - commercialHeight - notesHeight - 22));
    const gap = 10;
    const aspect = (slot: PreparedPhoto) => slot.image ? slot.image.width / slot.image.height : 2 / 3;
    let mainWidth = height * aspect(photos[0]);
    let sideWidth = 0;
    if (photos.length === 2) sideWidth = height * aspect(photos[1]);
    else if (photos.length > 2) sideWidth = Math.max(...photos.slice(1).map(aspect)) * (height - gap * (photos.length - 2)) / (photos.length - 1);
    const totalWidth = mainWidth + sideWidth + (photos.length > 1 ? gap : 0);
    if (totalWidth > WIDTH) {
      const scale = (WIDTH - (photos.length > 1 ? gap : 0)) / (mainWidth + sideWidth);
      height *= scale;
      mainWidth = height * aspect(photos[0]);
      sideWidth = photos.length === 2 ? height * aspect(photos[1]) : photos.length > 2 ? Math.max(...photos.slice(1).map(aspect)) * (height - gap * (photos.length - 2)) / (photos.length - 1) : 0;
    }
    ensureSpace(height + 15);
    const top = cursor;
    const x = MARGIN + (WIDTH - mainWidth - sideWidth - (photos.length > 1 ? gap : 0)) / 2;
    drawPhoto(photos[0], x, top, mainWidth, height);
    if (photos.length > 1) {
      const sideHeight = (height - gap * (photos.length - 2)) / (photos.length - 1);
      photos.slice(1).forEach((slot, index) => drawPhoto(slot, x + mainWidth + gap, top - index * (sideHeight + gap), sideWidth, sideHeight));
    }
    cursor = top - height - 17;
  }

  function tableHeader(columns: Column[]) {
    let x = MARGIN;
    columns.forEach(column => {
      const size = 6.8;
      page.drawText(column.label, { x: column.align === "right" ? x + column.width - bold.widthOfTextAtSize(column.label, size) : x, y: cursor - 12, font: regular, size, color: MUTED });
      x += column.width;
    });
    cursor -= 20;
    page.drawLine({ start: { x: MARGIN, y: cursor }, end: { x: MARGIN + WIDTH, y: cursor }, color: LINE, thickness: 0.5 });
  }

  // Place numeral glyphs on equal advances without changing font shaping. The
  // fontkit tnum feature alters the full-font metrics in this Inter build.
  const digitAdvances = new Map<PDFFont, number>();
  function rightAlignedNumber(value: string, right: number, baseline: number, font: PDFFont, requestedSize: number, maximumWidth: number, color: RGB) {
    if (!/^\d[\d.]*$/.test(value)) {
      page.drawText(value, { x: right - font.widthOfTextAtSize(value, requestedSize), y: baseline, font, size: requestedSize, color });
      return;
    }
    if (!digitAdvances.has(font)) digitAdvances.set(font, Math.max(...Array.from("0123456789", digit => font.widthOfTextAtSize(digit, 1))));
    const digitWidth = digitAdvances.get(font)! * requestedSize;
    const width = Array.from(value).reduce((sum, character) => sum + (/\d/.test(character) ? digitWidth : font.widthOfTextAtSize(character, requestedSize)), 0);
    const scale = Math.min(1, maximumWidth / width);
    const size = requestedSize * scale;
    let x = right - width * scale;
    for (const character of value) {
      const glyphWidth = font.widthOfTextAtSize(character, size);
      const advance = /\d/.test(character) ? digitWidth * scale : glyphWidth;
      page.drawText(character, { x: x + (advance - glyphWidth) / 2, y: baseline, font, size, color });
      x += advance;
    }
  }

  function tableRow(columns: Column[], values: string[], onPage: () => void, compact = false, colorVariation?: CatalogVariation, reserveAfter = 0) {
    const size = 9;
    const leading = 12.5;
    const padding = compact ? 8 : 10;
    const swatchSpace = colorVariation && settings.showColorSwatches && !colorVariation.colorSnapshotDisabled ? 15 : 0;
    const wrapped = values.map((value, index) => columns[index].align === "right" && /^\d[\d.]*$/.test(value)
      ? [value] : wrapText(value, columns[index].bold ? bold : regular, size, columns[index].width - 10 - (index === 0 ? swatchSpace : 0)));
    const pantone = colorVariation && settings.showPantone ? colorVariation.colorSnapshot?.pantone || "" : "";
    let pantoneLine = -1;
    let pantoneOwnLine = false;
    if (pantone) {
      const last = wrapped[0].length - 1;
      const remaining = columns[0].width - 10 - swatchSpace - regular.widthOfTextAtSize(wrapped[0][last], size);
      pantoneLine = last;
      if (regular.widthOfTextAtSize(pantone, 6.6) + 7 > remaining) {
        pantoneLine++;
        pantoneOwnLine = true;
        wrapped[0].push("");
      }
    }
    const lineCount = Math.max(1, ...wrapped.map(value => value.length));
    const entireHeight = lineCount * leading + padding;
    const freshCapacity = PAGE_HEIGHT - MARGIN - headerHeight - BOTTOM - 160;
    if (cursor - entireHeight - reserveAfter < BOTTOM && entireHeight + reserveAfter <= freshCapacity) onPage();
    let offset = 0;
    while (offset < lineCount) {
      if (cursor - leading - padding < BOTTOM) onPage();
      const capacity = Math.max(1, Math.floor((cursor - BOTTOM - padding) / leading));
      const count = Math.min(capacity, lineCount - offset);
      const height = count * leading + padding;
      if (swatchSpace && offset === 0) {
        const hex = validSwatchHex(colorVariation?.colorSnapshot?.hex);
        const fill = hex ? rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255) : undefined;
        const centerY = cursor - padding / 2 - size + 3.5;
        page.drawEllipse({ x: MARGIN + 4, y: centerY, xScale: 4, yScale: 4, color: fill, borderColor: LINE, borderWidth: 0.6 });
        if (!hex) page.drawLine({ start: { x: MARGIN + 1.4, y: centerY - 2.6 }, end: { x: MARGIN + 6.6, y: centerY + 2.6 }, color: LINE, thickness: 0.8 });
      }
      let x = MARGIN;
      columns.forEach((column, columnIndex) => {
        const font = column.bold ? bold : regular;
        const lines = wrapped[columnIndex].slice(offset, offset + count);
        const left = x + (columnIndex === 0 ? swatchSpace : 0);
        if (offset > 0 && columnIndex === 0 && !lines.some(Boolean) && pantoneLine < offset) {
          const repeated = values[0] ? `${values[0]} · continuação` : "Continuação";
          const label = regular.widthOfTextAtSize(repeated, 7.5) <= column.width - 10 ? repeated : "Continuação da variação";
          page.drawText(label, { x: left, y: cursor - padding / 2 - 8, font: regular, size: 7.5, color: MUTED });
        }
        lines.forEach((line, index) => {
          const baseline = cursor - padding / 2 - size - index * leading;
          if (line) {
            if (column.align === "right") rightAlignedNumber(line, x + column.width, baseline, font, size, column.width - 10, INK);
            else page.drawText(line, { x: left, y: baseline, font, size, color: INK });
          }
          if (columnIndex === 0 && index + offset === pantoneLine) {
            const pantoneX = left + (pantoneOwnLine ? 0 : regular.widthOfTextAtSize(line, size) + 7);
            page.drawText(pantone, { x: pantoneX, y: baseline, font: regular, size: 6.6, color: MUTED });
          }
        });
        x += column.width;
      });
      cursor -= height;
      page.drawLine({ start: { x: MARGIN, y: cursor }, end: { x: MARGIN + WIDTH, y: cursor }, color: LINE, thickness: 0.5 });
      offset += count;
      if (offset < lineCount) onPage();
    }
  }

  function subtotal(product: CatalogProduct, onPage?: () => void) {
    const itemTotals = catalogItemTotals(product);
    if (cursor - 36 < BOTTOM && onPage) onPage();
    else ensureSpace(36);
    const label = itemTotals.complete ? "Total" : "Peças informadas";
    const amount = itemTotals.variations && (product.variations || []).some(item => item.quantity !== null) ? `${formatNumber(itemTotals.pieces)} peças` : "Não informadas";
    page.drawText(label, { x: MARGIN, y: cursor - 20, font: bold, size: 9, color: HEADING });
    page.drawText(amount, { x: MARGIN + WIDTH - bold.widthOfTextAtSize(amount, 10), y: cursor - 20, font: bold, size: 10, color: HEADING });
    cursor -= 31;
  }

  async function commercialTable(product: CatalogProduct) {
    const variations = product.variations || [];
    ensureSpace(variations.length ? 75 : 22);
    if (!variations.length) { paragraph("Quantidades não informadas.", 8, 11, MUTED); cursor -= 8; return; }
    const hasNotes = settings.showCommercialNotes && variations.some(item => item.notes.trim());
    const columns: Column[] = hasNotes
      ? [{ label: "CORES", width: 181 }, { label: "OBSERVAÇÃO", width: WIDTH - 295 }, { label: "QUANTIDADE", width: 114, align: "right" }]
      : [{ label: "CORES", width: WIDTH - 114 }, { label: "QUANTIDADE", width: 114, align: "right" }];
    const onPage = () => { newPage(true); tableHeader(columns); };
    tableHeader(columns);
    for (let index = 0; index < variations.length; index++) {
      const variation = variations[index];
      const quantity = variation.quantity === null ? "Não informada" : formatNumber(variation.quantity);
      tableRow(columns, hasNotes ? [variation.color, variation.notes, quantity] : [variation.color, quantity], onPage, variations.length > 8, variation, index === variations.length - 1 ? 36 : 0);
      if (index % 30 === 0) await yieldControl();
    }
    subtotal(product, onPage);
  }

  const catalogNotes = settings.showGeneralNotes ? catalog.notes?.trim() || "" : "";
  const compactNotes = catalogNotes && wrapText(catalogNotes, regular, 8.8, WIDTH).length <= 4;
  if (catalogNotes && !compactNotes) { newPage(); sectionLabel("SOBRE ESTA SELEÇÃO"); paragraph(catalogNotes, 10, 15); await yieldControl(); }

  options.onProgress?.(0, catalog.items.length);
  for (let index = 0; index < catalog.items.length; index++) {
    await yieldControl();
    const product = catalog.items[index];
    context = { kind: "product", product, index };
    newPage();
    if (index === 0 && compactNotes) { paragraph(catalogNotes, 8.8, 12.5, MUTED); cursor -= 16; }
    const referenceLines = wrapText(product.reference, bold, 22, WIDTH - 65);
    drawLines(page, referenceLines, MARGIN, cursor, bold, 22, 26, HEADING);
    const referenceCounter = `${String(index + 1).padStart(2, "0")} / ${formatNumber(catalog.items.length)}`;
    page.drawText(referenceCounter, { x: MARGIN + WIDTH - regular.widthOfTextAtSize(referenceCounter, 7), y: cursor - 9, font: regular, size: 7, color: MUTED });
    cursor -= referenceLines.length * 26;
    if (product.name) { cursor -= 4; paragraph(product.name, 10, 13, INK, regular); }
    cursor -= 14;
    drawGallery(product, await preparePhotos(product));
    drawFields(product);
    cursor -= 2;
    await commercialTable(product);
    if (settings.showTechnicalNotes && product.notes?.trim()) {
      const firstLines = Math.min(2, wrapText(product.notes, regular, 9.2, WIDTH).length);
      sectionLabel("Observações", 19 + firstLines * 13.5);
      paragraph(product.notes, 9.2, 13.5, MUTED);
    }
    options.onProgress?.(index + 1, catalog.items.length);
  }

  if (settings.showColorPalette) {
    options.onStage?.("Preparando a cartela de cores…");
    context = { kind: "palette" };
    newPage();
    paragraph("Cartela de cores", 22, 28, INK, bold);
    cursor -= 5;
    paragraph("Cores utilizadas nesta seleção, por tecido.", 8.8, 13, MUTED);
    cursor -= 21;
    if (!paletteGroups.length) paragraph("Sem cores selecionadas neste catálogo.", 9, 14, MUTED);
    const gap = 20;
    const width = (WIDTH - gap * 2) / 3;
    for (const group of paletteGroups) {
      const cells = group.colors.map(color => {
        const nameLines = wrapText(color.name, regular, 9, width - 32);
        const pantoneLines = settings.showPantone && color.snapshot?.pantone ? wrapText(color.snapshot.pantone, regular, 7.3, width - 32) : [];
        const hex = validSwatchHex(color.snapshot?.hex);
        const textHeight = nameLines.length * 12 + (pantoneLines.length ? 4 + pantoneLines.length * 10 : 0) + (!hex ? 14 : 0);
        return { nameLines, pantoneLines, hex, height: Math.max(26, textHeight) + 17 };
      });
      const rows = Array.from({ length: Math.ceil(cells.length / 3) }, (_, index) => {
        const row = cells.slice(index * 3, index * 3 + 3);
        return { cells: row, height: Math.max(...row.map(cell => cell.height)) };
      });
      context = { kind: "palette" };
      const fabricLines = wrapText(group.fabric, bold, 10.5, WIDTH);
      const headingHeight = fabricLines.length * 14 + 14;
      ensureSpace(headingHeight + (rows[0]?.height || 0));
      drawLines(page, fabricLines, MARGIN, cursor, bold, 10.5, 14, INK);
      cursor -= headingHeight;
      context = { kind: "palette", fabric: group.fabric };
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = rows[rowIndex];
        ensureSpace(row.height);
        row.cells.forEach((cell, column) => {
          const x = MARGIN + column * (width + gap);
          page.drawLine({ start: { x, y: cursor + 7 }, end: { x: x + width, y: cursor + 7 }, color: LINE, thickness: 0.45 });
          const fill = cell.hex ? rgb(parseInt(cell.hex.slice(1, 3), 16) / 255, parseInt(cell.hex.slice(3, 5), 16) / 255, parseInt(cell.hex.slice(5, 7), 16) / 255) : undefined;
          page.drawEllipse({ x: x + 10, y: cursor - 10, xScale: 10, yScale: 10, color: fill, borderColor: LINE, borderWidth: 0.6 });
          if (!cell.hex) page.drawLine({ start: { x: x + 4, y: cursor - 16 }, end: { x: x + 16, y: cursor - 4 }, color: LINE, thickness: 0.8 });
          drawLines(page, cell.nameLines, x + 32, cursor, regular, 9, 12, INK);
          let textTop = cursor - cell.nameLines.length * 12;
          if (cell.pantoneLines.length) { textTop -= 4; drawLines(page, cell.pantoneLines, x + 32, textTop, regular, 7.3, 10, MUTED); textTop -= cell.pantoneLines.length * 10; }
          if (!cell.hex) drawLines(page, ["Sem amostra digital"], x + 32, textTop - 4, regular, 7.2, 10, MUTED);
        });
        cursor -= row.height;
        if (rowIndex % 15 === 0) await yieldControl();
      }
      cursor -= 19;
    }
    await yieldControl();
  }

  if (settings.showSummary) {
    options.onStage?.("Preparando o resumo comercial…");
    context = { kind: "summary" };
    newPage();
    sectionLabel("CONFERÊNCIA DA SELEÇÃO");
    paragraph("Resumo comercial", 22, 28, INK, bold);
    cursor -= 8;
    paragraph(`${formatNumber(totals.references)} referências · ${formatNumber(totals.variations)} variações comerciais`, 9.2, 14, MUTED);
    cursor -= 13;
    const summaryColumns: Column[] = [
      { label: "REFERÊNCIA", width: 92, bold: true },
      { label: "DESCRIÇÃO", width: 156 },
      { label: "COR", width: WIDTH - 354 },
      { label: "QUANTIDADE", width: 106, align: "right" },
    ];
    const onSummaryPage = () => { newPage(true); tableHeader(summaryColumns); };
    tableHeader(summaryColumns);
    for (const product of catalog.items) {
      context = { kind: "summary", product };
      const variations = product.variations || [];
      if (!variations.length) tableRow(summaryColumns, [product.reference, product.name, "Não informada", "Não informada"], onSummaryPage, totals.references > 20);
      else {
        for (let index = 0; index < variations.length; index++) {
          const variation = variations[index];
          tableRow(summaryColumns, [index === 0 ? product.reference : "", index === 0 ? product.name : "", variation.color, variation.quantity === null ? "Não informada" : formatNumber(variation.quantity)], onSummaryPage, totals.variations > 30, undefined, index === variations.length - 1 ? 36 : 0);
          if (index % 30 === 0) await yieldControl();
        }
        subtotal(product, onSummaryPage);
      }
      await yieldControl();
    }
    context = { kind: "summary" };
    ensureSpace(110);
    cursor -= 12;
    page.drawLine({ start: { x: MARGIN, y: cursor }, end: { x: MARGIN + WIDTH, y: cursor }, color: HEADING, thickness: 1.2 });
    cursor -= 17;
    const hasAnyQuantity = catalog.items.some(product => product.variations?.some(variation => variation.quantity !== null));
    paragraph(totals.complete ? "TOTAL GERAL DE PEÇAS" : "QUANTIDADES DA SELEÇÃO", 8, 14, HEADING, bold);
    paragraph(hasAnyQuantity ? `${formatNumber(totals.pieces)} ${totals.complete ? "peças" : "peças informadas"}` : "Quantidades não informadas", 19, 26, HEADING, bold);
    if (!totals.complete) paragraph(`${formatNumber(totals.incompleteReferences)} referência(s) com quantidade pendente.`, 9, 13, MUTED);

  }

  const pages = document.getPages();
  for (let index = 0; index < pages.length; index++) {
    checkAbort();
    const footerPage = pages[index];
    footerPage.drawLine({ start: { x: MARGIN, y: 44 }, end: { x: PAGE_WIDTH - MARGIN, y: 44 }, color: LINE, thickness: 0.5 });
    footerPage.drawText("PLN Confecções Ltda.", { x: MARGIN, y: 29, font: regular, size: 7, color: MUTED });
    if ((settings.showColorSwatches || settings.showColorPalette) && totals.variations) footerPage.drawText("Cores digitais. Confirme a tonalidade na amostra física.", { x: MARGIN, y: 17, font: regular, size: 6.2, color: MUTED });
    const counter = `Página ${index + 1} de ${pages.length}`;
    footerPage.drawText(counter, { x: PAGE_WIDTH - MARGIN - regular.widthOfTextAtSize(counter, 7), y: 29, font: regular, size: 7, color: MUTED });
    if (index % 20 === 0) await yieldControl();
  }
  options.onStage?.("Finalizando o arquivo PDF…");
  await yieldControl();
  const bytes = await document.save({ useObjectStreams: true, addDefaultPage: false, objectsPerTick: 20 });
  checkAbort();
  return bytes;
}
