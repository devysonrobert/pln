import { CatalogError } from "./catalog-auth";

type FailureKind = "database_busy" | "database_timeout" | "database_limit" | "database_schema" | "database_error" | "unexpected";

/** Log only a bounded technical classification; database messages can contain SQL and customer data. */
function failureKind(error: unknown): FailureKind {
  const messages: string[] = [];
  let cause: unknown = error;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    messages.push(`${cause.name}: ${cause.message}`);
    cause = cause.cause;
  }
  const message = messages.join(" ");
  if (/exceed.*(?:daily|limit)|too many (?:sql variables|api requests)|quota|result.*too large|SQLITE_TOOBIG/i.test(message)) return "database_limit";
  if (/overload|SQLITE_BUSY|database is locked|network connection lost|reset because|object.*reset/i.test(message)) return "database_busy";
  if (/timed? ?out|timeout|time limit/i.test(message)) return "database_timeout";
  if (/no such (?:table|column)|syntax error|SQLITE_SCHEMA/i.test(message)) return "database_schema";
  if (/D1_|SQLITE_|database/i.test(message)) return "database_error";
  return "unexpected";
}

/** Keep section failures recoverable, and make production failures diagnosable without logging search terms. */
export async function portfolioApiResult(request: Request, operation: () => Promise<unknown>): Promise<Response> {
  const requestId = crypto.randomUUID();
  const start = performance.now();
  const rawSection = new URL(request.url).searchParams.get("section") || "legacy";
  const section = ["meta", "summary", "ranking", "rows", "facets", "legacy"].includes(rawSection) ? rawSection : "invalid";
  const headers = () => ({
    "Cache-Control": "private, no-store",
    "X-PLN-Request-Id": requestId,
    "Server-Timing": `portfolio;dur=${Math.round(performance.now() - start)}`,
  });
  try {
    const value = await operation();
    if (value instanceof Response) return value;
    return Response.json(value, { headers: headers() });
  } catch (error) {
    if (error instanceof CatalogError) {
      return Response.json({ error: error.message, requestId }, { status: error.status, headers: headers() });
    }
    const kind = failureKind(error);
    const transient = kind === "database_busy" || kind === "database_timeout";
    console.error("portfolio.query.failed", {
      requestId, section, kind, durationMs: Math.round(performance.now() - start), retryable: transient,
    });
    const message = transient
      ? "Esta consulta demorou mais que o esperado. Os dados estão preservados; tente carregar esta seção novamente."
      : "Não foi possível carregar esta seção da carteira. Tente novamente.";
    return Response.json({ error: `${message} Código: ${requestId.slice(0, 8)}.`, code: kind, requestId, retryable: transient }, {
      status: transient || kind === "database_limit" ? 503 : 500,
      headers: headers(),
    });
  }
}
