import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { executeFinanceCommand, getFinanceSection } from "@/lib/finance-store";
import type { FinanceQuery } from "@/lib/finance-types";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return getFinanceSection(getActor(request), params.section || "titles", params as FinanceQuery);
  });
}
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    // JSON escaping can enlarge a valid 1 MiB XML. The parser separately caps XML bytes.
    const input = await readJson(request, { maxBytes: 2_200_000, limitMessage: "O envio é grande demais. Importe um XML de até 1 MiB por vez." });
    return executeFinanceCommand(owner, input);
  });
}
