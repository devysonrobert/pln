/** Read-only publication boundary for the independently hosted product gallery. */
export type PublicAcervoConfig = {
  ownerId?: string;
  key?: string;
};

type PhotoReader = (ownerId: string, photoId: string) => Promise<Response>;
const PHOTO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

function failure(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}

async function validKey(supplied: string, expected: string): Promise<boolean> {
  if (!supplied || supplied.length > 256) return false;
  const encoder = new TextEncoder();
  const hashes = await Promise.all([supplied, expected].map(value => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  const a = new Uint8Array(hashes[0]), b = new Uint8Array(hashes[1]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

export async function servePublicAcervoPhoto(request: Request, photoId: string, config: PublicAcervoConfig, readPhoto: PhotoReader): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return failure(405, "Método não permitido.");
  if (!config.ownerId || !config.key || config.key.length < 32) return failure(503, "Acervo público indisponível.");
  if (!await validKey(request.headers.get("x-pln-acervo-key") || "", config.key)) return failure(401, "Acesso não autorizado.");
  if (!PHOTO_ID.test(photoId)) return failure(404, "Foto não encontrada.");
  try {
    const source = await readPhoto(config.ownerId, photoId);
    const mime = (source.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!source.ok || !IMAGE_TYPES.has(mime)) {
      await source.body?.cancel();
      return failure(404, "Foto não encontrada.");
    }
    // Publish image bytes only. Original filenames, metadata and private headers stay private.
    const headers = new Headers({
      "Content-Type": mime,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    for (const key of ["content-length", "etag"]) {
      const value = source.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (request.method === "HEAD") { await source.body?.cancel(); return new Response(null, { headers }); }
    return new Response(source.body, { headers });
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error && error.status === 404 ? 404 : 503;
    return failure(status, status === 404 ? "Foto não encontrada." : "Não foi possível carregar esta foto.");
  }
}
