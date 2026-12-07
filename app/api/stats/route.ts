import { apiResult, getActor } from "@/lib/catalog-auth";
import { getStats } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return apiResult(() => getStats(getActor(request))); }
