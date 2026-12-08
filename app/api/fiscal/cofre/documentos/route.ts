import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { ingestVaultXmls, listVault, parseVaultFilters, readVaultXml, vaultOverview, vaultReport, zipVault } from "@/lib/fiscal-vault-store";

export const dynamic = "force-dynamic";
const UPLOAD_BYTES = 8 * 1024 * 1024;

function companyParam(params: URLSearchParams): string {
  const values = params.getAll("companyId");
  if (values.length !== 1 || !values[0] || values[0].length > 128) throw new CatalogError("Selecione uma empresa do Cofre.");
  return values[0];
}
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\w.\-]/g, "_")}"`;

/**
 * GET ?companyId&view=overview|list|report&from&to[&type&flow&status&q&page]  → JSON or CSV
 * GET ?companyId&id=<documento>                                                → the stored XML
 */
export function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), params = new URL(request.url).searchParams, companyId = companyParam(params);
    const id = params.get("id");
    if (id !== null) {
      if (!id || id.length > 64 || params.getAll("id").length !== 1) throw new CatalogError("Documento inválido.");
      const file = await readVaultXml(owner, companyId, id);
      return new Response(file.xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": attachment(file.name) } });
    }
    const view = params.get("view") || "list", filters = parseVaultFilters(params);
    if (view === "overview") return vaultOverview(owner, companyId, filters);
    if (view === "list") return listVault(owner, companyId, filters);
    if (view === "report") { const report = await vaultReport(owner, companyId, filters); return new Response(report.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": attachment(report.name) } }); }
    throw new CatalogError("Visão do Cofre inválida.");
  });
}

/**
 * POST {action:"upload", companyId, files:[{name, xml}]}       → resumo da importação (idempotente por chave)
 * POST {action:"zip", companyId, ids:[...]} | {…, filters:{…}} → ZIP com os XMLs
 */
export function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    const body = await readJson(request, { maxBytes: UPLOAD_BYTES, limitMessage: "Envie os XMLs em partes menores (até 8 MB por vez)." });
    if (typeof body.companyId !== "string" || !body.companyId || body.companyId.length > 128) throw new CatalogError("Selecione uma empresa do Cofre.");
    if (body.action === "upload") {
      if (Object.keys(body).length !== 3 || !Array.isArray(body.files)) throw new CatalogError("Envie os arquivos XML.");
      const files = body.files.map((file: unknown) => {
        const f = file as { name?: unknown; xml?: unknown };
        if (!f || typeof f.name !== "string" || typeof f.xml !== "string" || f.name.length > 200) throw new CatalogError("Arquivo inválido no envio.");
        return { name: f.name, xml: f.xml };
      });
      return ingestVaultXmls(owner, request.headers.get("oai-authenticated-user-email") || owner, body.companyId, files, "upload");
    }
    if (body.action === "zip") {
      let input: Parameters<typeof zipVault>[2];
      if (Array.isArray(body.ids) && Object.keys(body).length === 3) input = { ids: body.ids as string[] };
      else if (body.filters && typeof body.filters === "object" && Object.keys(body).length === 3) {
        const raw = body.filters as Record<string, unknown>, params = new URLSearchParams();
        for (const [key, value] of Object.entries(raw)) { if (typeof value !== "string" && typeof value !== "number") throw new CatalogError("Filtro inválido."); params.set(key, String(value)); }
        input = { filters: parseVaultFilters(params) };
      } else throw new CatalogError("Selecione as notas para baixar.");
      const zip = await zipVault(owner, body.companyId, input);
      return new Response(new Blob([zip.bytes as Uint8Array<ArrayBuffer>]), { headers: { "Content-Type": "application/zip", "Content-Disposition": attachment(zip.name), "X-PLN-Files": String(zip.files) } });
    }
    throw new CatalogError("Operação do Cofre inválida.");
  });
}
