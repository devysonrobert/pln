import { apiResult, getActor } from "@/lib/catalog-auth";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return apiResult(async () => {
    const actor = getActor(request);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pln-catalog-draft:v1:" + actor));
    const scope = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return { scope };
  });
}
