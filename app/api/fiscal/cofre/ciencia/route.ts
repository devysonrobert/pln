import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { CIENCIA_CONSENTS, isDfeEnvironment } from "@/lib/fiscal-dfe-types";
import { runCiencia } from "@/lib/fiscal-manifest-store";

export const dynamic = "force-dynamic";

/** POST {companyId, requestId, consent, environment}: Ciência da Operação for up to 20 pending notes. Needs the signed-in identity header. */
export function POST(request: Request) {
  return apiResult(async () => {
    if (!request.headers.get("oai-authenticated-user-id")) throw new CatalogError("Entre no ERP para registrar eventos na SEFAZ.", 401);
    const owner = getActor(request);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new CatalogError("Origem da solicitação não autorizada.", 403);
    const body = await readJson(request, { maxBytes: 1024 });
    const environment = body.environment;
    if (Object.keys(body).length !== 4 || !isDfeEnvironment(environment) || typeof body.companyId !== "string" || !body.companyId || body.companyId.length > 128 ||
      typeof body.requestId !== "string" || body.consent !== CIENCIA_CONSENTS[environment])
      throw new CatalogError("Selecione a empresa e confirme o registro da ciência da operação.");
    return runCiencia(owner, body.companyId, body.requestId, body.consent, environment);
  });
}
