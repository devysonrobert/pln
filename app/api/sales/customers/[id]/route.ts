import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getSalesCustomer, updateSalesCustomer } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getSalesCustomer(getActor(request), (await context.params).id));
}
export async function PATCH(request: Request, context: Context) {
  return apiResult(async () => updateSalesCustomer(getActor(request), (await context.params).id, await readJson(request)));
}
