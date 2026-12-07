import { apiResult, getActor } from "@/lib/catalog-auth";
import { getPortfolioImportStatus } from "@/lib/portfolio-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getPortfolioImportStatus(getActor(request), (await context.params).id));
}
