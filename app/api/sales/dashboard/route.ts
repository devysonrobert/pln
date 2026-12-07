import { apiResult, getActor } from "@/lib/catalog-auth";
import { getSalesDashboard } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(() => getSalesDashboard(getActor(request)));
}
