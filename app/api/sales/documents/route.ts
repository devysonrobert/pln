import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { createSalesDocument, listSalesDocuments } from "@/lib/sales-store";
import { SALES_PROPOSAL_MAX_BODY_BYTES } from "@/lib/sales-types";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(() => listSalesDocuments(getActor(request), Object.fromEntries(new URL(request.url).searchParams)));
}
export async function POST(request: Request) {
  return apiResult(async () => createSalesDocument(getActor(request), await readJson(request, {
    maxBytes: SALES_PROPOSAL_MAX_BODY_BYTES,
    limitMessage: "Este documento comercial excede o tamanho permitido. Reduza as observações ou divida os itens em outro atendimento; nenhuma linha foi gravada.",
  })), 201);
}
