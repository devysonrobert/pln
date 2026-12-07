import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getProduct, updateProduct } from "@/lib/catalog-store";
import type { ProductInput } from "@/lib/catalog-types";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => getProduct(getActor(request), (await context.params).id));
}
export async function PATCH(request: Request, context: Context) {
  return apiResult(async () => updateProduct(getActor(request), (await context.params).id, await readJson<Partial<ProductInput>>(request)));
}
