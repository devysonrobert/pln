import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { executeFiscalCommand, getFiscalCompany, listFiscalCompanies } from "@/lib/fiscal-store";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), params = Object.fromEntries(new URL(request.url).searchParams);
    if (params.section && params.section !== "companies") throw new CatalogError("Seção fiscal não disponível.");
    return params.id ? { company: await getFiscalCompany(owner, params.id) } : listFiscalCompanies(owner, params);
  });
}
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), input = await readJson(request, { maxBytes: 16_384, limitMessage: "Envie somente os dados cadastrais da empresa. Certificado e senha não são recebidos por este formulário." });
    return executeFiscalCommand(owner, input);
  });
}
