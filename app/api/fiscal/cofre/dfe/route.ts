import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { getDfeStatus, listDfeDocuments, runDfe } from "@/lib/fiscal-dfe-store";
import { DFE_CONSENT } from "@/lib/fiscal-dfe-types";

export const dynamic = "force-dynamic";

/** Reading uses the normal session. Consulting SEFAZ also requires the authenticated identity header, never the local preview fallback. */
function actor(request: Request, consulting = false) {
  if (consulting && !request.headers.get("oai-authenticated-user-id")) throw new CatalogError("Entre no ERP para consultar a SEFAZ.", 401);
  return getActor(request);
}

/** GET ?companyId=…: position of the NSU cursor plus the latest documents kept in the Cofre (homologation). */
export function GET(request: Request) {
  return apiResult(async () => {
    const owner = actor(request), params = new URL(request.url).searchParams;
    const companyId = params.get("companyId");
    if (!companyId || companyId.length > 128 || params.getAll("companyId").length !== 1 || [...params.keys()].some(key => key !== "companyId"))
      throw new CatalogError("Selecione uma empresa do ERP.");
    const [status, documents] = await Promise.all([getDfeStatus(owner, companyId), listDfeDocuments(owner, companyId, 100)]);
    return { status, documents };
  });
}

/** POST {companyId, requestId, consent}: one distNSU batch, idempotent by requestId. */
export function POST(request: Request) {
  return apiResult(async () => {
    const owner = actor(request, true);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new CatalogError("Origem da solicitação não autorizada.", 403);
    const body = await readJson(request, { maxBytes: 1024 });
    if (Object.keys(body).length !== 3 || typeof body.companyId !== "string" || !body.companyId || body.companyId.length > 128 ||
      typeof body.requestId !== "string" || body.consent !== DFE_CONSENT)
      throw new CatalogError("Selecione a empresa e confirme a consulta de documentos em homologação.");
    return runDfe(owner, body.companyId, body.requestId, body.consent);
  });
}
