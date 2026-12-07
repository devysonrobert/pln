import { apiResult, assertSameOrigin, getActor } from "@/lib/catalog-auth";
import { removeCatalogItem } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; productId: string }> };
export async function DELETE(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    assertSameOrigin(request);
    const { id, productId } = await context.params;
    return removeCatalogItem(actor, id, productId);
  });
}
