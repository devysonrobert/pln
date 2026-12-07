import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { createSalesCustomer, listSalesCustomers } from "@/lib/sales-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(() => listSalesCustomers(getActor(request), Object.fromEntries(new URL(request.url).searchParams)));
}
export async function POST(request: Request) {
  return apiResult(async () => createSalesCustomer(getActor(request), await readJson(request)), 201);
}
