import { apiResult, assertSameOrigin, getActor } from "@/lib/catalog-auth";
import { discardCatalogSave, getCatalogSaveStatus } from "@/lib/catalog-selection-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ key: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getCatalogSaveStatus(getActor(request), (await context.params).key));
}
export async function DELETE(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    assertSameOrigin(request);
    return discardCatalogSave(actor, (await context.params).key);
  });
}
