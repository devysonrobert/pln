import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { addCatalogItems } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    const body = await readJson<{ productIds: string[] }>(request);
    return addCatalogItems(actor, (await context.params).id, body.productIds);
  });
}
