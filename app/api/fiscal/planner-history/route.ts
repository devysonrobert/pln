import { apiResult, getActor } from "@/lib/catalog-auth";
import snapshot from "@/lib/generated/planner-fiscal-snapshot.json";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiResult(async () => {
    getActor(request);
    return snapshot;
  });
}
