import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getSalesDocument, updateSalesDocument } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getSalesDocument(getActor(request), (await context.params).id));
}
export async function PATCH(request: Request, context: Context) {
  return apiResult(async () => updateSalesDocument(getActor(request), (await context.params).id, await readJson(request)));
}
