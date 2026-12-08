import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { getSiegStatus, runSiegSync } from "@/lib/fiscal-sieg-sync";

export const dynamic = "force-dynamic";

/** GET: whether the SIEG integration is configured, position per document type and the latest runs. */
export function GET(request: Request) {
  return apiResult(async () => getSiegStatus(getActor(request)));
}

/** POST {consent?, start?}: one bounded synchronization round with the SIEG account. Requires the real session identity. */
export function POST(request: Request) {
  return apiResult(async () => {
    if (!request.headers.get("oai-authenticated-user-id")) throw new CatalogError("Entre no ERP para sincronizar com a SIEG.", 401);
    const owner = getActor(request);
    const body = await readJson(request, { maxBytes: 1024 });
    if (Object.keys(body).some(key => key !== "consent" && key !== "start") || (body.consent !== undefined && typeof body.consent !== "string") || (body.start !== undefined && typeof body.start !== "string"))
      throw new CatalogError("Pedido de sincronização inválido.");
    return runSiegSync(owner, request.headers.get("oai-authenticated-user-email") || owner, { consent: body.consent as string | undefined, start: body.start as string | undefined });
  });
}
