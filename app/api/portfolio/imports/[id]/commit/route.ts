import { apiResult, assertSameOrigin, getActor } from "@/lib/catalog-auth";
import { commitPortfolioImport } from "@/lib/portfolio-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request); assertSameOrigin(request);
    return commitPortfolioImport(actor, (await context.params).id);
  });
}
