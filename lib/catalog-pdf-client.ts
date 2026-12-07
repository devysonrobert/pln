import type { CatalogDetail } from "./catalog-types";
import type { PdfImageAsset } from "./catalog-pdf-document";

export type CatalogPdfProgress = { done: number; total: number; label: string };
export type CatalogPdfResult = { bytes: Uint8Array; missingPhotos: { reference: string; url: string }[] };

const IMAGE_TIMEOUT_MS = 15_000;
const EXPORT_TIMEOUT_MS = 180_000;
const MAX_EXPORT_TIMEOUT_MS = 600_000;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const PHOTO_BUDGET_BYTES = 64 * 1024 * 1024;

class PhotoAuthenticationError extends Error {}
class RetryableAssetError extends Error {}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Geração cancelada.", "AbortError");
}

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw abortReason(signal);
}

/** A stalled fetch, image decoder or module load must not keep the UI busy forever. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  checkCancelled(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => reject(abortReason(signal));
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

async function withDeadline<T>(parent: AbortSignal, work: (signal: AbortSignal) => Promise<T>, timeoutMs = IMAGE_TIMEOUT_MS): Promise<T> {
  checkCancelled(parent);
  const controller = new AbortController();
  const cancel = () => controller.abort(abortReason(parent));
  parent.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(() => controller.abort(new DOMException("O carregamento demorou demais.", "TimeoutError")), timeoutMs);
  try {
    return await abortable(work(controller.signal), controller.signal);
  } finally {
    window.clearTimeout(timer);
    parent.removeEventListener("abort", cancel);
  }
}

async function fetchAsset(path: string, signal: AbortSignal, maxBytes: number, timeoutMs = IMAGE_TIMEOUT_MS): Promise<Blob> {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) throw new Error("O arquivo precisa pertencer a este acervo.");
  return withDeadline(signal, async requestSignal => {
    let response: Response;
    try {
      response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: requestSignal });
    } catch (error) {
      if (requestSignal.aborted) throw abortReason(requestSignal);
      throw new RetryableAssetError(error instanceof Error ? error.message : "A conexão com o arquivo foi interrompida.");
    }
    if (response.status === 401 || response.status === 403 ||
        /text\/html/i.test(response.headers.get("content-type") || "") ||
        (response.url && new URL(response.url).origin !== window.location.origin)) {
      throw new PhotoAuthenticationError("Sua sessão expirou. Entre novamente no acervo para baixar o PDF.");
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) throw new RetryableAssetError("O arquivo está temporariamente indisponível.");
    if (!response.ok) throw new Error("Não foi possível carregar um arquivo do catálogo.");
    if (Number(response.headers.get("content-length") || 0) > maxBytes) throw new Error("O arquivo excede o tamanho permitido.");
    const blob = await response.blob();
    if (!blob.size || blob.size > maxBytes) throw new Error("O arquivo está vazio ou excede o tamanho permitido.");
    return blob;
  }, timeoutMs);
}

async function imageAsset(path: string, maxSide: number, signal: AbortSignal, isLogo = false, timeoutMs = IMAGE_TIMEOUT_MS, byteBudget = 512 * 1024): Promise<PdfImageAsset> {
  const url = new URL(path, window.location.origin);
  if (!isLogo && !/^\/api\/photos\/[^/]+$/.test(url.pathname)) throw new Error("Endereço de foto inválido.");
  const blob = await fetchAsset(path, signal, isLogo ? 1024 * 1024 : MAX_PHOTO_BYTES, timeoutMs);
  if (!/^image\/(jpeg|png|webp|svg\+xml)(;|$)/i.test(blob.type) || (!isLogo && /svg/i.test(blob.type))) {
    throw new Error("O arquivo recebido não é uma imagem compatível.");
  }
  return withDeadline(signal, async imageSignal => {
    const source = URL.createObjectURL(blob);
    const image = new Image();
    const canvas = document.createElement("canvas");
    try {
      await new Promise<void>((resolve, reject) => {
        const clean = () => { image.onload = null; image.onerror = null; imageSignal.removeEventListener("abort", cancel); };
        const cancel = () => { clean(); image.src = ""; reject(abortReason(imageSignal)); };
        image.onload = () => { clean(); resolve(); };
        image.onerror = () => { clean(); reject(new Error("Não foi possível abrir esta foto.")); };
        imageSignal.addEventListener("abort", cancel, { once: true });
        image.src = source;
        if (imageSignal.aborted) cancel();
      });
      checkCancelled(imageSignal);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error("A foto não possui dimensões válidas.");
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Não foi possível preparar as fotos neste navegador.");
      const format = isLogo ? "png" : "jpg";
      const originalSide = Math.max(image.naturalWidth, image.naturalHeight);
      let targetSide = isLogo ? maxSide : Math.min(maxSide, originalSide);
      const minimumSide = Math.min(targetSide, maxSide > 1000 ? 900 : 700);
      let quality = .86;
      // A soft image budget keeps large selections practical. Preserve a useful
      // minimum resolution/quality even when a particularly complex image exceeds it.
      for (let attempt = 0; attempt < 9; attempt++) {
        checkCancelled(imageSignal);
        const scale = targetSide / originalSide;
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const encoded = await abortable(new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(value => value ? resolve(value) : reject(new Error("Não foi possível otimizar esta foto.")), isLogo ? "image/png" : "image/jpeg", quality);
        }), imageSignal);
        if (isLogo || encoded.size <= byteBudget || attempt === 8 || (quality <= .66 && targetSide <= minimumSide)) {
          return { bytes: new Uint8Array(await encoded.arrayBuffer()), format };
        }
        if (quality > .66) quality = Math.max(.66, quality - .1);
        else { targetSide = Math.max(minimumSide, Math.round(targetSide * .82)); quality = .76; }
      }
      throw new Error("Não foi possível preparar esta fotografia.");
    } finally {
      image.src = "";
      URL.revokeObjectURL(source);
      canvas.width = canvas.height = 0;
    }
  }, timeoutMs);
}

/** Runs only after the visitor requests a PDF; heavy PDF code stays out of the initial app bundle. */
export async function generateCatalogPdf(catalog: CatalogDetail, options: {
  signal: AbortSignal;
  onProgress: (progress: CatalogPdfProgress) => void;
  timeouts?: { imageMs?: number; totalMs?: number };
}): Promise<CatalogPdfResult> {
  if (!catalog.items.length) throw new Error("Adicione referências ao catálogo antes de baixar o PDF.");
  // Detach the export from mutable React state before any await or image request.
  const snapshot: CatalogDetail = structuredClone(catalog);
  const photos = snapshot.items.reduce((sum, item) => sum + (item.selectedPhotoIds?.length ?? Math.min(4, item.photos?.length || (item.coverUrl ? 1 : 0))), 0);
  const photoWeight = snapshot.items.reduce((sum, item) => {
    const count = item.selectedPhotoIds?.length ?? Math.min(4, item.photos?.length || (item.coverUrl ? 1 : 0));
    return sum + (count ? count + 1 : 0);
  }, 0);
  const variations = snapshot.items.reduce((sum, item) => sum + (item.variations?.length || 0), 0);
  const defaultDeadline = Math.min(MAX_EXPORT_TIMEOUT_MS, Math.max(EXPORT_TIMEOUT_MS, 60_000 + photos * 1500 + variations * 8));
  const boundedTimeout = (value: number | undefined, fallback: number, maximum: number) => Number.isFinite(value) ? Math.min(maximum, Math.max(1000, value!)) : fallback;
  const imageTimeoutMs = boundedTimeout(options.timeouts?.imageMs, IMAGE_TIMEOUT_MS, 60_000);
  const exportTimeoutMs = boundedTimeout(options.timeouts?.totalMs, defaultDeadline, MAX_EXPORT_TIMEOUT_MS);
  return withDeadline(options.signal, async signal => {
    let done = 0;
    const total = snapshot.items.length;
    const missingPhotos: CatalogPdfResult["missingPhotos"] = [];
    options.onProgress({ done, total, label: "Preparando o PDF…" });
    const [renderer, regular, bold, logo] = await abortable(Promise.all([
      import("./catalog-pdf-document"),
      fetchAsset("/fonts/Inter-Regular.ttf", signal, 2 * 1024 * 1024, imageTimeoutMs),
      fetchAsset("/fonts/Inter-SemiBold.ttf", signal, 2 * 1024 * 1024, imageTimeoutMs),
      imageAsset("/pln-logo.svg", 1104, signal, true, imageTimeoutMs),
    ]), signal);
    const bytes = await renderer.buildCatalogPdf(snapshot, {
      regularFont: new Uint8Array(await regular.arrayBuffer()),
      boldFont: new Uint8Array(await bold.arrayBuffer()),
      logo,
      signal,
      loadImage: async (url, kind, reference) => {
        checkCancelled(signal);
        options.onProgress({ done, total, label: "Preparando fotos de " + reference + "…" });
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const byteBudget = Math.min(512 * 1024, PHOTO_BUDGET_BYTES * (kind === "cover" ? 2 : 1) / Math.max(1, photoWeight));
            return await imageAsset(url, kind === "cover" ? 1400 : 900, signal, false, imageTimeoutMs, byteBudget);
          } catch (error) {
            checkCancelled(signal);
            if (error instanceof PhotoAuthenticationError) throw error;
            const retryable = error instanceof RetryableAssetError || (error instanceof Error && error.name === "TimeoutError");
            if (attempt === 0 && retryable) {
              await abortable(new Promise<void>(resolve => window.setTimeout(resolve, 350)), signal);
              continue;
            }
            missingPhotos.push({ reference, url });
            return null;
          }
        }
        return null;
      },
      onMissingPhoto: (reference, photoId) => missingPhotos.push({ reference, url: `/api/photos/${encodeURIComponent(photoId)}` }),
      onProgress: completed => {
        done = completed;
        options.onProgress({ done, total, label: done === total ? "Finalizando o arquivo…" : "Montando o catálogo…" });
      },
      onStage: label => options.onProgress({ done, total, label }),
      yieldControl: async () => {
        await new Promise(resolve => window.setTimeout(resolve, 0));
        checkCancelled(signal);
      },
    });
    checkCancelled(signal);
    return { bytes, missingPhotos };
  }, exportTimeoutMs);
}
