import { apiResult, CatalogError, getActor } from "@/lib/catalog-auth";
import { getFiscalActivationPublicRecipient } from "@/lib/fiscal-activation-store";
import { buildFiscalBootstrapPackage } from "@/lib/fiscal-bootstrap-package";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request), parameters = new URL(request.url).searchParams;
    if ([...parameters.keys()].some(key => key !== "companyId") || parameters.getAll("companyId").length !== 1) throw new CatalogError("Informe a empresa para preparar o pacote de ativação.");
    // This helper authorizes the company before checking activation readiness and
    // returns only the public recipient, never server-side private key material.
    const recipient = await getFiscalActivationPublicRecipient(owner, parameters.get("companyId"));
    const archive = await buildFiscalBootstrapPackage(recipient.publicKeyPem, recipient.publicKeyFingerprintSha256, recipient.ownerScope, recipient.siteId);
    return new Response(new Uint8Array(archive.bytes), { headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${archive.filename}"`,
      "Content-Length": String(archive.bytes.byteLength),
      "X-PLN-Package-SHA256": archive.sha256,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  });
}
