import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import { PDFDocument, PDFDict, PDFName } from "pdf-lib";

// Exercise the authored generator, then inspect real PDF bytes and extracted text.
// No browser, application data, or remote services are used by this regression test.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const modules = new Map();
function loadTs(relativePath) {
  const filename = path.resolve(root, relativePath);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = (specifier) => {
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return nativeRequire(specifier);
    const resolved = specifier.startsWith("@/")
      ? path.resolve(root, specifier.slice(2))
      : path.resolve(path.dirname(filename), specifier);
    const candidate = [resolved, resolved + ".ts", resolved + ".tsx", resolved + ".js"]
      .find((entry) => fs.existsSync(entry) && fs.statSync(entry).isFile());
    if (!candidate) throw new Error("Cannot resolve " + specifier + " from " + filename);
    return loadTs(candidate);
  };
  new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename })
    .runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}

const { buildCatalogPdf } = loadTs("lib/catalog-pdf-document.ts");
const { NEW_CATALOG_PRESENTATION, catalogColorPalette } = loadTs("lib/catalog-presentation.ts");
const regularFont = new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-Regular.ttf")));
const boldFont = new Uint8Array(fs.readFileSync(path.join(root, "public/fonts/Inter-SemiBold.ttf")));
const outputDir = path.join(root, "outputs/pdf-qa");
fs.mkdirSync(outputDir, { recursive: true });

