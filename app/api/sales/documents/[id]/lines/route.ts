import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getSalesLines, updateSalesLines } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getSalesLines(getActor(request), (await context.params).id, Object.fromEntries(new URL(request.url).searchParams)));
}
export async function PATCH(request: Request, context: Context) {
  return apiResult(async () => updateSalesLines(getActor(request), (await context.params).id, await readJson(request)));
}
