import { apiResult, assertSameOrigin, getActor, readJson } from "@/lib/catalog-auth";
import { deletePhoto, updatePhotoView } from "@/lib/catalog-store";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; photoId: string }> };
export async function PATCH(request: Request, context: Context) {
  return apiResult(async () => {
    const { id, photoId } = await context.params;
    const body = await readJson<{ view: string }>(request);
    return updatePhotoView(getActor(request), id, photoId, body.view);
  });
}
export async function DELETE(request: Request, context: Context) {
  return apiResult(async () => {
    const actor = getActor(request);
    assertSameOrigin(request);
    const { id, photoId } = await context.params;
    return deletePhoto(actor, id, photoId);
  });
}
