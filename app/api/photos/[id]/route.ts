import { apiResult, getActor } from "@/lib/catalog-auth";
import { readPhoto } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return apiResult(async () => readPhoto(getActor(request), (await context.params).id));
}
