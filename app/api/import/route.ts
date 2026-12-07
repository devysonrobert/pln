import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { importProducts } from "@/lib/catalog-store";
import type { ProductInput } from "@/lib/catalog-types";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return apiResult(async () => {
    const actor = getActor(request);
    const body = await readJson<{ products: ProductInput[] }>(request);
    return importProducts(actor, body.products);
  });
}
