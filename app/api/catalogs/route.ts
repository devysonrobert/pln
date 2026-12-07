import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { createCatalog, listCatalogs, type CatalogInput } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => ({ catalogs: await listCatalogs(getActor(request)) }));
}
export async function POST(request: Request) {
  return apiResult(async () => createCatalog(getActor(request), await readJson<CatalogInput>(request)), 201);
}
