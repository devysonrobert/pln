import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { changeSalesStatus } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => changeSalesStatus(getActor(request), (await context.params).id, await readJson(request)));
}
