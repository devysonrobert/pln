import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { resolveCatalogReferences } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return apiResult(async () => {
    const actor = getActor(request);
    const value = await readJson<{ references: unknown }>(request);
    return resolveCatalogReferences(actor, value.references);
  });
}
