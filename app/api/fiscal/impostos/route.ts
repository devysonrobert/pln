import { apiResult, getActor } from "@/lib/catalog-auth";
import { getTaxMonth } from "@/lib/fiscal-tax-store";

export const dynamic = "force-dynamic";

/** Read-only view over imported NF-e XMLs; it only refreshes the derived tax cache. */
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    return getTaxMonth(owner, Object.fromEntries(new URL(request.url).searchParams));
  });
}
