import { env } from "cloudflare:workers";
import { readPhoto } from "@/lib/catalog-store";
import { servePublicAcervoPhoto } from "@/lib/public-acervo-access";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  return servePublicAcervoPhoto(request, (await context.params).id, {
    ownerId: env.PLN_PUBLIC_ACERVO_OWNER_ID,
    key: env.PLN_PUBLIC_ACERVO_READ_KEY,
  }, readPhoto);
}

export const HEAD = GET;
