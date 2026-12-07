"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, Cloud, History, Info, KeyRound, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { Modal } from "@/components/catalog/ui";
import FiscalActivationPanel from "./fiscal-activation-panel";
import { api, errorText } from "@/lib/catalog-client";
import type { FiscalCompany } from "@/lib/fiscal-types";
import { SEFAZ_CONNECTION_VERSION, SEFAZ_CONSENT_VERSION, type FiscalSefazCheck, type FiscalSefazTestCommand, type FiscalSefazWorkspace } from "@/lib/fiscal-sefaz-types";

type Props = {
  company: FiscalCompany;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenCertificate: (company: FiscalCompany) => void;
};
type Reconciliation = "none" | "needed" | "not_found" | "processing";
const endpoint = "/api/fiscal/connection";
const dates = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const dateLabel = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? dates.format(new Date(value)) : "Não informado";
const cnpjLabel = (value: string) => value.replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const countdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// This consultation has its own deadline. The shared JSON helper expires in 30s.
// A timeout never starts another POST; the caller reconciles the same request by GET.
async function sendStatusTest(command: FiscalSefazTestCommand, external: AbortSignal): Promise<FiscalSefazWorkspace> {
  const controller = new AbortController();
  const cancel = () => controller.abort(external.reason || new DOMException("Consulta interrompida.", "AbortError"));
  external.addEventListener("abort", cancel, { once: true });
  if (external.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException("O tempo de resposta da consulta foi excedido.", "TimeoutError")), 55_000);
  const bounded = <T,>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(controller.signal.reason); };
    const cleanup = () => controller.signal.removeEventListener("abort", abort);
    work.then(value => { cleanup(); resolve(value); }, failure => { cleanup(); reject(failure); });
    controller.signal.addEventListener("abort", abort, { once: true });
    if (controller.signal.aborted) abort();
  });
  try {
    controller.signal.throwIfAborted();
    const response = await bounded(fetch(endpoint, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command), signal: controller.signal }));
    if (response.status === 401) throw new Error("Entre novamente com sua conta para consultar a conexão fiscal.");
    if (!/application\/(?:[a-z0-9.+-]+\+)?json/i.test(response.headers.get("Content-Type") || "")) throw new Error("O sistema não retornou o resultado esperado. Confira o status antes de tentar novamente.");
    const payload = await bounded(response.json());
    if (!response.ok) throw new Error(payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : "Não foi possível concluir a consulta. Confira o status desta tentativa.");
    return payload as FiscalSefazWorkspace;
  } catch (failure) {
    if (controller.signal.aborted) {
      if (controller.signal.reason instanceof Error && controller.signal.reason.name === "TimeoutError") throw new Error("A consulta demorou mais que o esperado. Vamos conferir se o resultado já foi registrado.");
      throw controller.signal.reason;
    }
    throw failure instanceof TypeError ? new Error("A conexão foi interrompida. Vamos conferir o resultado desta tentativa antes de repetir.") : failure;
  } finally { clearTimeout(timer); external.removeEventListener("abort", cancel); }
}

function checkLabel(check: FiscalSefazCheck): string {
  if (!check.isCurrent) return "Verificação desatualizada";
  if (check.state === "processing") return "Consulta em andamento";
  if (check.state === "indeterminate" || check.result?.outcome === "indeterminate") return "Retorno não confirmado";
  if (check.result?.outcome === "available" && check.result.cStat === "107") return "Serviço em operação";
  if (check.result?.outcome === "unavailable") return "Serviço indisponível";
  if (check.result?.outcome === "certificate_error") return "Certificado não aceito na consulta";
  if (check.result?.outcome === "rejected") return "Consulta rejeitada";
  return "Consulta não concluída";
}

