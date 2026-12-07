import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { getFiscalSefazWorkspace, testFiscalSefazStatus } from "@/lib/fiscal-sefaz-store";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), parameters = new URL(request.url).searchParams;
    if ([...parameters.keys()].some(key => !["companyId", "requestId"].includes(key)) || [...parameters.keys()].some(key => parameters.getAll(key).length !== 1)) throw new CatalogError("Parâmetros de consulta inválidos.");
    return getFiscalSefazWorkspace(owner, parameters.get("companyId"), parameters.get("requestId") ?? undefined);
  });
}
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    const input = await readJson(request, { maxBytes: 4096, limitMessage: "Esta consulta recebe apenas a empresa e sua autorização de uso do certificado." });
    return testFiscalSefazStatus(owner, input);
  });
}
