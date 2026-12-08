import { apiResult, assertSameOrigin, CatalogError, getActor } from "@/lib/catalog-auth";
import { buildManifest, exportRows, getR2Object, listR2 } from "@/lib/migration-export";

export const dynamic = "force-dynamic";

/** Read-only, owner-scoped export used to migrate and reconcile data. GET only. */
export async function GET(request: Request) {
  return apiResult(async () => {
    assertSameOrigin(request);
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new CatalogError("Origem não autorizada.", 403);
    const owner = getActor(request);
    const url = new URL(request.url);
    const op = url.searchParams.get("op");
    switch (op) {
      case "manifest":
        return buildManifest(owner);
      case "rows":
        return exportRows(owner, url.searchParams.get("table") ?? "", Number(url.searchParams.get("after") ?? "0"));
      case "r2list":
        return listR2(owner, url.searchParams.get("prefix") ?? "", url.searchParams.get("cursor") ?? undefined);
      case "r2get":
        return getR2Object(owner, url.searchParams.get("key") ?? "");
      default:
        throw new CatalogError("Operação inválida.", 400);
    }
  });
}
