import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { verifyAccessRequest, withIdentity } from "../lib/access-auth";

const SIGN_IN_PATH = "/signin-with-chatgpt";
const SIGN_OUT_PATH = "/signout-with-chatgpt";
const ACCESS_LOGOUT_PATH = "/cdn-cgi/access/logout";
// Exact match only (no prefix), so encoded path tricks cannot reach other routes.
const PUBLIC_ACERVO_PHOTO = /^\/api\/acervo-publico\/photos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeReturnTo(url: URL): string {
  const value = url.searchParams.get("return_to") ?? "/";
  if (!value.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const target = new URL(value, url.origin);
    if (target.origin !== url.origin) return "/";
    if (target.pathname === SIGN_IN_PATH || target.pathname === SIGN_OUT_PATH) return "/";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/";
  }
}

function denied(status: number, reason: string): Response {
  console.warn(JSON.stringify({ event: "access_denied", status, reason }));
  return new Response(
    status === 500 ? "Acesso indisponível: configuração pendente." : "Acesso não autorizado.",
    { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

const worker = {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    // Local preview keeps the Sites mock auth plugin and connector emulation.
    if (import.meta.env.DEV) {
      let binding = ctx.props?.CONNECTORS;
      if (!binding && env.CONNECTORS) {
        const preview = env.CONNECTORS;
        const expiresAt = Date.now() + 60_000;
        binding = {
          async getContext() {
            if (Date.now() >= expiresAt) return { status: "request_context_expired" };
            return preview.getContext?.() ?? { status: "binding_unavailable" };
          },
          async invoke(connectorId, actionName, args) {
            if (Date.now() >= expiresAt) {
              return { status: "request_context_expired", message: "This request has expired. Please try again." };
            }
            return preview.invoke(connectorId, actionName, args);
          },
        };
      }
      return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
    }

    const url = new URL(request.url);
    // Server-to-server gallery feed: protected by its own read key (lib/public-acervo-access.ts),
    // never by user identity. Identity headers are stripped so it can't impersonate a user.
    // Needs an Access bypass/service-token rule for this path to reach the Worker.
    if (PUBLIC_ACERVO_PHOTO.test(url.pathname)) {
      return runWithConnectorBinding(undefined, () => handler.fetch(withIdentity(request, null), env, ctx));
    }

    // Production: every other request must carry a valid Cloudflare Access JWT.
    const auth = await verifyAccessRequest(request, env);
    if (!auth.ok) return denied(auth.status, auth.reason);

    if (url.pathname === SIGN_IN_PATH || url.pathname === "/callback") {
      return Response.redirect(new URL(safeReturnTo(url), url.origin).toString(), 302);
    }
    if (url.pathname === SIGN_OUT_PATH) {
      return Response.redirect(new URL(ACCESS_LOGOUT_PATH, url.origin).toString(), 302);
    }
    // ChatGPT app endpoint does not work behind Access; disabled until a service token is set up.
    if (url.pathname === "/mcp") return new Response("Not found", { status: 404 });

    return runWithConnectorBinding(undefined, () => handler.fetch(withIdentity(request, auth.identity), env, ctx));
  },
};

export default worker;
