import { getActor } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { getReceivablesImportStatus } from "@/lib/receivables-store";
export const dynamic = "force-dynamic";
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,context:Context) { return receivablesApiResult(request,async()=>getReceivablesImportStatus(getActor(request),(await context.params).id)); }
