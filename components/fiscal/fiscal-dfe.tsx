"use client";
import { useEffect, useRef, useState } from "react";
import { CIENCIA_CONSENTS, DFE_CONSENTS, type DfeEnvironment, type ManifestRunResult, type ManifestSummary, type DfeBlock, type DfeListItem, type DfeRunResult, type DfeStatus } from "@/lib/fiscal-dfe-types";

const route = "/api/fiscal/cofre/dfe";
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const when = (value: number | string) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const day = (iso: string) => /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().join("/") : "—";
const blocks: Record<DfeBlock, string> = {
  COMPANY_INACTIVE: "A consulta exige uma empresa ativa de São Paulo.",
  CERTIFICATE_UNAVAILABLE: "Cadastre ou renove o A1 desta empresa em Empresas e certificados.",
  BRIDGE_UNAVAILABLE: "A ponte fiscal ainda não está ativada.",
  WAIT: "A SEFAZ exige aguardar antes de consultar este CNPJ de novo.",
};
const situations: Record<string, string> = { "1": "Autorizada", "2": "Denegada", "3": "Cancelada" };
type Payload = { status: DfeStatus; documents: DfeListItem[]; manifest: ManifestSummary };
const MAX_CIENCIA_BATCHES = 10;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(72_000) });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("O Cofre não confirmou a resposta.");
  const value: unknown = await response.json();
  if (!response.ok) {
    const message = value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error : "O Cofre não confirmou esta operação.";
    throw new Error(message);
  }
  return value as T;
}

/** Production reads batches until SEFAZ has nothing new (ultNSU = maxNSU), the NT wait starts, or this cap is reached. */
const MAX_BATCHES = 20;

