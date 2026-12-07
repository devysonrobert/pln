import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { putCatalogSaveChunk } from "@/lib/catalog-selection-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ key: string; index: string }> };
export async function PUT(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    const { key, index } = await context.params;
    return putCatalogSaveChunk(actor, key, index, await readJson(request));
  });
}
