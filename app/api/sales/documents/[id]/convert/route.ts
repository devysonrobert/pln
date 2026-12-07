import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { convertSalesProposal } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => convertSalesProposal(getActor(request), (await context.params).id, await readJson(request)), 201);
}