// A small RGB PNG is sufficient to exercise image embedding without adding fixtures.
function pngImage(width, height) {
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  function chunk(type, bytes) {
    const name = Buffer.from(type);
    const length = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    crc.writeUInt32BE(crc32(Buffer.concat([name, bytes])));
    return Buffer.concat([length, name, bytes, crc]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (1 + width * 3) + 1 + x * 3;
      raw[at] = 28 + (x % 30);
      raw[at + 1] = 105 + (y % 40);
      raw[at + 2] = 76;
    }
  }
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]));
}
const png = { bytes: pngImage(30, 60), format: "png" };
const jpg = {
  format: "jpg",
  bytes: new Uint8Array(Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDgqKKK8c/UD//Z", "base64")),
};

function product(index, values = {}) {
  return {
    id: `qa-pdf-product-${index}`,
    reference: `QAPDF${String(index).padStart(4, "0")}@`,
    name: `Peça de teste ${index}`,
    category: "Camiseta",
    fabric: "Suedine",
    colors: "Marinho",
    sizes: "P, M, G, GG",
    collection: "Alto Verão 2027",
    notes: "",
    createdAt: "2026-11-10T12:00:00.000Z",
    updatedAt: "2026-11-10T12:00:00.000Z",
    photoCount: 0,
    coverUrl: null,
    photos: [],
    ...values,
  };
}
function catalog(items, values = {}) {
  return {
    id: "qa-pdf-catalog",
    name: "Catálogo de validação PLN",
    client: "Cliente de teste",
    notes: "",
    itemCount: items.length,
    coverUrl: items[0]?.coverUrl || null,
    createdAt: "2026-11-10T12:00:00.000Z",
    updatedAt: "2026-11-10T12:00:00.000Z",
    items,
    ...values,
  };
}
function photo(productId, id, view) {
  return { id, productId, filename: `${id}.png`, view, url: `/api/photos/${id}`, size: 100 };
}
const baseOptions = {
  regularFont,
  boldFont,
  loadImage: async () => null,
  yieldControl: async () => new Promise((resolve) => setImmediate(resolve)),
};
const compact = (text) => text.normalize("NFC").replace(/\s/g, "");
async function inspect(bytes, filename) {
  assert.ok(bytes instanceof Uint8Array, "Generator must return PDF bytes");
  assert.match(Buffer.from(bytes.subarray(0, 8)).toString(), /^%PDF-/);
  const file = path.join(outputDir, filename);
  fs.writeFileSync(file, bytes);
  const document = await PDFDocument.load(bytes);
  assert.ok(document.getPageCount() > 0);
  for (const page of document.getPages()) {
    const { width, height } = page.getSize();
    assert.ok(Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1, "Each page must be A4 portrait");
  }
  // Keep content-stream order: visual row order interleaves independent field columns.
  // Layout itself is reviewed from rendered PDF pages, not inferred from text extraction.
  const text = execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { document, text, file };
}
function containsText(text, value, message) {
  assert.ok(compact(text).includes(compact(value)), message || `Missing PDF text: ${value}`);
}
function imageCount(document) {
  return document.context.enumerateIndirectObjects().filter(([, object]) => {
    const dictionary = object instanceof PDFDict ? object : object?.dict;
    return dictionary instanceof PDFDict && dictionary.get(PDFName.of("Subtype"))?.toString() === "/Image";
  }).length;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("PDF preserves accented metadata, reference suffixes, technical data and image states", async () => {
  const first = product(1, {
    reference: "A2124@",
    name: "Polo piquê - ação e composição",
    category: "Polo masculina",
    fabric: "Tricot Luna",
    colors: "Off-white, carafé e açafrão",
    sizes: "P / M / G / GG",
    collection: "Coleção Alto Verão 2027",
    notes: "Observação técnica: gola 2x1, sem bolso. Não bordado; estampa puff.",
    coverUrl: "/api/photos/front-png",
    photoCount: 4,
    photos: [
      photo("qa-pdf-product-1", "front-png", "frente"),
      photo("qa-pdf-product-1", "back-jpg", "costas"),
      photo("qa-pdf-product-1", "missing", "lateral"),
      photo("qa-pdf-product-1", "detail-png", "detalhe"),
    ],
  });
  const second = product(2, { reference: "B4006#", name: "Camiseta sem foto" });
  const detail = catalog([first, second], {
    name: "Seleção verão - apresentação",
    client: "Cliente São José",
    notes: "Observações do catálogo: peças selecionadas para apresentação.",
  });
  const calls = [];
  let active = 0;
  let peak = 0;
  const bytes = await buildCatalogPdf(detail, {
    ...baseOptions,
    logo: { bytes: pngImage(110, 28), format: "png" },
    loadImage: async (url, kind, reference) => {
      calls.push({ url, kind, reference });
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active--;
      return url.endsWith("missing") ? null : url.endsWith("jpg") ? jpg : png;
    },
  });
  const { document, text } = await inspect(bytes, "catalogo-com-fotos.pdf");
  for (const value of [detail.name, detail.client, detail.notes, first.reference, first.name, first.category, first.fabric, first.colors, first.sizes, first.collection, first.notes, second.reference]) {
    containsText(text, value);
  }
  containsText(text, "Foto indisponível");
  containsText(text, "Sem foto");
  assert.ok(imageCount(document) >= 3, "Logo and successfully loaded product photos must be embedded");
  assert.equal(peak, 1, "Image processing must stay sequential to bound memory");
  assert.equal(calls.length, 4, "The cover already present in photos must not be fetched twice");
  assert.ok(calls.every((call) => call.reference === "A2124@"));
  assert.equal(calls[0].kind, "cover");
});

test("Long catalog and product notes paginate without dropping words or technical values", async () => {
  const catalogTokens = Array.from({ length: 110 }, (_, index) => `CAT${String(index).padStart(4, "0")} apresentação técnica`);
  const productTokens = Array.from({ length: 140 }, (_, index) => `OBS${String(index).padStart(4, "0")} confecção e revisão`);
  const unbrokenFabric = "TECIDOLONGO".repeat(23);
  const detail = catalog([product(1, {
    reference: "REF" + "A".repeat(76) + "#",
    name: "Descrição longa com acentuação. ".repeat(7).trim(),
    fabric: unbrokenFabric,
    colors: "CORFINAL".repeat(60),
    sizes: "TAMANHO".repeat(69),
    collection: "Coleção especial de validação - todas as informações devem permanecer.",
    notes: productTokens.join(" "),
  })], {
    name: "Catálogo para São José - seleção com título extenso. ".repeat(3).trim(),
    client: "Cliente com identificação extensa - Confecções e Comércio. ".repeat(2).trim(),
    notes: catalogTokens.join(" "),
  });
  assert.ok(detail.items[0].notes.length <= 4000 && detail.notes.length <= 4000);
  const { document, text } = await inspect(await buildCatalogPdf(detail, baseOptions), "catalogo-textos-longos.pdf");
  assert.ok(document.getPageCount() > 1, "Long notes must continue onto additional pages");
  assert.deepEqual(text.match(/CAT\d{4}/g), catalogTokens.map((value) => value.slice(0, 7)));
  assert.deepEqual(text.match(/OBS\d{4}/g), productTokens.map((value) => value.slice(0, 7)));
  containsText(text, detail.items[0].reference);
  containsText(text, unbrokenFabric, "Unbroken fabric token must wrap without truncation");
  containsText(text, detail.items[0].colors);
  containsText(text, detail.items[0].sizes);
  containsText(text, detail.items[0].collection);
});

test("A 200-reference catalog produces a valid complete PDF with monotonic progress", async () => {
  const items = Array.from({ length: 200 }, (_, index) => product(index + 1));
  const progress = [];
  const bytes = await buildCatalogPdf(catalog(items), {
    ...baseOptions,
    onProgress: (completed, total) => progress.push({ completed, total }),
  });
  const { document, text } = await inspect(bytes, "catalogo-200-referencias.pdf");
  const references = new Set(text.match(/QAPDF\d{4}@/g));
  assert.deepEqual(references, new Set(items.map((item) => item.reference)));
  assert.ok(document.getPageCount() > 1 && document.getPageCount() <= 400);
  assert.equal(progress.at(-1)?.completed, 200);
  assert.equal(progress.at(-1)?.total, 200);
  for (let index = 0; index < progress.length; index++) {
    assert.equal(progress[index].total, 200);
    assert.ok(progress[index].completed >= 0 && progress[index].completed <= 200);
    if (index) assert.ok(progress[index].completed >= progress[index - 1].completed);
  }
});

test("An already cancelled export never requests photos or returns a PDF", async () => {
  const controller = new AbortController();
  controller.abort(new DOMException("Exportação cancelada no teste", "AbortError"));
  let requests = 0;
  await assert.rejects(buildCatalogPdf(catalog([product(1, { coverUrl: "/api/photos/front" })]), {
    ...baseOptions,
    signal: controller.signal,
    loadImage: async () => { requests++; return png; },
  }), (error) => error === controller.signal.reason || error?.name === "AbortError");
  assert.equal(requests, 0);
});

test("Cancellation during photos stops subsequent loading and cannot yield a partial success", async () => {
  const controller = new AbortController();
  const first = product(1, {
    coverUrl: "/api/photos/front",
    photos: [photo("qa-pdf-product-1", "front", "frente"), photo("qa-pdf-product-1", "back", "costas"), photo("qa-pdf-product-1", "side", "lateral"), photo("qa-pdf-product-1", "detail", "detalhe")],
    photoCount: 4,
  });
  let requests = 0;
  const progress = [];
  await assert.rejects(buildCatalogPdf(catalog([first, product(2, { coverUrl: "/api/photos/second" })]), {
    ...baseOptions,
    signal: controller.signal,
    onProgress: (completed) => progress.push(completed),
    loadImage: async () => {
      requests++;
      if (requests === 2) controller.abort(new DOMException("Exportação cancelada no teste", "AbortError"));
      return png;
    },
  }), (error) => error === controller.signal.reason || error?.name === "AbortError");
  assert.equal(requests, 2);
  assert.ok(!progress.includes(2), "Cancelled catalog must not report completion");
});

test("The commercial example renders four sheets, five variations and 440 pieces", async () => {
  const items = [
    product(1, { reference: "A1341", variations: [{ color: "Preto", quantity: 120, notes: "" }, { color: "Off-white", quantity: 80, notes: "" }] }),
    product(2, { reference: "A1333", variations: [{ color: "Branco", quantity: 150, notes: "" }] }),
    product(3, { reference: "B1018@", variations: [{ color: "Marsala", quantity: 40, notes: "Cor comercial confirmada" }] }),
    product(4, { reference: "B4006#", variations: [{ color: "Marinho", quantity: 50, notes: "" }] }),
  ];
  const { document, text } = await inspect(await buildCatalogPdf(catalog(items), baseOptions), "catalogo-comercial-440-pecas.pdf");
  assert.equal(document.getPageCount(), 5, "Four reference sheets plus the commercial summary");
  for (const value of ["5 variações comerciais", "440 peças", "200 peças", "Resumo comercial", "Cor comercial confirmada"]) containsText(text, value);
  containsText(text, "01 / 4");
  assert.ok(!text.includes("quantidade pendente"));
});

test("Mixed legacy quantities are explicit and never reported as a complete total", async () => {
  const detail = catalog([
    product(1, { variations: [{ color: "Preto", quantity: 350, notes: "" }] }),
    product(2),
    product(3, { variations: [{ color: "Branco", quantity: null, notes: "A confirmar" }] }),
  ]);
  const { text } = await inspect(await buildCatalogPdf(detail, baseOptions), "catalogo-quantidades-parciais.pdf");
  containsText(text, "350 peças informadas");
  containsText(text, "2 referência(s) com quantidade pendente");
  assert.ok(!text.includes("TOTAL GERAL DE PEÇAS"));
  assert.ok(!/\b0 peças\b/.test(text));
});

test("Photo layouts honor zero-to-four choices, order and deleted preferences without fallback", async () => {
  const items = Array.from({ length: 5 }, (_, index) => {
    const id = `qa-pdf-product-${index + 1}`;
    const photos = [photo(id, `${index}-front`, "frente"), photo(id, `${index}-back`, "costas"), photo(id, `${index}-side`, "lateral"), photo(id, `${index}-other`, "outro")];
    return product(index + 1, {
      name: `${index} fotografia(s) selecionada(s)`, photoCount: 4, photos, coverUrl: photos[0].url,
      selectedPhotoIds: photos.slice(0, index).map(item => item.id).reverse(),
      category: "Alto Verão 2027", collection: "Alto Verão 2027",
      variations: [{ color: "Off-white", quantity: 120, notes: "" }, { color: "Carafé", quantity: 80, notes: "Separar para apresentação" }],
    });
  });
  items.push(product(6, { photos: [photo("qa-pdf-product-6", "unselected-front", "frente")], coverUrl: "/api/photos/unselected-front", selectedPhotoIds: ["removed-photo"], variations: [{ color: "Preto", quantity: 10, notes: "" }] }));
  const calls = [];
  const missing = [];
  const logoFile = path.join(root, "public/pln-logo-original.png");
  const bytes = await buildCatalogPdf(catalog(items, { notes: "Seleção demonstrativa para verificar diagramação, proporção e quantidades." }), {
    ...baseOptions,
    logo: { bytes: new Uint8Array(fs.readFileSync(logoFile)), format: "png" },
    loadImage: async (url, kind, reference) => { calls.push({ url, kind, reference }); return url.endsWith("side") ? jpg : png; },
    onMissingPhoto: (reference, id) => missing.push({ reference, id }),
  });
  const { document, text } = await inspect(bytes, "catalogo-grids-0-a-4-fotos.pdf");
  assert.equal(calls.length, 10);
  assert.ok(calls.every(call => !call.url.includes("unselected-front") && !call.url.includes("removed-photo")));
  assert.equal(calls.find(call => call.reference === items[2].reference)?.url, "/api/photos/2-back");
  assert.deepEqual(missing, [{ reference: items[5].reference, id: "removed-photo" }]);
  containsText(text, "Sem fotografia selecionada");
  containsText(text, "Foto indisponível");
  containsText(text, "Coleção");
  assert.ok(!text.includes("CATEGORIA / COLEÇÃO"), "Do not repeat category when it equals collection");
  assert.ok(!text.includes("Outro ângulo"));
  assert.ok(document.getPageCount() >= 7 && document.getPageCount() <= 8, "Each simple reference fits one sheet; summary may continue");
  const pageTexts = text.split("\f");
  for (let index = 0; index < 6; index++) containsText(pageTexts[index], `${String(index + 1).padStart(2, "0")} / 6`);
});

test("Long commercial rows retain every note token through table continuations", async () => {
  const noteTokens = Array.from({ length: 145 }, (_, index) => `VAR${String(index).padStart(4, "0")} revisão comercial`);
  const variations = [
    { color: "Marsala", quantity: 1234, notes: noteTokens.join(" ") },
    ...Array.from({ length: 65 }, (_, index) => ({ color: `COR${String(index).padStart(4, "0")}`, quantity: index + 1, notes: index % 4 === 0 ? "Conferir aviamento e cartela de cores." : "" })),
  ];
  assert.ok(variations[0].notes.length <= 4000);
  const { document, text } = await inspect(await buildCatalogPdf(catalog([product(1, { name: "Camiseta com seleção comercial extensa", variations })]), baseOptions), "catalogo-variacoes-extensas.pdf");
  assert.ok(document.getPageCount() >= 5);
  assert.deepEqual(text.match(/VAR\d{4}/g), noteTokens.map(value => value.slice(0, 7)));
  assert.equal(text.match(/COR\d{4}/g)?.length, 130, "Each color appears once in its sheet and once in the summary");
  containsText(text, "3.379 peças");
  containsText(text, "continuação");
  containsText(text, "RESUMO COMERCIAL · CONTINUAÇÃO");
});

test("Invalid commercial data and unsupported glyphs fail before producing a misleading PDF", async () => {
  for (const variations of [
    [{ color: "Preto", quantity: 0, notes: "" }],
    [{ color: "Preto", quantity: 1, notes: "" }, { color: " preto ", quantity: 2, notes: "" }],
    [{ color: "Preto", quantity: Number.MAX_SAFE_INTEGER, notes: "" }, { color: "Branco", quantity: 1, notes: "" }],
    [{ color: "Preto", quantity: 1, notes: "Nota com glifo não suportado: 🧵" }],
  ]) await assert.rejects(buildCatalogPdf(catalog([product(1, { variations })]), baseOptions));
});

test("10,000 variations and 200 optimized 1400-pixel photos retain all rows and measured output", async () => {
  const fixturePath = path.join(outputDir, "fixture-1400.jpg");
  if (!fs.existsSync(fixturePath)) {
    execFileSync("python3", ["-c", "from PIL import Image,ImageDraw; import sys; im=Image.effect_noise((933,1400),7).convert('RGB'); d=ImageDraw.Draw(im); d.rectangle((140,240,790,1080),outline=(34,75,57),width=12); d.text((170,280),'PLN / FIXTURE TECNICA / 1400 PX',fill=(10,25,20),stroke_width=1); im.save(sys.argv[1],quality=86,optimize=True)", fixturePath]);
  }
  const fixture = { bytes: new Uint8Array(fs.readFileSync(fixturePath)), format: "jpg" };
  const items = Array.from({ length: 200 }, (_, index) => {
    const id = `qa-pdf-product-${index + 1}`;
    const image = photo(id, `stress-${index}`, "frente");
    return product(index + 1, {
      coverUrl: image.url, photos: [image], photoCount: 1,
      variations: Array.from({ length: 50 }, (_, color) => ({ color: `VARIANTE_${String(index * 50 + color).padStart(5, "0")}`, quantity: color + 1, notes: color % 10 === 0 ? "Conferência da seleção comercial." : "" })),
    });
  });
  let calls = 0, peak = 0, active = 0;
  const started = performance.now();
  const bytes = await buildCatalogPdf(catalog(items), {
    ...baseOptions,
    loadImage: async () => { calls++; active++; peak = Math.max(peak, active); await new Promise(resolve => setImmediate(resolve)); active--; return fixture; },
  });
  const elapsedMs = Math.round(performance.now() - started);
  const generationPeakRssKiB = process.resourceUsage().maxRSS;
  const { document, text } = await inspect(bytes, "catalogo-10000-variacoes-200-fotos.pdf");
  assert.equal(calls, 200);
  assert.equal(peak, 1);
  assert.equal(text.match(/VARIANTE_\d{5}/g)?.length, 20_000);
  containsText(text, "255.000 peças");
  const metrics = { references: 200, variations: 10000, photos: calls, photoDimensions: [933, 1400], fixtureBytes: fixture.bytes.length, pdfBytes: bytes.length, pages: document.getPageCount(), durationMs: elapsedMs, generationPeakRssKiB, inspectionPeakRssKiB: process.resourceUsage().maxRSS, environment: `Node ${process.version} / local generator; no network or browser image decoding` };
  fs.writeFileSync(path.join(outputDir, "capacity-metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
  console.log("CAPACITY " + JSON.stringify(metrics));
});

test("Clean presentation respects hidden notes and keeps small saved Pantone swatches with quantities", async () => {
  const item = product(1, {
    reference: "A1018", name: "CARECA M/C", category: "CATEGORIA_INTERNA", fabric: "CANELADO TRICOT", collection: "INVERNO 2026", sizes: "P AO GG",
    notes: "NOTA_TECNICA_OCULTA 🧵", photoCount: 3,
    photos: [photo("qa-pdf-product-1", "clean-front", "frente"), photo("qa-pdf-product-1", "clean-detail", "detalhe"), photo("qa-pdf-product-1", "clean-back", "costas")],
    variations: [
      { color: "MARSALA", quantity: 300, notes: "NOTA_COMERCIAL_OCULTA 🧵", colorSnapshot: { colorId: "qa-marsala", revision: 1, name: "MARSALA", internalCode: "", pantone: "19-1534 TPG", hex: "#73282D", collection: "INVERNO 2026", origin: "Cartela fornecida" } },
      { color: "PRETO", quantity: 300, notes: "", colorSnapshot: { colorId: "qa-preto", revision: 1, name: "PRETO", internalCode: "", pantone: "", hex: "#000000", collection: "INVERNO 2026", origin: "Cartela fornecida" } },
    ],
  });
  const detail = catalog([item], { name: "PRONTA ENTREGA", client: "", notes: "NOTA_GERAL_OCULTA 🧵", presentation: { ...NEW_CATALOG_PRESENTATION, showCommercialNotes: false, showGeneralNotes: false } });
  const source = JSON.stringify(detail);
  const result = await inspect(await buildCatalogPdf(detail, { ...baseOptions, logo: { bytes: new Uint8Array(fs.readFileSync(path.join(root, "public/pln-logo-original.png"))), format: "png" }, loadImage: async () => png }), "catalogo-clean-cores.pdf");
  assert.equal(result.document.getPageCount(), 1, "Two-color selection and three portrait images fit one page without an automatic summary");
  for (const hidden of ["NOTA_TECNICA_OCULTA", "NOTA_COMERCIAL_OCULTA", "NOTA_GERAL_OCULTA", "CATEGORIA_INTERNA", "Resumo comercial", "Imagens ilustrativas", "Ficha do acervo"]) assert.ok(!result.text.includes(hidden), `Hidden/internal content leaked: ${hidden}`);
  for (const value of ["A1018", "MARSALA", "PRETO", "19-1534 TPG", "600 peças", "CANELADO TRICOT", "P AO GG"]) containsText(result.text, value);
  assert.equal(JSON.stringify(detail), source, "Rendering must not mutate saved product notes, samples or quantities");
  const switched = await inspect(await buildCatalogPdf({ ...detail, notes: "Condição comercial geral", presentation: { ...NEW_CATALOG_PRESENTATION, showPantone: false, showTechnicalNotes: true, showCommercialNotes: true, showGeneralNotes: true }, items: [{ ...item, notes: "SEM ESTAMPA", variations: item.variations.map(row => ({ ...row, notes: "Separar por cor" })) }] }, { ...baseOptions, loadImage: async () => png }), "catalogo-clean-observacoes.pdf");
  for (const value of ["SEM ESTAMPA", "Separar por cor", "Condição comercial geral"]) containsText(switched.text, value);
  assert.ok(!switched.text.includes("19-1534 TPG"), "Pantone visibility must be independent from sample visibility");
});

test("Color palette is optional, groups only selected snapshots by fabric and precedes the summary", async () => {
  const marsala = { colorId: "palette-marsala", revision: 1, name: "MARSALA DA CARTELA", internalCode: "", pantone: "19-1534 TPG", hex: "#73282D", collection: "INVERNO 2026", origin: "Amostra de teste" };
  const black = { ...marsala, colorId: "palette-black", name: "PRETO DA CARTELA", pantone: "19-0303 TCX", hex: "#252324" };
  const revised = { ...marsala, revision: 2, name: "MARSALA REVISADA", hex: "#8A363C" };
  const items = [
    product(1, { fabric: "CANELADO TRICOT", variations: [{ color: "Marsala", quantity: 120, notes: "", colorSnapshot: marsala }, { color: "Preto", quantity: 80, notes: "", colorSnapshot: black }] }),
    product(2, { fabric: " canelado  tricot ", variations: [{ color: "Marsala original", quantity: 40, notes: "", colorSnapshot: marsala }, { color: "Marsala revista", quantity: 50, notes: "", colorSnapshot: revised }, { color: "VERDE SEM AMOSTRA", quantity: null, notes: "", colorSnapshot: null }] }),
    product(3, { fabric: "MEIA MALHA", variations: [{ color: "Marsala", quantity: 10, notes: "", colorSnapshot: marsala }] }),
  ];
  const groups = catalogColorPalette(items);
  assert.deepEqual(groups.map(group => [group.fabric, group.colors.length]), [["CANELADO TRICOT", 4], ["MEIA MALHA", 1]], "One saved sample per fabric/revision; unknown colors stay neutral");
  const detail = catalog(items, { presentation: { ...NEW_CATALOG_PRESENTATION, showColorPalette: true, showSummary: true, showColorSwatches: false } });
  const original = JSON.stringify(detail);
  const enabled = await inspect(await buildCatalogPdf(detail, baseOptions), "catalogo-cartela-complementar.pdf");
  const palettePage = enabled.text.split("\f").find(page => page.includes("Cartela de cores"));
  assert.ok(palettePage);
  for (const value of ["CANELADO TRICOT", "MEIA MALHA", "19-1534 TPG", "19-0303 TCX", "VERDE SEM AMOSTRA", "Sem amostra digital", "Confirme a tonalidade na amostra física."]) containsText(palettePage, value);
  assert.equal(palettePage.match(/MARSALA DA CARTELA/g)?.length, 2, "Same sample is shown once under each selected fabric");
  assert.equal(palettePage.match(/MARSALA REVISADA/g)?.length, 1, "Distinct saved revisions remain distinct");
  assert.equal(palettePage.match(/PRETO DA CARTELA/g)?.length, 1);
  assert.ok(!palettePage.includes("Quantidade") && !palettePage.includes("peças"), "A color palette must not invent or repeat quantities");
  assert.ok(enabled.text.indexOf("Cartela de cores") > enabled.text.indexOf(items[2].reference));
  assert.ok(enabled.text.indexOf("Cartela de cores") < enabled.text.indexOf("Resumo comercial"));
  containsText(enabled.text, "300 peças informadas");
  assert.equal(JSON.stringify(detail), original, "Palette rendering must leave saved samples and quantities unchanged");
  const disabled = await inspect(await buildCatalogPdf({ ...detail, presentation: { ...detail.presentation, showColorPalette: false } }, baseOptions), "catalogo-sem-cartela-complementar.pdf");
  assert.ok(!disabled.text.includes("Cartela de cores") && !disabled.text.includes("MARSALA DA CARTELA"));
  assert.equal(enabled.document.getPageCount(), disabled.document.getPageCount() + 1);
  containsText(disabled.text, "300 peças informadas");
});

test("Color palette continuations retain every selected sample with its fabric", async () => {
  const variations = Array.from({ length: 51 }, (_, index) => ({ color: `Cor ${index}`, quantity: index + 1, notes: "", colorSnapshot: { colorId: `palette-${index}`, revision: 1, name: `AMOSTRA_${String(index).padStart(3, "0")}`, internalCode: "", pantone: "19-1534 TPG", hex: "#73282D", collection: "", origin: "Amostra de teste" } }));
  const detail = catalog([product(1, { fabric: "TECIDO DA CARTELA", variations })], { presentation: { ...NEW_CATALOG_PRESENTATION, showColorPalette: true, showPantone: false } });
  const result = await inspect(await buildCatalogPdf(detail, baseOptions), "catalogo-cartela-paginada.pdf");
  assert.equal(result.text.match(/AMOSTRA_\d{3}/g)?.length, 51);
  containsText(result.text, "CARTELA DE CORES · CONTINUAÇÃO");
  const palettePages = result.text.split("\f").filter(page => /Cartela de cores|CARTELA DE CORES/.test(page));
  assert.ok(palettePages.length >= 2);
  for (const page of palettePages) containsText(page, "TECIDO DA CARTELA");
  assert.ok(!result.text.includes("19-1534 TPG"), "The Pantone switch also applies to the complementary palette");
  containsText(result.text, "1.326 peças");
});

let failures = 0;
const selectedTests = process.env.PDF_TEST_FILTER ? tests.filter(test => test.name.toLowerCase().includes(process.env.PDF_TEST_FILTER.toLowerCase())) : tests;
for (const { name, fn } of selectedTests) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}
console.log(`${selectedTests.length - failures}/${selectedTests.length} PDF regression tests passed.`);
console.log(`Review PDFs: ${outputDir}`);
if (failures) process.exitCode = 1;
