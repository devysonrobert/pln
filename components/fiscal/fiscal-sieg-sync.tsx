"use client";

import { useEffect, useRef, useState } from "react";
import { CloudDownload, LoaderCircle } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { SiegStatus, SiegSyncResult } from "@/lib/fiscal-sieg-sync";

const route = "/api/fiscal/cofre/sieg";
const CONSENT = "cofre-sieg-leitura-v1";
const stamp = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const labels = { nfe: "NF-e", cte: "CT-e", nfse: "NFS-e" } as const;
const brDay = (iso: string) => iso.split("-").reverse().join("/");

/** Capture strip of the Cofre: SIEG configuration, position per type and a bounded "sync now". */
export default function FiscalSiegSync({ onSynced }: { onSynced: () => void }) {
  const [status, setStatus] = useState<{ kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: SiegStatus }>({ kind: "loading" });
  const [consent, setConsent] = useState(false), [busy, setBusy] = useState(false), [result, setResult] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [generation, setGeneration] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    api<SiegStatus>(route, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setStatus({ kind: "ready", data }); },
      (failure: unknown) => { if (!controller.signal.aborted) setStatus({ kind: "error", message: errorText(failure) }); });
    return () => controller.abort();
  }, [generation]);

  const sync = async () => {
    if (lock.current || status.kind !== "ready") return;
    lock.current = true; setBusy(true); setResult(null);
    try {
      const response = await api<SiegSyncResult>(route, { method: "POST", body: JSON.stringify(status.data.consentGiven ? {} : { consent: CONSENT }) });
      const s = response.summary;
      setResult(response.error ? { tone: "error", text: response.error } : { tone: "ok", text: `${s.received} XML(s) lidos da SIEG: ${s.stored} novo(s), ${s.duplicates} já no Cofre${s.events ? `, ${s.events} evento(s)` : ""}${s.rejected.length ? `, ${s.rejected.length} recusado(s)` : ""}${response.outsideCompanies ? `, ${response.outsideCompanies} de outras empresas` : ""}.${response.complete ? "" : " Ainda há dias a ler: sincronize de novo."}` });
      setStatus({ kind: "ready", data: response.status }); setConsent(false);
      onSynced();
    } catch (failure) { setResult({ tone: "error", text: errorText(failure) }); }
    finally { lock.current = false; setBusy(false); }
  };

  if (status.kind === "loading") return <div className="vault-sieg" role="status"><LoaderCircle size={16} className="spin"/>Verificando a integração com a SIEG…</div>;
  if (status.kind === "error") return <div className="vault-sieg is-error" role="alert"><span>Não foi possível ler a integração com a SIEG: {status.message}</span><button type="button" className="fiscal-text-button" onClick={() => setGeneration(value => value + 1)}>Tentar de novo</button></div>;
  const data = status.data;
  if (!data.configured) return <div className="vault-sieg"><CloudDownload size={17}/><div><strong>SIEG ainda não conectada</strong><p>Enquanto isso, importe o ZIP baixado da SIEG. Para a captura automática, faltam as credenciais da API.</p></div></div>;
  const last = data.runs[0];
  return <div className="vault-sieg">
    <CloudDownload size={17}/>
    <div>
      <strong>SIEG</strong>
      <p>{last ? `Última sincronização ${stamp.format(new Date(last.startedAt))}` : "Ainda não sincronizado"} · {data.types.map(t => `${labels[t.type]} ${t.nextDay ? "até " + brDay(t.nextDay) : "—"}${t.lastState === "error" ? " (erro)" : ""}`).join(" · ")}</p>
      {data.types.some(t => t.lastState === "error" && t.lastMessage) && <p className="vault-sieg-error">{data.types.find(t => t.lastState === "error")?.lastMessage}</p>}
      {result && <p className={result.tone === "error" ? "vault-sieg-error" : "vault-sieg-ok"} role={result.tone === "error" ? "alert" : "status"}>{result.text}</p>}
      {!data.consentGiven && <label className="vault-sieg-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)}/> Autorizo o PLN a ler os XMLs da minha conta SIEG (somente leitura).</label>}
    </div>
    <button type="button" className="button secondary" disabled={busy || (!data.consentGiven && !consent)} onClick={() => void sync()}>{busy ? <><LoaderCircle size={15} className="spin"/>Sincronizando…</> : "Sincronizar agora"}</button>
  </div>;
}
