import { apiResult, assertSameOrigin, CatalogError, getActor, readRequestText } from "@/lib/catalog-auth";
import { parseFiscalActivationJson } from "@/lib/fiscal-activation-crypto";
import { activateFiscalConnector, getFiscalActivationWorkspace } from "@/lib/fiscal-activation-store";
import { FISCAL_ACTIVATION_LIMITS } from "@/lib/fiscal-activation-types";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), parameters = new URL(request.url).searchParams;
    if ([...parameters.keys()].some(key => key !== "companyId") || parameters.getAll("companyId").length !== 1) throw new CatalogError("Informe somente a empresa para consultar a ativação.");
    return getFiscalActivationWorkspace(owner, parameters.get("companyId"));
  });
}
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request); assertSameOrigin(request);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) throw new CatalogError("Envie o arquivo de ativação pelo painel fiscal.");
    const text = await readRequestText(request, { maxBytes: FISCAL_ACTIVATION_LIMITS.requestBytes, limitMessage: "O arquivo de ativação excede o tamanho permitido." });
    return activateFiscalConnector(owner, parseFiscalActivationJson(text, FISCAL_ACTIVATION_LIMITS.requestBytes));
  });
}
