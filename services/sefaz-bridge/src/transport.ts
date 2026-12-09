import * as https from "node:https";
import { checkServerIdentity, rootCertificates } from "node:tls";
import { SEFAZ_EXTRA_ROOTS } from "./sefaz-extra-roots";
import type { SefazStatusResult } from "../../../lib/fiscal-sefaz-types";
import { SEFAZ_STATUS_ENDPOINT, SEFAZ_STATUS_ACTION } from "../../../lib/fiscal-sefaz-types";
import { parseSefazStatusResponse } from "../../../lib/fiscal-sefaz-protocol";

export interface TlsMaterial { privateKeyPem: string; certificateChainPem: string }
export class SefazTransportError extends Error {
  /** detail: a Node system code (e.g. UNABLE_TO_VERIFY_LEAF_SIGNATURE) or an HTTP status, for the operational log only. */
  /** hint: short sanitized text for the operational log only (TLS version, server status title); never request data. */
  constructor(readonly code: "BRIDGE_TIMEOUT" | "BRIDGE_TLS_ERROR" | "BRIDGE_HTTP_ERROR" | "BRIDGE_RESPONSE_LIMIT" | "BRIDGE_RESPONSE_ENCODING" | "BRIDGE_INVALID_RESPONSE", readonly detail = "", readonly hint = "") { super(code); this.name = "SefazTransportError"; }
}
/** Keeps only letters, digits and basic punctuation, collapsed and capped: safe to log, enough to read an IIS/proxy error title. */
export function safeHint(value: string, max = 160): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .,:;()/_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
/** Title or first heading of an HTML/XML error body, else its first words. */
export function errorBodyHint(body: string): string {
  const title = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(body)?.[1] ?? /<h[12][^>]*>([\s\S]{0,300}?)<\/h[12]>/i.exec(body)?.[1] ?? /<(?:\w+:)?Text[^>]*>([\s\S]{0,300}?)<\//i.exec(body)?.[1];
  return safeHint((title ?? body.replace(/<[^>]*>/g, " ")).slice(0, 400));
}
/** Node's own error code, when it is a plain constant; never the message (which may echo server data). */
export function systemCode(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code : "";
}
/**
 * Trust store for the SEFAZ endpoints: the public roots shipped with Node plus the extra roots in sefaz-extra-roots.ts.
 * Passing `ca` replaces Node's default list, so both are always included.
 */
export const SEFAZ_TRUSTED_CA: string[] = [...rootCertificates, ...SEFAZ_EXTRA_ROOTS];
export const STATUS_SOAP = '<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cUF>35</cUF><xServ>STATUS</xServ></consStatServ></nfeDadosMsg></soap12:Body></soap12:Envelope>';
const MAX_RESPONSE = 64 * 1024, TIMEOUT_MS = 30_000;

/** No URL, XML, redirect or TLS policy can be supplied by the HTTP caller. Injection is for local synthetic tests only. */
export function createSefazTransport(requestImpl: typeof https.request = https.request) {
  return async (material: TlsMaterial): Promise<SefazStatusResult> => {
    const startedAt = Date.now(), endpoint = new URL(SEFAZ_STATUS_ENDPOINT);
    const agent = new https.Agent({ keepAlive: false, maxSockets: 1, minVersion: "TLSv1.2", rejectUnauthorized: true, ca: SEFAZ_TRUSTED_CA });
    try {
      const xml = await new Promise<string>((resolve, reject) => {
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
            method: "POST", agent, servername: endpoint.hostname, minVersion: "TLSv1.2", rejectUnauthorized: true,
            checkServerIdentity, cert: material.certificateChainPem, key: material.privateKeyPem,
            headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${SEFAZ_STATUS_ACTION}"`,
              "Content-Length": Buffer.byteLength(STATUS_SOAP), Accept: "application/soap+xml, application/xml, text/xml", "Accept-Encoding": "identity", Connection: "close" } }, response => {
            if (response.statusCode !== 200) { finish(new SefazTransportError("BRIDGE_HTTP_ERROR")); response.destroy(); return; }
            const encoding = response.headers["content-encoding"];
            if (encoding && encoding !== "identity") { finish(new SefazTransportError("BRIDGE_RESPONSE_ENCODING")); response.destroy(); return; }
            if (Number(response.headers["content-length"]) > MAX_RESPONSE) { finish(new SefazTransportError("BRIDGE_RESPONSE_LIMIT")); response.destroy(); return; }
            response.on("data", (part: Buffer) => {
              if (settled) return;
              const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part); size += chunk.length;
              if (size > MAX_RESPONSE) { finish(new SefazTransportError("BRIDGE_RESPONSE_LIMIT")); response.destroy(); return; }
              chunks.push(chunk);
            });
            response.on("aborted", () => finish(new SefazTransportError("BRIDGE_TLS_ERROR")));
            response.on("error", () => finish(new SefazTransportError("BRIDGE_TLS_ERROR")));
            response.on("end", () => {
              try { finish(undefined, new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))); }
              catch { finish(new SefazTransportError("BRIDGE_RESPONSE_ENCODING")); }
            });
          });
          request.on("error", () => finish(new SefazTransportError("BRIDGE_TLS_ERROR")));
          request.end(STATUS_SOAP);
        } catch { finish(new SefazTransportError("BRIDGE_TLS_ERROR")); }
      });
      try { return parseSefazStatusResponse(xml, Date.now() - startedAt, new Date()); }
      catch { throw new SefazTransportError("BRIDGE_INVALID_RESPONSE"); }
    } finally { agent.destroy(); }
  };
}
