import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getTaxMonth, setCreditRule } from "@/lib/fiscal-tax-store";

export const dynamic = "force-dynamic";

/** Read-only view over imported NF-e XMLs; it only refreshes the derived tax cache. */
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    return getTaxMonth(owner, Object.fromEntries(new URL(request.url).searchParams));
  });
}

/** Saves the company's own input criterion for the PIS/COFINS credit estimate. */
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    return setCreditRule(owner, await readJson(request, { maxBytes: 2048 }));
  });
}
