import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { createCatalogFromSalesProposal } from "@/lib/sales-catalog-store";
import { bootstrapColors } from "@/lib/color-store";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  return apiResult(async () => {
    const ownerId = getActor(request);
    const input = await readJson(request);
    const { id } = await context.params;
    // Source cartelas are initialized independently; the catalog remains one atomic operation.
    await bootstrapColors(ownerId);
    return createCatalogFromSalesProposal(ownerId, id, input);
  }, 201);
}
