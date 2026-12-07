import { getActor, readJson } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { commitReceivablesImport } from "@/lib/receivables-store";
export const dynamic = "force-dynamic";
type Context={params:Promise<{id:string}>};
export async function POST(request:Request,context:Context) { return receivablesApiResult(request,async()=>commitReceivablesImport(getActor(request),(await context.params).id,await readJson(request))); }
