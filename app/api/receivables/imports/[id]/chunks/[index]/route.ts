import { getActor, readJson } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { putReceivablesChunk } from "@/lib/receivables-store";
import { RECEIVABLES_LIMITS } from "@/lib/receivables-types";
export const dynamic = "force-dynamic";
type Context={params:Promise<{id:string;index:string}>};
export async function PUT(request:Request,context:Context) { return receivablesApiResult(request,async()=>{const {id,index}=await context.params;return putReceivablesChunk(getActor(request),id,index,await readJson(request,{maxBytes:RECEIVABLES_LIMITS.chunkBytes}));}); }
