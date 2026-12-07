import { getActor } from "@/lib/catalog-auth";
import { receivablesApiResult } from "@/lib/receivables-api";
import { getReceivablesSection } from "@/lib/receivables-store";
import type { ReceivablesFilters } from "@/lib/receivables-types";
export const dynamic = "force-dynamic";
export async function GET(request:Request) { return receivablesApiResult(request,()=>{ const params=Object.fromEntries(new URL(request.url).searchParams);return getReceivablesSection(getActor(request),params.section||"context",params as ReceivablesFilters); }); }
