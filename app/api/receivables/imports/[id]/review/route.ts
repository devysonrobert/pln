import { getActor } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { reviewReceivablesImport } from "@/lib/receivables-store";
export const dynamic = "force-dynamic";
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,context:Context) { return receivablesApiResult(request,async()=>reviewReceivablesImport(getActor(request),(await context.params).id)); }
