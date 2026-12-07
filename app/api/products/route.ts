import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { searchProducts, upsertProduct } from "@/lib/catalog-store";
import type { ProductInput } from "@/lib/catalog-types";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(() => {
    const query = new URL(request.url).searchParams;
    const refs = query.get("references");
    return searchProducts(getActor(request), {
      q: query.get("q") || undefined,
      category: query.get("category") || undefined,
      fabric: query.get("fabric") || undefined,
      collection: query.get("collection") || undefined,
      photo: query.get("photo") || undefined,
      page: Number(query.get("page") || 1),
      pageSize: Number(query.get("pageSize") || 48),
      ...(refs !== null ? { references: refs.split(/[\s,;]+/).filter(Boolean) } : {}),
    });
  });
}
export async function POST(request: Request) {
  return apiResult(async () => upsertProduct(getActor(request), await readJson<ProductInput>(request)), 201);
}
