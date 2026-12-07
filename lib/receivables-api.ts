import { CatalogError } from "./catalog-auth";

/** No customer data, SQL or search terms are written to error logs. */
export async function receivablesApiResult(request: Request, operation: () => Promise<unknown>): Promise<Response> {
  const requestId = crypto.randomUUID(), start = performance.now();
  const headers = () => ({ "Cache-Control": "private, no-store", "X-PLN-Request-Id": requestId, "Server-Timing": `receivables;dur=${Math.round(performance.now()-start)}` });
  try { return Response.json(await operation(), { headers: headers() }); }
  catch (error) {
    if (error instanceof CatalogError) return Response.json({ error: error.message, requestId }, { status: error.status, headers: headers() });
    const messages:string[]=[];let cause:unknown=error;for(let i=0;i<4&&cause instanceof Error;i++){messages.push(cause.message);cause=cause.cause;}
    const text=messages.join(" ");
    const transient=/timed? ?out|timeout|SQLITE_BUSY|overload|database is locked|network connection lost/i.test(text);
    const kind=transient?"database_busy":/UNIQUE constraint/i.test(text)?"duplicate_identity":/limit|quota|too many/i.test(text)?"database_limit":/D1|SQLITE|database/i.test(text)?"database_error":"unexpected";
    console.error("receivables.operation.failed",{requestId,kind,durationMs:Math.round(performance.now()-start)});
    const message=kind==="duplicate_identity"?"Há identificadores financeiros repetidos. Confira empresa, duplicata e tipo para evitar valores em dobro.":transient?"Esta operação demorou mais que o esperado. Os dados confirmados estão preservados; tente novamente.":"Não foi possível concluir esta seção do financeiro. Tente novamente.";
    return Response.json({error:`${message} Código: ${requestId.slice(0,8)}.`,requestId,retryable:transient},{status:kind==="duplicate_identity"?409:transient||kind==="database_limit"?503:500,headers:headers()});
  }
}
