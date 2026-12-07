import { apiResult, CatalogError, getActor, readJson, readMultipart } from "@/lib/catalog-auth";
import { getFiscalCertificateWorkspace, unlinkFiscalCertificate, uploadFiscalCertificate } from "@/lib/fiscal-certificate-store";
import { FISCAL_CERTIFICATE_LIMITS, type FiscalCertificateUnlink } from "@/lib/fiscal-certificate-types";

export const dynamic = "force-dynamic";
export async function GET(request: Request) { return apiResult(async () => { const owner = getActor(request), params = new URL(request.url).searchParams; return getFiscalCertificateWorkspace(owner, params.get("companyId"), params.get("requestId")); }); }
async function unlink(request: Request, owner: string) {
  const body = await readJson(request, { maxBytes: 4096 });
  if (body.action !== "unlink_certificate") throw new CatalogError("Operação de certificado não reconhecida.");
  const allowed = new Set(["action", "companyId", "certificateId", "expectedRevision", "requestId"]);
  if (Object.keys(body).some(key => !allowed.has(key))) throw new CatalogError("O comando contém campos não permitidos.");
  return unlinkFiscalCertificate(owner, body as unknown as FiscalCertificateUnlink);
}
export async function DELETE(request: Request) { return apiResult(async () => unlink(request, getActor(request))); }
export async function POST(request: Request) {
  return apiResult(async () => {
    const owner = getActor(request);
    if ((request.headers.get("content-type") || "").startsWith("application/json")) return unlink(request, owner);
    const form = await readMultipart(request, { maxBytes: FISCAL_CERTIFICATE_LIMITS.multipartBytes, limitMessage: "O envio excede o limite. Selecione um certificado de até 128 KiB.", contentTypeMessage: "Envie o certificado pelo formulário.", invalidMessage: "Não foi possível ler o envio do certificado. Selecione o arquivo e tente novamente." });
    const allowed = new Set(["companyId", "expectedRevision", "requestId", "file", "password", "consentVersion", "consentAcknowledged"]);
    for (const key of form.keys()) if (!allowed.has(key) || form.getAll(key).length !== 1) throw new CatalogError("O formulário contém campos desconhecidos ou repetidos.");
    const file = form.get("file"), password = form.get("password");
    if (!(file instanceof File) || typeof password !== "string") throw new CatalogError("Selecione o certificado e informe a senha no formulário.");
    return uploadFiscalCertificate(owner, { companyId: String(form.get("companyId") ?? ""), expectedRevision: Number(form.get("expectedRevision")), requestId: String(form.get("requestId") ?? ""), file, password, consentVersion: String(form.get("consentVersion") ?? ""), consentAcknowledged: form.get("consentAcknowledged") === "true" });
  });
}
