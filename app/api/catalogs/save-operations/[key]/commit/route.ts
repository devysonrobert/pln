import { apiResult, assertSameOrigin, getActor } from "@/lib/catalog-auth";
import { commitCatalogSave } from "@/lib/catalog-selection-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ key: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    assertSameOrigin(request);
    return commitCatalogSave(actor, (await context.params).key);
  });
}
