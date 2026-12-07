import { apiResult, CatalogError, getActor, readMultipart } from "@/lib/catalog-auth";
import { uploadPhoto } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    const form = await readMultipart(request, { maxBytes: 16 * 1024 * 1024, limitMessage: "Cada foto pode ter até 15 MB." });
    const file = form.get("file");
    if (!file || typeof file === "string") throw new CatalogError("Escolha uma foto para enviar.");
    const filename = form.get("filename");
    return uploadPhoto(actor, (await context.params).id, file, form.get("view"), typeof filename === "string" ? filename : undefined);
  }, 201);
}
