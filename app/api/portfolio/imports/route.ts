import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { beginPortfolioImport } from "@/lib/portfolio-store";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return apiResult(async () => beginPortfolioImport(getActor(request), await readJson(request)), 201);
}
