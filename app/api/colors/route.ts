import { apiResult, getActor, readJson } from "@/lib/catalog-auth";
import { getColorWorkspace, mutateColors } from "@/lib/color-store";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(() => getColorWorkspace(getActor(request)));
}
export async function POST(request: Request) {
  return apiResult(async () => mutateColors(getActor(request), await readJson(request, {
    maxBytes: 8 * 1024 * 1024,
    limitMessage: "O envio de cores excede 8 MiB de dados. Use um CSV de até 5 MB e 1.000 linhas; reduza as observações ou divida o arquivo.",
  })));
}