/** Notes received from SEFAZ through the DF-e distribution. Never shows a zero total when data is missing. */
export default function FiscalDfe({ company, environment = "homologation", onSynced }: { company?: { id: string; cnpj: string; legalName: string }; environment?: DfeEnvironment; onSynced?: () => void }) {
  const production = environment === "production";
  const [progress, setProgress] = useState(""), [ciencia, setCiencia] = useState<ManifestRunResult | null>(null);
  const [data, setData] = useState<Payload | null>(null), [loadError, setLoadError] = useState("");
  const [consent, setConsent] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [result, setResult] = useState<DfeRunResult | null>(null);
  const lock = useRef(false);
  const companyId = company?.id ?? "";

  const [generation, setGeneration] = useState(0);
  const reload = () => setGeneration(value => value + 1);
  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    call<Payload>(route + "?companyId=" + encodeURIComponent(companyId) + "&environment=" + environment).then(
      value => { if (alive) { setData(value); setLoadError(""); } },
      (e: unknown) => { if (alive) { setData(null); setLoadError(e instanceof Error ? e.message : "Não foi possível ler o Cofre."); } });
    return () => { alive = false; };
  }, [companyId, generation, environment]);

  const run = async () => {
    if (lock.current || !consent || !company || !data?.status.ready) return;
    lock.current = true; setBusy(true); setError(""); setResult(null); setProgress(""); setCiencia(null);
    let total = 0, copied = 0, last: DfeRunResult | null = null;
    try {
      // Homologation: one batch per click. Production: keep reading while SEFAZ says there is more (ultNSU < maxNSU)
      // and the next call is released now; stop at the first wait, error or uncertain result. Each batch has its own id.
      for (let batch = 1; batch <= (production ? MAX_BATCHES : 1); batch++) {
        last = await call<DfeRunResult>(route, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyId: company.id, requestId: crypto.randomUUID(), consent: DFE_CONSENTS[environment], environment }) });
        total += last.stored; copied += last.vaultStored;
        if (production) setProgress(`Lote ${batch}: ${total} documento(s) recebido(s) da SEFAZ.`);
        const more = last.state === "completed" && last.lastNsu !== "" && last.maxNsu !== "" && last.lastNsu < last.maxNsu && last.nextAllowedAt <= Date.now();
        if (!more) break;
      }
      if (last) setResult({ ...last, stored: total, vaultStored: copied });
      // Production: register the ciência for the summaries (20 per batch) so SEFAZ releases the full XML in the next search.
      if (production) {
        let sum: ManifestRunResult | null = null;
        for (let batch = 1; batch <= MAX_CIENCIA_BATCHES; batch++) {
          const step = await call<ManifestRunResult>("/api/fiscal/cofre/ciencia", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ companyId: company.id, requestId: crypto.randomUUID(), consent: CIENCIA_CONSENTS[environment], environment }) });
          sum = sum ? { ...step, sent: sum.sent + step.sent, registered: sum.registered + step.registered, rejected: sum.rejected + step.rejected, unknown: sum.unknown + step.unknown } : step;
          setProgress(`Ciência da operação: ${sum.registered} registrada(s), ${sum.pending} aguardando.`);
          if (step.state !== "completed" || step.pending === 0) break;
        }
        setCiencia(sum);
      }
      setConsent(false);
      reload();
      if (copied) onSynced?.();
    } catch (e) {
      if (last) setResult({ ...last, stored: total, vaultStored: copied });
      setError(e instanceof Error ? e.message : "O Cofre não confirmou a consulta.");
      reload();
    }
    finally { lock.current = false; setBusy(false); setProgress(""); }
  };

  if (!company) return <section className="fiscal-dfe" aria-label="Notas recebidas pela SEFAZ"><p role="status">Selecione uma empresa para abrir o Cofre.</p></section>;
  const status = data?.status;
  return <section className="fiscal-dfe" aria-label="Notas recebidas pela SEFAZ">
    <header className="fiscal-dfe-head">
      <div><h3>{production ? "Notas na SEFAZ" : "Notas recebidas pela SEFAZ"}</h3><p>{production ? <>Notas emitidas contra o CNPJ {company.cnpj} (entradas), buscadas com o A1 da empresa. A SEFAZ guarda os últimos 3 meses e não devolve as notas que a própria empresa emitiu.</> : <>Distribuição de DF-e pelo CNPJ {company.cnpj}, com o A1 da empresa. Ambiente de homologação.</>}</p></div>
      <button type="button" className="button secondary" disabled={busy} onClick={reload}>Atualizar</button>
    </header>
    {!data && !loadError && <p role="status">Carregando o Cofre…</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {status && <>
      <dl className="fiscal-dfe-facts">
        <div><dt>Documentos guardados</dt><dd>{status.documents}</dd></div>
        <div><dt>Notas completas</dt><dd>{status.complete}</dd></div>
        <div><dt>Último NSU</dt><dd>{status.lastNsu}</dd></div>
        <div><dt>Próxima consulta</dt><dd>{status.waiting ? when(status.nextAllowedAt) : "Liberada"}</dd></div>
      </dl>
      {status.lastStatus && <p className="fiscal-dfe-note">Última resposta: {status.lastStatus}{status.lastMessage ? " · " + status.lastMessage : ""}</p>}
      {status.block ? <p role="status">{blocks[status.block]}{status.block === "WAIT" ? " Liberada em " + when(status.nextAllowedAt) + "." : ""}</p> : <div className="fiscal-dfe-run">
        <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} /> {production ? "Autorizo buscar agora na SEFAZ (produção), com o A1 deste CNPJ, as notas novas desde a última busca, e registrar a Ciência da Operação nas notas que vierem só em resumo." : "Autorizo consultar agora um lote de até 50 documentos em homologação com o A1 deste CNPJ."}</label>
        <button type="button" className="button" disabled={busy || !consent} onClick={() => void run()}>{busy ? "Consultando…" : "Buscar notas na SEFAZ"}</button>
      </div>}
    </>}
    {progress && <p role="status">{progress}</p>}
    {error && <p role="alert">{error}</p>}
    {result && <p role="status">{result.message}{result.status ? " (cStat " + result.status + ")" : ""}{result.stored ? " · " + result.stored + " documento(s) guardado(s)." : ""}{result.vaultStored ? " " + result.vaultStored + " XML(s) completo(s) foram para o Cofre de Notas." : ""}</p>}
    {ciencia && <p role="status">{ciencia.state === "nothing_to_send" ? "Nenhuma nota aguardando ciência." : `Ciência da operação: ${ciencia.registered} registrada(s)${ciencia.rejected ? `, ${ciencia.rejected} recusada(s) pela SEFAZ` : ""}${ciencia.unknown ? `, ${ciencia.unknown} sem confirmação (serão reenviadas)` : ""}. ${ciencia.message}`}</p>}
    {production && data?.manifest && (data.manifest.pending > 0 || data.manifest.registered > 0) && <p className="fiscal-dfe-note">Ciência registrada em {data.manifest.registered} nota(s); {data.manifest.pending} aguardando. O XML completo chega na próxima busca, liberada pela SEFAZ até 1 hora depois.</p>}
    {data && (data.documents.length === 0
      ? <p className="fiscal-dfe-empty">Nenhuma nota guardada ainda para esta empresa.</p>
      : <ul className="fiscal-dfe-list">{data.documents.map(d => <li key={d.nsu}>
          <div><strong>{d.issuerName || d.issuerCnpj || "Emitente não informado"}</strong><span>{d.key ? "Chave " + d.key : "NSU " + d.nsu}</span></div>
          <div><span>{day(d.issuedAt)}</span><span>{d.totalCents === null || d.totalCents === undefined ? "Valor não lido" : brl.format(d.totalCents / 100)}</span></div>
          <div><span className={"fiscal-dfe-tag" + (d.complete ? " is-complete" : "")}>{d.complete ? "XML completo" : "Resumo"}</span>{d.situation && <span>{situations[d.situation] ?? "Situação " + d.situation}</span>}</div>
        </li>)}</ul>)}
    {data && data.documents.some(d => !d.complete) && <p className="fiscal-dfe-note">Resumo: a SEFAZ só entrega o XML completo depois da manifestação do destinatário (Ciência da Operação).{production ? " A ciência é registrada pela busca acima." : " Em homologação a ciência não é enviada."}</p>}
  </section>;
}
