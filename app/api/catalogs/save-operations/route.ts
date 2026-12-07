import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { beginCatalogSave } from "@/lib/catalog-selection-store";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return apiResult(async () => beginCatalogSave(getActor(request), await readJson(request)), 201);
}
