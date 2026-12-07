import * as https from "node:https";
import { checkServerIdentity } from "node:tls";
import type { SefazStatusResult } from "../../../lib/fiscal-sefaz-types";
import { SEFAZ_STATUS_ENDPOINT, SEFAZ_STATUS_ACTION } from "../../../lib/fiscal-sefaz-types";
import { parseSefazStatusResponse } from "../../../lib/fiscal-sefaz-protocol";

export interface TlsMaterial { privateKeyPem: string; certificateChainPem: string }
export class SefazTransportError extends Error {
  constructor(readonly code: "BRIDGE_TIMEOUT" | "BRIDGE_TLS_ERROR" | "BRIDGE_HTTP_ERROR" | "BRIDGE_RESPONSE_LIMIT" | "BRIDGE_RESPONSE_ENCODING" | "BRIDGE_INVALID_RESPONSE") { super(code); this.name = "SefazTransportError"; }
}
export const STATUS_SOAP = '<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cUF>35</cUF><xServ>STATUS</xServ></consStatServ></nfeDadosMsg></soap12:Body></soap12:Envelope>';
const MAX_RESPONSE = 64 * 1024, TIMEOUT_MS = 30_000;

/** No URL, XML, redirect or TLS policy can be supplied by the HTTP caller. Injection is for local synthetic tests only. */
export function createSefazTransport(requestImpl: typeof https.request = https.request) {
  return async (material: TlsMaterial): Promise<SefazStatusResult> => {
    const startedAt = Date.now(), endpoint = new URL(SEFAZ_STATUS_ENDPOINT);
    const agent = new https.Agent({ keepAlive: false, maxSockets: 1, minVersion: "TLSv1.2", rejectUnauthorized: true });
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
