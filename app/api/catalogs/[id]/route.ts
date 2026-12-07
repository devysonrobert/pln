import { apiResult, assertSameOrigin, getActor } from "@/lib/catalog-auth";
import { deleteCatalog, getCatalog } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getCatalog(getActor(request), (await context.params).id));
}
export async function DELETE(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    assertSameOrigin(request);
    return deleteCatalog(actor, (await context.params).id);
  });
}
