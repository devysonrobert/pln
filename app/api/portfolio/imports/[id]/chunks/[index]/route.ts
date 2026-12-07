import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { putPortfolioImportChunk } from "@/lib/portfolio-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; index: string }> };
export async function PUT(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    const { id, index } = await context.params;
    return putPortfolioImportChunk(actor, id, index, await readJson(request));
  });
}
