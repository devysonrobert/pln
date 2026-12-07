"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, CloudDownload, Download, ExternalLink, FileKey2, LoaderCircle, RefreshCw, Upload } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { FiscalCompany } from "@/lib/fiscal-types";
import { FISCAL_ACTIVATION_LIMITS, FISCAL_ACTIVATION_SCHEMA, type FiscalActivationWorkspace } from "@/lib/fiscal-activation-types";

type Props = {
  company: FiscalCompany;
  disabled: boolean;
  refreshToken: number;
  onBusyChange: (busy: boolean) => void;
  onConfigured: () => Promise<void>;
};
const endpoint = "/api/fiscal/activation";
const firebaseConsole = "https://console.firebase.google.com/project/pln-erp---sp/overview";
const formatDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

async function downloadPackage(companyId: string, signal: AbortSignal) {
  const response = await fetch(`${endpoint}/package?companyId=${encodeURIComponent(companyId)}`, { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) {
    let message = response.status === 401 ? "Entre novamente com sua conta para baixar o pacote." : "Não foi possível preparar o pacote de ativação.";
    if (response.headers.get("Content-Type")?.includes("application/json")) {
      const value: unknown = await response.json();
      if (value && typeof value === "object" && "error" in value && typeof value.error === "string") message = value.error;
    }
    throw new Error(message);
  }
  if (!response.headers.get("Content-Type")?.startsWith("application/zip")) throw new Error("O sistema não retornou um pacote de ativação válido. Atualize a conexão e tente novamente.");
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > 3 * 1024 * 1024) throw new Error("O pacote recebido está incompleto ou excede o tamanho previsto.");
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = "pln-sefaz-bootstrap.zip";
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function FiscalActivationPanel({ company, disabled, refreshToken, onBusyChange, onConfigured }: Props) {
  const [workspace, setWorkspace] = useState<FiscalActivationWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<"download" | "import" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false), locked = useRef(false);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    const result = await api<FiscalActivationWorkspace>(`${endpoint}?companyId=${encodeURIComponent(company.id)}`, { signal });
    if (mounted.current && !signal.aborted) setWorkspace(result);
    return result;
  }, [company.id]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError("");
    void load(controller.signal).catch(failure => { if (mounted.current && !controller.signal.aborted) setError(errorText(failure)); }).finally(() => { if (mounted.current && !controller.signal.aborted) setLoading(false); });
    return () => { mounted.current = false; controller.abort(); request.current?.abort(); };
  }, [load, company.revision, refreshToken]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  const canConfigure = !!workspace?.available && workspace.source !== "environment" && company.active && company.state === "SP";
  const blocked = disabled || loading || action !== null;
  function begin(next: "download" | "import") {
    if (locked.current || blocked || !canConfigure) return null;
    locked.current = true; onBusyChange(true); setAction(next); setError(""); setNotice("");
    const controller = new AbortController(); request.current?.abort(); request.current = controller;
    return controller;
  }
  function finish() {
    locked.current = false;
    if (mounted.current) { setAction(null); onBusyChange(false); }
  }

  async function download() {
    const controller = begin("download"); if (!controller) return;
    const timer = setTimeout(() => controller.abort(new DOMException("A preparação do pacote demorou mais que o esperado.", "TimeoutError")), 30_000);
    try {
      await downloadPackage(company.id, controller.signal);
      if (mounted.current) setNotice("Pacote preparado para download. Execute-o no Cloud Shell e depois importe aqui o arquivo de ativação.");
    } catch (failure) {
      if (mounted.current) setError(controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason.message : errorText(failure));
    } finally { clearTimeout(timer); finish(); }
  }

  async function importActivation(file: File) {
    const previous = workspace, controller = begin("import"); if (!controller || !previous) return;
    let sent = false;
    try {
      if (!file.name.toLowerCase().endsWith(".enc.json") || file.size < 1 || file.size > FISCAL_ACTIVATION_LIMITS.envelopeBytes) throw new Error("Selecione o arquivo ativacao-pln.enc.json gerado pelo pacote, com até 8 KiB.");
      const original = await file.text();
      let envelope: unknown;
      try { envelope = JSON.parse(original); } catch { throw new Error("O arquivo de ativação não contém um JSON válido. Baixe-o novamente no Cloud Shell."); }
      if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || !("schema" in envelope) || envelope.schema !== FISCAL_ACTIVATION_SCHEMA) throw new Error("Este arquivo não pertence à versão atual da ativação. Baixe o pacote atualizado nesta tela e execute-o novamente.");
      if (!mounted.current || controller.signal.aborted) return;
      const metadata = { action: "activate", companyId: company.id, expectedCompanyRevision: company.revision, expectedActivationRevision: previous.revision };
      // Keep the original envelope text so duplicate JSON keys remain visible to
      // the server's strict parser; never stringify the parsed file back to JSON.
      const body = `${JSON.stringify(metadata).slice(0, -1)},"activation":${original}}`;
      sent = true;
      const result = await api<FiscalActivationWorkspace>(endpoint, { method: "POST", body, signal: controller.signal });
      if (!mounted.current || controller.signal.aborted) return;
      setWorkspace(result);
      setNotice("Ativação importada e configuração salva. Confira o certificado e autorize o teste de conexão abaixo.");
      await onConfigured();
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted) {
        setError(errorText(failure));
        if (sent) {
          try { await load(controller.signal); await onConfigured(); }
          catch { setError("Não foi possível confirmar a importação. Atualize o status antes de enviar o arquivo novamente."); }
        }
      }
    } finally { finish(); }
  }

  function refresh() {
    if (locked.current || disabled || loading) return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setLoading(true); setError("");
    void load(controller.signal).catch(failure => { if (mounted.current && !controller.signal.aborted) setError(errorText(failure)); }).finally(() => { if (mounted.current && !controller.signal.aborted) setLoading(false); });
  }

  const updatedAt = workspace?.updatedAt && Number.isFinite(Date.parse(workspace.updatedAt)) ? formatDate.format(new Date(workspace.updatedAt)) : null;
  return <section className="fiscal-activation-panel" aria-label="Ativação do serviço fiscal">
    <header><span className="fiscal-activation-icon">{workspace?.configured ? <CheckCircle2 size={20}/> : <CloudDownload size={20}/>}</span><div><strong>{workspace?.configured ? "Serviço fiscal configurado" : "Ativar serviço no Firebase"}</strong><p>{workspace?.configured ? updatedAt ? `Ativação salva em ${updatedAt}. A comunicação é conferida no teste abaixo.` : "A comunicação com a SEFAZ é conferida no teste abaixo." : "Baixe o pacote, execute no Firebase e importe o arquivo gerado."}</p></div><button type="button" className="fiscal-icon-button" aria-label="Atualizar preparação da ativação" disabled={blocked} onClick={refresh}><RefreshCw size={15} className={loading ? "spin" : ""}/></button></header>
    {loading && !workspace && <div className="fiscal-activation-feedback" role="status"><LoaderCircle size={16} className="spin"/>Conferindo a preparação…</div>}
    {workspace?.warning && <p className="fiscal-activation-caption">{workspace.warning}</p>}
    {workspace && workspace.source !== "environment" && <>
      <div className="fiscal-activation-actions">
        <button type="button" className="button secondary" disabled={blocked || !canConfigure} onClick={() => void download()}>{action === "download" ? <LoaderCircle size={16} className="spin"/> : <Download size={16}/>}Baixar pacote</button>
        <button type="button" className="button primary" disabled={blocked || !canConfigure} onClick={() => input.current?.click()}>{action === "import" ? <LoaderCircle size={16} className="spin"/> : <Upload size={16}/>} {action === "import" ? "Importando…" : "Importar ativação"}</button>
        <input ref={input} className="fiscal-activation-file-input" type="file" accept=".enc.json,application/json" aria-label="Selecionar arquivo de ativação cifrado" disabled={blocked || !canConfigure} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importActivation(file); }}/>
      </div>
      {canConfigure && <details className="fiscal-activation-instructions"><summary>Como executar no Firebase <ExternalLink size={13}/></summary><ol><li>Abra o <a href={firebaseConsole} target="_blank" rel="noopener noreferrer">projeto PLN ERP - SP <ExternalLink size={12}/></a> e acesse o Cloud Shell.</li><li>Envie e extraia o ZIP; depois execute <code>bash pln-sefaz-bootstrap/preparar.sh</code>.</li><li>Ao terminar, baixe <strong>ativacao-pln.enc.json</strong> e importe nesta tela.</li></ol><p>O pacote preserva o certificado já vinculado e prepara somente o serviço de homologação.</p></details>}
    </>}
    {error && <div className="fiscal-activation-feedback error" role="alert"><AlertCircle size={16}/><span>{error}</span></div>}
    {notice && <div className="fiscal-activation-feedback" role="status"><FileKey2 size={16}/><span>{notice}</span></div>}
  </section>;
}
