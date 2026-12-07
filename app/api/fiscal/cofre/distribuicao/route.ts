import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { checkDistribution, readDistributionReceipt, runDistribution } from "@/lib/fiscal-distribution-store";
import { DISTRIBUTION_CONSENT } from "@/lib/fiscal-distribution-types";

export const dynamic = "force-dynamic";
function actor(request: Request) {
  if (!request.headers.get("oai-authenticated-user-id")) throw new CatalogError("Entre no ERP para consultar a SEFAZ.",401);
  return getActor(request);
}
export function GET(request:Request) {
  return apiResult(async () => {
    const owner = actor(request), params = new URL(request.url).searchParams;
    const company = params.get("companyId");
    if (!company || company.length>128 || params.getAll("companyId").length!==1 ||
       [...params.keys()].some(k=>k!=="companyId" && k!=="requestId") || params.getAll("requestId").length>1) throw new CatalogError("Selecione uma empresa do ERP.");
    return params.has("requestId") ? readDistributionReceipt(owner,company,params.get("requestId")!) : checkDistribution(owner,company);
  });
}
export function POST(request:Request) {
  return apiResult(async () => {
    const owner = actor(request);
    if (request.headers.get("origin")!==new URL(request.url).origin) throw new CatalogError("Origem da solicitação não autorizada.",403);
    const body = await readJson(request,{maxBytes:1024});
    if (Object.keys(body).length!==3 || typeof body.companyId!=="string" || !body.companyId || body.companyId.length>128 ||
      typeof body.requestId!=="string" || body.consent!==DISTRIBUTION_CONSENT) throw new CatalogError("Selecione a empresa e confirme a consulta de distribuição em homologação.");
    return runDistribution(owner,body.companyId,body.requestId,body.consent);
  });
}
