import { apiResult, getActor } from "@/lib/catalog-auth";
import { getDashboardSection } from "@/lib/dashboard-store";
export const dynamic = "force-dynamic";
/** GET /api/dashboard?section=facets|overview|rows (+ filtros de DashboardFilters; rows exige source=commercial|finance). Somente leitura. */
export async function GET(request: Request) {
  return apiResult(() => getDashboardSection(getActor(request), Object.fromEntries(new URL(request.url).searchParams)));
}
