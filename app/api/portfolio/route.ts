import { getActor } from "@/lib/catalog-auth";
import { getPortfolioDashboard, getPortfolioSection } from "@/lib/portfolio-store";
import { portfolioApiResult } from "@/lib/portfolio-api";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return portfolioApiResult(request, () => {
    const ownerId = getActor(request);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return params.section ? getPortfolioSection(ownerId, params) : getPortfolioDashboard(ownerId, params);
  });
}
