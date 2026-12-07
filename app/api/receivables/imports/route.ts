import { getActor, readJson } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { beginReceivablesImport } from "@/lib/receivables-store";
export const dynamic = "force-dynamic";
export async function POST(request:Request) { return receivablesApiResult(request,async()=>beginReceivablesImport(getActor(request),await readJson(request))); }
