export class CatalogError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "CatalogError";
  }
}

export function getActor(request: Request): string {
  const id = request.headers.get("oai-authenticated-user-id");
  if (id && id.length <= 256) return id;
  // The bundler removes this branch from production builds. Preview data stays local.
  if (process.env.NODE_ENV === "development") return "local-preview";
  throw new CatalogError("Entre com sua conta ChatGPT para acessar o catálogo.", 401);
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new CatalogError("Origem da solicitação não autorizada.", 403);
  }
}

type BodyLimits = { maxBytes?: number; limitMessage?: string };

/** Enforce bytes while receiving, including requests without Content-Length. */
function limitedBody(request: Request, options: BodyLimits): ReadableStream<Uint8Array> | null {
  const maxBytes = options.maxBytes ?? 2_000_000;
  const limitMessage = options.limitMessage ?? "Este envio de dados excede o tamanho permitido. Use a importação pelo painel, que organiza os envios automaticamente.";
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid request body limit");
  if (Number(request.headers.get("content-length") || 0) > maxBytes) throw new CatalogError(limitMessage, 413);
  if (!request.body) return null;
  const reader = request.body.getReader();
  let size = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { reader.releaseLock(); controller.close(); return; }
        size += value.byteLength;
        if (size > maxBytes) {
          const error = new CatalogError(limitMessage, 413);
          controller.error(error);
          void reader.cancel(error).catch(() => {}).finally(() => reader.releaseLock());
          return;
        }
        controller.enqueue(value);
      } catch (error) { reader.releaseLock(); controller.error(error); }
    },
    async cancel(reason) { try { await reader.cancel(reason); } finally { reader.releaseLock(); } },
  });
}

export async function readRequestText(request: Request, options: BodyLimits = {}): Promise<string> {
  return new Response(limitedBody(request, options)).text();
}

export async function readMultipart(request: Request, options: BodyLimits & { contentTypeMessage?: string; invalidMessage?: string }): Promise<FormData> {
  assertSameOrigin(request);
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) throw new CatalogError(options.contentTypeMessage ?? "Envie a foto pelo formulário de upload.");
  try {
    return await new Response(limitedBody(request, options), { headers: { "Content-Type": contentType } }).formData();
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw new CatalogError(options.invalidMessage ?? "Não foi possível ler o envio da foto. Selecione o arquivo e tente novamente.");
  }
}

export async function readJson<T = Record<string, unknown>>(request: Request, options: BodyLimits = {}): Promise<T> {
  assertSameOrigin(request);
  const body = await readRequestText(request, options);
  try {
    const value = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object required");
    return value as T;
  } catch {
    throw new CatalogError("Envie um objeto JSON válido.");
  }
}

export async function apiResult(fn: () => Promise<unknown>, status = 200): Promise<Response> {
  const requestId = crypto.randomUUID(), started = performance.now();
  const headers = () => ({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-PLN-Request-Id": requestId, "Server-Timing": `application;dur=${Math.round(performance.now() - started)}` });
  try {
    const value = await fn();
    if (value instanceof Response) {
      const resultHeaders = new Headers(value.headers);
      for (const [name, content] of Object.entries(headers())) resultHeaders.set(name, content);
      return new Response(value.body, { status: value.status, statusText: value.statusText, headers: resultHeaders });
    }
    return Response.json(value, { status, headers: headers() });
  } catch (error) {
    if (error instanceof CatalogError) {
      return Response.json({ error: error.message, requestId }, { status: error.status, headers: headers() });
    }
    const messages: string[] = [];
    let cause: unknown = error;
    for (let depth = 0; depth < 4 && cause instanceof Error; depth++) { messages.push(cause.message); cause = cause.cause; }
    const message = messages.join(" ");
    if (/UNIQUE constraint failed/i.test(message)) {
      return Response.json({ error: "Já existe um registro com essa identificação. Atualize a lista e confira os dados.", requestId, code: "duplicate_identity" }, { status: 409, headers: headers() });
    }
    const transient = /SQLITE_BUSY|overload|database is locked|timed? ?out|timeout|network connection lost|object.*reset/i.test(message);
    const kind = transient ? "service_busy" : /limit|quota|too many/i.test(message) ? "service_limit" : /D1_|SQLITE_|database/i.test(message) ? "database_error" : "unexpected";
    // SQL errors can include complete statements and business values. Log only metadata.
    // Exceção controlada: só o código do D1/SQLite e um trecho de até 40 letras após "limit/exceeded/quota",
    // sem dígitos nem pontuação, para diferenciar limite diário de leituras, escritas ou CPU sem vazar valores.
    const code = message.match(/\b(?:D1_[A-Z_]+|SQLITE_[A-Z_]+)\b/)?.[0];
    const hint = kind === "service_limit" ? message.match(/\b(?:exceeded|limit|quota|too many)\b[A-Za-z ]{0,40}/i)?.[0]?.trim() : undefined;
    console.error("application.operation.failed", { requestId, kind, code, hint, durationMs: Math.round(performance.now() - started), retryable: transient });
    return Response.json({ error: `Não foi possível confirmar a operação. Atualize a lista e tente novamente. Código: ${requestId.slice(0, 8)}.`, requestId, code: kind, retryable: transient }, { status: transient || kind === "service_limit" ? 503 : 500, headers: headers() });
  }
}
