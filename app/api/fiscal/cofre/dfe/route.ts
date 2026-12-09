import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { getDfeStatus, listDfeDocuments, runDfe } from "@/lib/fiscal-dfe-store";
import { getManifestSummary } from "@/lib/fiscal-manifest-store";
import { DFE_CONSENTS, isDfeEnvironment } from "@/lib/fiscal-dfe-types";

export const dynamic = "force-dynamic";

/** Reading uses the normal session. Consulting SEFAZ also requires the authenticated identity header, never the local preview fallback. */
function actor(request: Request, consulting = false) {
  if (consulting && !request.headers.get("oai-authenticated-user-id")) throw new CatalogError("Entre no ERP para consultar a SEFAZ.", 401);
  return getActor(request);
}

/** GET ?companyId=…&environment=homologation|production: NSU position plus the latest documents of that environment. */
export function GET(request: Request) {
  return apiResult(async () => {
    const owner = actor(request), params = new URL(request.url).searchParams;
    const companyId = params.get("companyId"), environment = params.get("environment") ?? "homologation";
    if (!companyId || companyId.length > 128 || params.getAll("companyId").length !== 1 || params.getAll("environment").length > 1 || [...params.keys()].some(key => key !== "companyId" && key !== "environment"))
      throw new CatalogError("Selecione uma empresa do ERP.");
    if (!isDfeEnvironment(environment)) throw new CatalogError("Ambiente da SEFAZ inválido.");
    const [status, documents, manifest] = await Promise.all([getDfeStatus(owner, companyId, environment), listDfeDocuments(owner, companyId, 100, environment), getManifestSummary(owner, companyId, environment)]);
    return { status, documents, manifest };
  });
}

/** POST {companyId, requestId, consent, environment?}: one distNSU batch, idempotent by requestId; consent is per environment. */
export function POST(request: Request) {
  return apiResult(async () => {
    const owner = actor(request, true);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new CatalogError("Origem da solicitação não autorizada.", 403);
    const body = await readJson(request, { maxBytes: 1024 });
    const environment = body.environment ?? "homologation", keys = Object.keys(body).filter(key => key !== "environment");
    if (!isDfeEnvironment(environment) || keys.length !== 3 || typeof body.companyId !== "string" || !body.companyId || body.companyId.length > 128 ||
      typeof body.requestId !== "string" || body.consent !== DFE_CONSENTS[environment])
      throw new CatalogError("Selecione a empresa e confirme a busca de documentos na SEFAZ.");
    return runDfe(owner, body.companyId, body.requestId, body.consent, environment);
  });
}