export default function FiscalSefazDialog({ company, onClose, onBusyChange, onDirtyChange, onOpenCertificate }: Props) {
  const [workspace, setWorkspace] = useState<FiscalSefazWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [activationRefreshToken, setActivationRefreshToken] = useState(0);
  const [phase, setPhase] = useState<"testing" | "checking">("testing");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [consent, setConsent] = useState(false);
  const [reconciliation, setReconciliation] = useState<Reconciliation>("none");
  const [clock, setClock] = useState(Date.now());
  const mounted = useRef(true);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const attempt = useRef<FiscalSefazTestCommand | null>(null);
  const allBusy = busy || activationBusy;

  const applyWorkspace = useCallback((value: FiscalSefazWorkspace, requestId?: string) => {
    if (value.company.id !== company.id) throw new Error("A resposta pertence a outra empresa. Atualize esta consulta.");
    setWorkspace(value); setClock(Date.now());
    if (!requestId) return;
    const saved = value.attempt?.requestId === requestId ? value.attempt : value.lastCheck?.requestId === requestId ? value.lastCheck : value.history.find(item => item.requestId === requestId);
    if (saved?.state === "processing" && saved.isCurrent) {
      setReconciliation("processing"); setConsent(false); setError("");
      setNotice("A tentativa foi registrada e ainda aguarda retorno. Use Atualizar status para consultar o resultado; essa ação não inicia outro teste.");
    } else if (saved) {
      attempt.current = null; setReconciliation("none"); setConsent(false); setError("");
      setNotice(!saved.isCurrent ? "A empresa ou o certificado mudou desde esta tentativa. O resultado anterior permanece no histórico e não valida a configuração atual." : saved.state === "indeterminate" || saved.result?.outcome === "indeterminate" ? "Não foi possível confirmar o retorno desta tentativa. Um novo teste estará disponível após o intervalo indicado." : "O resultado desta tentativa foi recuperado. Confira os detalhes da consulta abaixo.");
    } else if (attempt.current && (attempt.current.expectedRevision !== value.company.revision || attempt.current.expectedCertificateId !== value.certificate?.id)) {
      attempt.current = null; setReconciliation("none"); setConsent(false);
      setNotice("A configuração mudou. Confira a empresa e o certificado atual antes de iniciar um novo teste.");
    } else {
      setReconciliation("not_found");
      setNotice("Nenhuma consulta foi localizada para esta tentativa. Se repetir o teste, o sistema reutilizará o mesmo identificador para evitar duplicidade.");
    }
  }, [company.id]);

  const loadWorkspace = useCallback(async (signal: AbortSignal, requestId?: string, retainError = false) => {
    try {
      const value = await api<FiscalSefazWorkspace>(endpoint + "?companyId=" + encodeURIComponent(company.id) + (requestId ? "&requestId=" + encodeURIComponent(requestId) : ""), { signal });
      if (signal.aborted || !mounted.current) return null;
      applyWorkspace(value, requestId); return value;
    } catch (failure) {
      if (!signal.aborted && mounted.current) { if (!retainError) setError(errorText(failure)); if (attempt.current) setReconciliation("needed"); }
      return null;
    } finally { if (!signal.aborted && mounted.current) setLoading(false); }
  }, [company.id, applyWorkspace]);

  useEffect(() => {
    mounted.current = true; lock.current = false; attempt.current = null;
    setWorkspace(null); setLoading(true); setBusy(false); setConsent(false); setError(""); setNotice(""); setReconciliation("none");
    const request = new AbortController(); controller.current = request;
    void loadWorkspace(request.signal);
    return () => { mounted.current = false; request.abort(); controller.current?.abort(); attempt.current = null; };
  }, [loadWorkspace]);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => { onBusyChange(allBusy); }, [allBusy, onBusyChange]);
  useEffect(() => { onDirtyChange(consent); }, [consent, onDirtyChange]);
  useEffect(() => () => { onBusyChange(false); onDirtyChange(false); }, [onBusyChange, onDirtyChange]);
  useEffect(() => {
    if (!allBusy && !consent) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard); return () => window.removeEventListener("beforeunload", guard);
  }, [allBusy, consent]);

  const currentCompany = workspace?.company || company;
  const certificate = workspace?.certificate;
  const lastCheck = workspace?.attempt || workspace?.lastCheck || null;
  const certificateReady = workspace?.status !== "certificate_invalid" && !!certificate && certificate.status === "active" && certificate.companyId === currentCompany.id && certificate.companyCnpj === currentCompany.cnpj && certificate.validityStatus === "within_dates" && Date.parse(certificate.validFrom) <= clock && Date.parse(certificate.validTo) > clock;
  const configurationReady = workspace?.configuration.environment === "homologation" && workspace.configuration.authorizer === "SP" && workspace.configuration.model === "55" && workspace.configuration.version === SEFAZ_CONNECTION_VERSION;
  const prerequisitesReady = !!workspace && currentCompany.active && currentCompany.state === "SP" && certificateReady && workspace.connector.configured && configurationReady && workspace.consentVersion === SEFAZ_CONSENT_VERSION;
  const processing = workspace?.status === "processing" || (lastCheck?.state === "processing" && lastCheck.isCurrent) || reconciliation === "processing";
  const nextCheckTime = workspace?.nextCheckAt ? Date.parse(workspace.nextCheckAt) : 0;
  const remaining = Number.isFinite(nextCheckTime) ? Math.max(0, Math.ceil((nextCheckTime - clock) / 1000)) : 0;
  const canTest = prerequisitesReady && !allBusy && !loading && !processing && reconciliation !== "needed" && remaining === 0;
  const resultVerified = !!lastCheck?.isCurrent && lastCheck.state === "completed" && lastCheck.result?.outcome === "available" && lastCheck.result.cStat === "107";

  function refresh() {
    if (lock.current || activationBusy || loading) return;
    setActivationRefreshToken(value => value + 1);
    setLoading(true); setError(""); controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    void loadWorkspace(request.signal, attempt.current?.requestId);
  }
  function leave(next: () => void) {
    if (lock.current || activationBusy) return;
    if (consent && !window.confirm("Sair sem executar esta consulta? A autorização selecionada não será mantida.")) return;
    setConsent(false); onDirtyChange(false); next();
  }
  const activationConfigured = useCallback(async () => {
    setConsent(false); setNotice(""); setError(""); setLoading(true);
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    await loadWorkspace(request.signal);
  }, [loadWorkspace]);
  async function testConnection() {
    if (lock.current || !workspace || !certificate || !canTest || !consent) return;
    const retained = reconciliation === "not_found" ? attempt.current : null;
    const command: FiscalSefazTestCommand = retained && retained.companyId === company.id && retained.expectedRevision === workspace.company.revision && retained.expectedCertificateId === certificate.id && retained.consentVersion === workspace.consentVersion ? retained : {
      action: "test_status", companyId: workspace.company.id, expectedRevision: workspace.company.revision, expectedCertificateId: certificate.id,
      requestId: crypto.randomUUID(), consentVersion: workspace.consentVersion, consentAcknowledged: true,
    };
    attempt.current = command; lock.current = true; setBusy(true); setPhase("testing"); setError(""); setNotice("");
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    try {
      const value = await sendStatusTest(command, request.signal);
      if (mounted.current && !request.signal.aborted) applyWorkspace(value, command.requestId);
    } catch (failure) {
      if (mounted.current && !request.signal.aborted) {
        setError(errorText(failure)); setPhase("checking"); setLoading(true); setReconciliation("needed");
        await loadWorkspace(request.signal, command.requestId, true);
      }
    } finally { lock.current = false; if (mounted.current && !request.signal.aborted) { setBusy(false); setConsent(false); } }
  }

  return <Modal title="Conexão SEFAZ" eyebrow="CONSULTA EM HOMOLOGAÇÃO" onClose={() => leave(onClose)} closeDisabled={allBusy}>
    <div className="fiscal-sefaz-dialog">
      <div className="fiscal-sefaz-scroll">
        <div className="fiscal-certificate-company"><span><strong>{currentCompany.tradeName || currentCompany.legalName}</strong>{currentCompany.tradeName && <small>{currentCompany.legalName}</small>}<span>{cnpjLabel(currentCompany.cnpj)} · {currentCompany.state}</span></span><button type="button" className="fiscal-icon-button" disabled={loading || allBusy} onClick={refresh} aria-label="Atualizar status da conexão SEFAZ"><RefreshCw size={17} className={loading ? "spin" : ""}/></button></div>
        <div className="fiscal-sefaz-environment"><span>Homologação</span><span>NF-e 55</span><span>São Paulo</span><small>Consulta de disponibilidade</small></div>
        {loading && !workspace && <div className="fiscal-certificate-loading" role="status"><LoaderCircle size={22} className="spin"/>Consultando a configuração desta empresa…</div>}
        {error && <div className="fiscal-error compact" role="alert"><AlertCircle size={18}/><div><strong>Não foi possível confirmar esta etapa.</strong><p>{error}</p>{reconciliation === "needed" && <p>Atualize o status para conferir a tentativa antes de iniciar outra consulta.</p>}</div></div>}
        {workspace && <>
          <ol className="fiscal-sefaz-stages" aria-label="Preparação da conexão">
            <li className={certificateReady ? "complete" : ""}><span className="fiscal-sefaz-stage-icon"><KeyRound size={18}/></span><div><small>01 · CERTIFICADO</small><strong>{certificateReady ? "A1 vinculado" : certificate ? "Confira o certificado" : "Vínculo pendente"}</strong><p>{certificateReady ? "Válido até " + dateLabel(certificate!.validTo) : certificate ? "Confira a validade e a disponibilidade no cofre." : "Vincule o certificado ao cofre da empresa."}</p></div></li>
            <li className={workspace.connector.configured ? "complete" : ""}><span className="fiscal-sefaz-stage-icon"><Cloud size={18}/></span><div><small>02 · SERVIÇO FISCAL</small><strong>{workspace.connector.configured ? "Serviço configurado" : "Ativação pendente"}</strong><p>{workspace.connector.configured ? "Conector da PLN no Firebase configurado." : "Aguardando a ativação do serviço no Firebase."}</p></div></li>
            <li className={resultVerified ? "complete" : ""}><span className="fiscal-sefaz-stage-icon">{processing ? <LoaderCircle size={18} className="spin"/> : <ShieldCheck size={18}/>}</span><div><small>03 · SEFAZ-SP</small><strong>{lastCheck ? checkLabel(lastCheck) : "Ainda não consultada"}</strong><p>{lastCheck ? dateLabel(lastCheck.completedAt || lastCheck.createdAt) : "O resultado aparecerá após o teste real."}</p></div></li>
          </ol>
          {!currentCompany.active ? <div className="fiscal-sefaz-notice"><Info size={18}/><p>Esta empresa está arquivada. Reative o cadastro para consultar a conexão.</p></div> : currentCompany.state !== "SP" ? <div className="fiscal-sefaz-notice"><Info size={18}/><p>Esta etapa atende empresas de São Paulo. A UF cadastrada é {currentCompany.state}; o teste não será enviado a outro autorizador.</p></div> : !certificateReady ? <div className="fiscal-sefaz-notice"><KeyRound size={18}/><div><strong>{certificate ? "Confira o certificado da empresa" : "Vincule o certificado A1"}</strong><p>Abra o cofre para conferir o vínculo, a validade e a disponibilidade do certificado antes do teste de conexão.</p><button type="button" className="fiscal-text-button" disabled={allBusy || loading} onClick={() => leave(() => onOpenCertificate(currentCompany))}>{certificate ? "Ver certificado" : "Vincular certificado"}</button></div></div> : null}
          {currentCompany.active && currentCompany.state === "SP" && <FiscalActivationPanel company={currentCompany} disabled={busy || loading || processing || reconciliation === "needed"} refreshToken={activationRefreshToken} onBusyChange={setActivationBusy} onConfigured={activationConfigured}/>}
          {notice && <div className="fiscal-sefaz-notice" role="status"><Info size={18}/><p>{notice}</p></div>}
          {lastCheck && <section className={"fiscal-sefaz-result" + (resultVerified ? " verified" : "")} aria-label="Resultado da consulta">
            <header><div>{resultVerified ? <CheckCircle2 size={19}/> : processing ? <LoaderCircle size={19} className="spin"/> : <Info size={19}/>}<strong>{checkLabel(lastCheck)}</strong></div>{lastCheck.result?.cStat && <span className="fiscal-sefaz-code">cStat {lastCheck.result.cStat}</span>}</header>
            <p>{!lastCheck.isCurrent ? "O resultado corresponde a uma versão anterior da empresa ou do certificado. Faça uma nova consulta para verificar a configuração atual." : lastCheck.state === "processing" ? "A consulta está registrada. Atualizar status apenas recupera o resultado desta tentativa." : lastCheck.result?.message || "O retorno da SEFAZ ainda não foi confirmado. Consulte o status novamente ou aguarde o intervalo para um novo teste."}</p>
            {lastCheck.result?.xMotivo && lastCheck.result.xMotivo !== lastCheck.result.message && <p className="fiscal-sefaz-reason">SEFAZ: {lastCheck.result.xMotivo}</p>}
            <dl><div><dt>Consulta registrada</dt><dd>{dateLabel(lastCheck.createdAt)}</dd></div><div><dt>Retorno recebido</dt><dd>{dateLabel(lastCheck.completedAt)}</dd></div>{lastCheck.result?.verAplic && <div><dt>Aplicação da SEFAZ</dt><dd>{lastCheck.result.verAplic}</dd></div>}{lastCheck.result && <div><dt>Duração</dt><dd>{(lastCheck.result.durationMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s</dd></div>}</dl>
            {resultVerified && <div className="fiscal-sefaz-result-scope">Esta resposta verifica a disponibilidade do serviço em homologação. O credenciamento da empresa e a emissão de notas permanecem não verificados.</div>}
          </section>}
          {(processing || reconciliation === "needed") && <div className="fiscal-sefaz-refresh"><span><Clock3 size={16}/>{processing ? "Aguardando o resultado registrado" : "Confira a tentativa antes de repetir"}</span><button type="button" className="button secondary" disabled={allBusy || loading} onClick={refresh}><RefreshCw size={15} className={loading ? "spin" : ""}/>Atualizar status</button></div>}
          {remaining > 0 && <div className="fiscal-sefaz-cooldown"><Clock3 size={16}/><span>Próximo teste em <strong>{countdown(remaining)}</strong><small>O intervalo entre consultas evita consumo indevido do serviço.</small></span></div>}
          {prerequisitesReady && <label className={"fiscal-certificate-consent fiscal-sefaz-consent" + (!canTest ? " disabled" : "")}><input type="checkbox" checked={consent} disabled={!canTest} onChange={event => setConsent(event.target.checked)}/><span>{workspace.consentText}</span></label>}
          {!!workspace.history.length && <details className="fiscal-sefaz-history"><summary><History size={15}/>Histórico de consultas<span>{workspace.history.length}</span></summary><ul>{workspace.history.map(check => <li key={check.id}><div><strong>{checkLabel(check)}</strong><span>{dateLabel(check.createdAt)}{check.result?.cStat ? " · cStat " + check.result.cStat : ""}</span></div><small>{check.isCurrent ? "Configuração atual" : "Configuração anterior"}</small></li>)}</ul></details>}
          <p className="fiscal-sefaz-scope"><ShieldCheck size={16}/>Este teste consulta o status do serviço em homologação. Ele não emite notas, não registra eventos fiscais e não ativa a captura de documentos.</p>
        </>}
      </div>
      <div className="fiscal-certificate-footer"><span role="status">{allBusy ? <><LoaderCircle size={15} className="spin"/>{activationBusy ? "Preparando ativação do serviço…" : phase === "checking" ? "Conferindo a tentativa registrada…" : "Consultando a SEFAZ-SP…"}</> : <><ShieldCheck size={15}/>Homologação · sem emissão de nota</>}</span><div><button type="button" className="button secondary" disabled={allBusy} onClick={() => leave(onClose)}>Fechar</button>{prerequisitesReady && <button type="button" className="button primary" disabled={!canTest || !consent} onClick={() => void testConnection()}>{busy ? <LoaderCircle size={16} className="spin"/> : <ShieldCheck size={16}/>} {reconciliation === "not_found" ? "Repetir esta tentativa" : "Testar conexão"}</button>}</div></div>
    </div>
  </Modal>;
}
