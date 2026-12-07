import type { ColorTable } from "./color-types";

export interface ColorDownload { name: string; blob: Blob }

async function imageFromBlob(blob: Blob, signal: AbortSignal): Promise<{ image: HTMLImageElement; dispose: () => void }> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const cancel = () => { clean(); image.src = ""; reject(signal.reason || new Error("Geração cancelada.")); };
      const timer = window.setTimeout(() => { clean(); image.src = ""; reject(new Error("O logotipo demorou demais para carregar.")); }, 15000);
      const clean = () => { window.clearTimeout(timer); image.onload = null; image.onerror = null; signal.removeEventListener("abort", cancel); };
      image.onload = () => { clean(); resolve(); };
      image.onerror = () => { clean(); reject(new Error("Não foi possível carregar o logotipo.")); };
      signal.addEventListener("abort", cancel, { once: true });
      image.src = url;
      if (signal.aborted) { clean(); cancel(); }
    });
    return { image, dispose: () => { image.src = ""; URL.revokeObjectURL(url); } };
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}

async function canvasBlob(canvas: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<Blob>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("A imagem demorou demais para ser preparada.")), 15000);
    canvas.toBlob(blob => { window.clearTimeout(timer); if (signal.aborted) reject(signal.reason); else if (blob) resolve(blob); else reject(new Error("Não foi possível preparar esta imagem.")); }, "image/png");
  });
}

export async function generateColorTableFiles(table: ColorTable, format: "pdf" | "png", options: { signal: AbortSignal; onProgress: (label: string) => void; headerSummary?: string; groupByCollection?: boolean }): Promise<ColorDownload[]> {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(90000)]);
  const { safeFilename } = await import("./catalog-client");
  const fetchAsset = async (path: string) => {
    const response = await fetch(path, { credentials: "same-origin", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
    if (!response.ok || /text\/html/.test(response.headers.get("content-type") || "")) throw new Error("Não foi possível carregar os recursos da tabela. Atualize a página e tente novamente.");
    return response.blob();
  };
  options.onProgress("Preparando a tabela…");
  const [renderer, regularBlob, boldBlob, logoBlob] = await Promise.all([
    import("./color-export-document"), fetchAsset("/fonts/Inter-Regular.ttf"), fetchAsset("/fonts/Inter-SemiBold.ttf"), fetchAsset("/pln-logo.svg"),
  ]);
  signal.throwIfAborted();
  const logo = await imageFromBlob(logoBlob, signal);
  const logoCanvas = document.createElement("canvas");
  logoCanvas.width = 900;
  logoCanvas.height = Math.max(1, Math.round(900 * logo.image.naturalHeight / logo.image.naturalWidth));
  const logoContext = logoCanvas.getContext("2d");
  if (!logoContext) { logo.dispose(); throw new Error("Seu navegador não conseguiu preparar a tabela."); }
  logoContext.drawImage(logo.image, 0, 0, logoCanvas.width, logoCanvas.height);
  try {
    const logoPng = new Uint8Array(await (await canvasBlob(logoCanvas, signal)).arrayBuffer());
    const regular = new Uint8Array(await regularBlob.arrayBuffer());
    const bold = new Uint8Array(await boldBlob.arrayBuffer());
    const snapshot = structuredClone(table);
    const { document: pdf, pages } = await renderer.prepareColorTableDocument(snapshot, { regular, bold, logo: logoPng, signal, headerSummary: options.headerSummary, groupByCollection: options.groupByCollection });
    signal.throwIfAborted();
    const name = safeFilename(snapshot.name);
    if (format === "pdf") {
      options.onProgress("Finalizando PDF…");
      return [{ name: `${name}.pdf`, blob: new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }) }];
    }
    const fonts = [new FontFace("PLNColorExport", regular, { weight: "400" }), new FontFace("PLNColorExport", bold, { weight: "600" })];
    const files: ColorDownload[] = [];
    try {
      await Promise.race([Promise.all(fonts.map(font => font.load().then(loaded => document.fonts.add(loaded)))), new Promise((_, reject) => window.setTimeout(() => reject(new Error("As fontes demoraram demais para carregar.")), 15000))]);
      for (let index = 0; index < pages.length; index++) {
        signal.throwIfAborted();
        options.onProgress(`Preparando imagem ${index + 1} de ${pages.length}…`);
        const canvas = document.createElement("canvas");
        const scale = 2.5;
        canvas.width = Math.ceil(renderer.COLOR_PAGE_WIDTH * scale);
        canvas.height = Math.ceil(renderer.COLOR_PAGE_HEIGHT * scale);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Não foi possível preparar as imagens da tabela.");
        context.scale(scale, scale);
        context.fillStyle = "#FFFFFF";
        context.fillRect(0, 0, renderer.COLOR_PAGE_WIDTH, renderer.COLOR_PAGE_HEIGHT);
        context.textBaseline = "alphabetic";
        for (const op of pages[index].operations) {
          if (op.kind === "text") {
            context.font = `${op.bold ? 600 : 400} ${op.size}px PLNColorExport`;
            context.fillStyle = op.color;
            context.fillText(op.text, op.x, op.y + op.size);
          } else if (op.kind === "line") {
            context.beginPath(); context.moveTo(op.x, op.y); context.lineTo(op.x + op.width, op.y); context.lineWidth = .6; context.strokeStyle = op.color; context.stroke();
          } else if (op.kind === "rect") {
            context.fillStyle = op.fill; context.fillRect(op.x, op.y, op.width, op.height);
            if (op.border) { context.strokeStyle = op.border; context.lineWidth = .5; context.strokeRect(op.x, op.y, op.width, op.height); }
          } else {
            const ratio = Math.min(op.width / logo.image.naturalWidth, op.height / logo.image.naturalHeight);
            context.drawImage(logo.image, op.x, op.y, logo.image.naturalWidth * ratio, logo.image.naturalHeight * ratio);
          }
        }
        files.push({ name: `${name}-${String(index + 1).padStart(2, "0")}.png`, blob: await canvasBlob(canvas, signal) });
        canvas.width = canvas.height = 0;
        await new Promise(resolve => window.setTimeout(resolve, 0));
      }
    } finally { fonts.forEach(font => document.fonts.delete(font)); }
    return files;
  } finally { logo.dispose(); logoCanvas.width = logoCanvas.height = 0; }
}
