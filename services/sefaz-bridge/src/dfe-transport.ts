import * as https from "node:https";
import { checkServerIdentity } from "node:tls";
import { DFE_ENDPOINTS, DFE_SOAP_ACTION } from "../../../lib/fiscal-dfe-protocol";
import { errorBodyHint, SEFAZ_TRUSTED_CA, SefazTransportError, systemCode, type TlsMaterial } from "./transport";
import type { TLSSocket } from "node:tls";

/** A batch of up to 50 complete NF-e XMLs: bounded well above the typical size, far below the function limits. */
export const DFE_MAX_RESPONSE = 12 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** Endpoint comes only from the fixed table (homologation or production); no URL or XML comes from the HTTP caller. */
export function createDfeTransport(requestImpl: typeof https.request = https.request, endpoints: Record<"homologation" | "production", string> = DFE_ENDPOINTS, action: string = DFE_SOAP_ACTION) {
  return async (material: TlsMaterial, soap: string, environment: "homologation" | "production"): Promise<string> => {
    const endpoint = new URL(endpoints[environment]);
    // TLS 1.2 only: the Ambiente Nacional refuses TLS 1.3 (checked 09/12 with openssl from the owner's PC) and asks for the
    // client certificate through TLS 1.2 renegotiation, which Node answers with the configured A1 (checked against openssl s_server).
    const agent = new https.Agent({ keepAlive: false, maxSockets: 1, minVersion: "TLSv1.2", maxVersion: "TLSv1.2", rejectUnauthorized: true, ca: SEFAZ_TRUSTED_CA });
    try {
      return await new Promise<string>((resolve, reject) => {
        let settled = false, size = 0;
        const chunks: Buffer[] = [];
        let request: ReturnType<typeof https.request> | undefined;
        const finish = (error?: SefazTransportError, value?: string) => {
          if (settled) return; settled = true; clearTimeout(deadline);
          if (error) { request?.destroy(); reject(error); } else resolve(value!);
        };
        const deadline = setTimeout(() => finish(new SefazTransportError("BRIDGE_TIMEOUT")), TIMEOUT_MS);
        deadline.unref();
        try {
          request = requestImpl({ protocol: "https:", hostname: endpoint.hostname, port: 443, path: endpoint.pathname,
            method: "POST", agent, servername: endpoint.hostname, minVersion: "TLSv1.2", maxVersion: "TLSv1.2", rejectUnauthorized: true,
            checkServerIdentity, cert: material.certificateChainPem, key: material.privateKeyPem,
            headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${action}"`,
              "Content-Length": Buffer.byteLength(soap), Accept: "application/soap+xml, application/xml, text/xml", "Accept-Encoding": "identity", Connection: "close" } }, response => {
            if (response.statusCode !== 200) {
              // Diagnostic only: negotiated TLS version, server header and the error page title, sanitized and capped.
              const status = "HTTP_" + String(response.statusCode ?? 0), tls = (response.socket as TLSSocket).getProtocol?.() ?? "", server = String(response.headers.server ?? "");
              const parts: Buffer[] = []; let seen = 0;
              const chain = (material.certificateChainPem.match(/BEGIN CERTIFICATE/g) ?? []).length;
              const done = () => finish(new SefazTransportError("BRIDGE_HTTP_ERROR", status, `${tls} ${endpoint.hostname} server=${server} chain=${chain} ${errorBodyHint(Buffer.concat(parts).toString("utf8"))}`));
              response.on("data", (part: Buffer) => { if (seen < 4096) { parts.push(part); seen += part.length; } else response.destroy(); });
              response.on("end", done); response.on("close", done); response.on("error", done);
              return;
            }
            const encoding = response.headers["content-encoding"];
            if (encoding && encoding !== "identity") { finish(new SefazTransportError("BRIDGE_RESPONSE_ENCODING")); response.destroy(); return; }
            if (Number(response.headers["content-length"]) > DFE_MAX_RESPONSE) { finish(new SefazTransportError("BRIDGE_RESPONSE_LIMIT")); response.destroy(); return; }
            response.on("data", (part: Buffer) => {
              if (settled) return;
              const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part); size += chunk.length;
              if (size > DFE_MAX_RESPONSE) { finish(new SefazTransportError("BRIDGE_RESPONSE_LIMIT")); response.destroy(); return; }
              chunks.push(chunk);
            });
            response.on("aborted", () => finish(new SefazTransportError("BRIDGE_TLS_ERROR")));
            response.on("error", error => finish(new SefazTransportError("BRIDGE_TLS_ERROR", systemCode(error))));
            response.on("end", () => {
              try { finish(undefined, new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))); }
              catch { finish(new SefazTransportError("BRIDGE_RESPONSE_ENCODING")); }
            });
          });
          request.on("error", error => finish(new SefazTransportError("BRIDGE_TLS_ERROR", systemCode(error))));
          request.end(soap);
        } catch { finish(new SefazTransportError("BRIDGE_TLS_ERROR")); }
      });
    } finally { agent.destroy(); }
  };
}
