"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Check, CheckCircle2, FileKey2, Info, KeyRound, Link2Off, LoaderCircle, LockKeyhole, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { Modal } from "@/components/catalog/ui";
import { api, errorText } from "@/lib/catalog-client";
import type { FiscalCompany } from "@/lib/fiscal-types";
import { FISCAL_CERTIFICATE_CONSENT_TEXT, FISCAL_CERTIFICATE_CONSENT_VERSION, FISCAL_CERTIFICATE_LIMITS, type FiscalCertificateMetadata, type FiscalCertificateMutationResult, type FiscalCertificateWorkspace } from "@/lib/fiscal-certificate-types";

type Props = { company: FiscalCompany; onClose: () => void; onBusyChange: (busy: boolean) => void; onDirtyChange: (dirty: boolean) => void; onChanged: (company: FiscalCompany, message: string) => void; onOpenConnection: (company: FiscalCompany) => void };
type Attempt = { requestId: string; revision: number; version: number; action: "upload" | "unlink"; certificateId?: string };
const dateFormatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const dateLabel = (value: string) => Number.isNaN(Date.parse(value)) ? "Não informado" : dateFormatter.format(new Date(value));
const cnpjLabel = (value: string) => value.replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})(\d{2})$/, "$1.$2.$3/$4-$5");

export default function FiscalCertificateDialog({ company, onClose, onBusyChange, onDirtyChange, onChanged, onOpenConnection }: Props) {
  const [workspace, setWorkspace] = useState<FiscalCertificateWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<"upload" | "unlink" | "check">("upload");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [fileLabel, setFileLabel] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [reconciliation, setReconciliation] = useState<"none" | "needed" | "checked" | "pending">("none");
  const fileInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  const fieldVersion = useRef(0);
  const attempt = useRef<Attempt | null>(null);
  const dirty = !!fileLabel || hasPassword;
  const certificate = workspace?.certificate || null;
  const uploadVisible = !!workspace && (!certificate || showUpload);
  const uploadDisabled = busy || loading || !workspace?.vaultAvailable || !company.active || reconciliation === "needed" || reconciliation === "pending";

  // The secret lives in the native password input and the in-flight FormData only.
  // Attempt identity tracks edit versions, never the password or its hash.
  const wipeInputs = useCallback(() => {
    if (fileInput.current) fileInput.current.value = "";
    if (passwordInput.current) passwordInput.current.value = "";
  }, []);
  const clearSensitive = useCallback(() => { wipeInputs(); setFileLabel(""); setHasPassword(false); }, [wipeInputs]);
  const loadWorkspace = useCallback(async (signal: AbortSignal, retainError = false, pendingRequestId?: string) => {
    try {
      const result = await api<FiscalCertificateWorkspace>("/api/fiscal/certificates?companyId=" + encodeURIComponent(company.id) + (pendingRequestId ? "&requestId=" + encodeURIComponent(pendingRequestId) : ""), { signal });
      if (!signal.aborted && mounted.current) {
        setWorkspace(result);
        const outcome = pendingRequestId && result.attempt?.requestId === pendingRequestId ? result.attempt : null;
        if (outcome?.status === "completed" && outcome.isCurrent) {
          setSuccess(outcome.action === "upload" ? "O cofre confirmou a vinculação desta tentativa. Consulte a conexão SEFAZ para verificar a homologação." : "O cofre confirmou a desvinculação desta tentativa. A empresa e os documentos foram preservados.");
          setError(""); setShowUpload(false); setConfirmUnlink(false); setConsent(false); setReconciliation("none"); attempt.current = null;
        } else if (outcome?.status === "processing") {
          setReconciliation("pending"); setError("Esta tentativa ainda está em processamento. Atualize o status antes de fazer outro envio.");
        } else {
          setReconciliation(current => current === "needed" || current === "pending" ? "checked" : current);
          if (outcome?.status === "completed" && !outcome.isCurrent) setError("Esta tentativa foi concluída, mas o vínculo já mudou. Confira o certificado atual antes de continuar.");
        }
      }
      return result;
    } catch (failure) { if (!signal.aborted && mounted.current && !retainError) setError(errorText(failure)); return null; }
    finally { if (!signal.aborted && mounted.current) setLoading(false); }
  }, [company.id]);

  useEffect(() => {
    mounted.current = true;
    const request = new AbortController(); controller.current = request;
    void api<FiscalCertificateWorkspace>("/api/fiscal/certificates?companyId=" + encodeURIComponent(company.id), { signal: request.signal }).then(result => {
      if (!request.signal.aborted && mounted.current) { setWorkspace(result); setLoading(false); }
    }, failure => { if (!request.signal.aborted && mounted.current) { setError(errorText(failure)); setLoading(false); } });
    return () => { mounted.current = false; controller.current?.abort(); wipeInputs(); };
  }, [company.id, wipeInputs]);
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onBusyChange(false); onDirtyChange(false); }, [onBusyChange, onDirtyChange]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, busy]);

  function edited() { fieldVersion.current += 1; attempt.current = null; setError(""); setSuccess(""); }
  function refresh() {
    if (lock.current) return;
    setLoading(true); setError("");
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    void loadWorkspace(request.signal, false, attempt.current?.requestId);
  }
  function leave(next: () => void) {
    if (lock.current) return;
    if (dirty && !window.confirm("Descartar o arquivo e a senha preenchidos e sair desta tela? Eles não serão guardados neste formulário.")) return;
    clearSensitive(); onDirtyChange(false); next();
  }
  function close() { leave(onClose); }
  function restartUpload() {
    if (lock.current || loading || reconciliation !== "pending" || workspace?.attempt?.action !== "upload") return;
    clearSensitive(); fieldVersion.current += 1; attempt.current = null;
    setConsent(false); setError(""); setSuccess(""); setConfirmUnlink(false); setShowUpload(true); setReconciliation("checked");
  }
  function chooseFile() {
    edited();
    if (passwordInput.current) passwordInput.current.value = "";
    setHasPassword(false);
    const selected = fileInput.current?.files?.[0];
    if (!selected) { setFileLabel(""); return; }
    if (!/\.(pfx|p12)$/i.test(selected.name) || selected.size === 0 || selected.size > FISCAL_CERTIFICATE_LIMITS.fileBytes) {
      if (fileInput.current) fileInput.current.value = "";
      setFileLabel(""); setError("Selecione um certificado A1 .pfx ou .p12 de até 128 KiB."); return;
    }
    setFileLabel(selected.name);
  }
  function requestId(action: Attempt["action"], revision: number, certificateId?: string) {
    const current = attempt.current;
    if (!current || current.action !== action || current.revision !== revision || current.version !== fieldVersion.current || current.certificateId !== certificateId) attempt.current = { action, revision, version: fieldVersion.current, certificateId, requestId: crypto.randomUUID() };
    return attempt.current!.requestId;
  }
  function applyResult(result: FiscalCertificateMutationResult, message: string) {
    setWorkspace(current => current ? { ...current, companyRevision: result.company.revision, vaultAvailable: result.vaultAvailable, certificate: result.certificate } : current);
    setConsent(false); setShowUpload(false); setConfirmUnlink(false); setReconciliation("none"); setSuccess(message); setError("");
    attempt.current = null;
    onChanged(result.company, message);
  }
  async function reconcileAfterFailure(signal: AbortSignal) {
    if (!mounted.current || signal.aborted) return;
    setPhase("check"); setLoading(true); setReconciliation("needed");
    await loadWorkspace(signal, true, attempt.current?.requestId);
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !workspace) return;
    if (reconciliation === "needed" || reconciliation === "pending") { setError("Atualize o status do cofre antes de repetir o envio."); return; }
    if (!workspace.vaultAvailable) { setError("O cofre está indisponível. Atualize o status antes de enviar o certificado."); return; }
    if (!company.active) { setError("Reative a empresa antes de vincular um certificado."); return; }
    if (!consent || workspace.consentVersion !== FISCAL_CERTIFICATE_CONSENT_VERSION) { setError("Atualize o status e confirme a autorização exibida antes de continuar."); return; }
    const selected = fileInput.current?.files?.[0];
    if (!selected || !/\.(pfx|p12)$/i.test(selected.name) || !selected.size || selected.size > FISCAL_CERTIFICATE_LIMITS.fileBytes) { setError("Selecione um arquivo .pfx ou .p12 de até 128 KiB."); return; }
    let password = passwordInput.current?.value ?? "";
    if (password.length > FISCAL_CERTIFICATE_LIMITS.passwordCharacters) { setError("A senha do certificado deve ter até 256 caracteres."); return; }
    const body = new FormData();
    body.set("companyId", company.id); body.set("expectedRevision", String(workspace.companyRevision)); body.set("requestId", requestId("upload", workspace.companyRevision));
    body.set("file", selected); body.set("password", password); password = "";
    body.set("consentVersion", FISCAL_CERTIFICATE_CONSENT_VERSION); body.set("consentAcknowledged", "true");
    lock.current = true; setBusy(true); setPhase("upload"); setError(""); setSuccess("");
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    try {
      const result = await api<FiscalCertificateMutationResult>("/api/fiscal/certificates", { method: "POST", body, signal: request.signal });
      if (mounted.current && !request.signal.aborted) applyResult(result, "Certificado vinculado ao cofre PLN. Consulte a conexão SEFAZ para verificar a homologação.");
    } catch (failure) {
      if (mounted.current && !request.signal.aborted) { setError(errorText(failure)); body.delete("password"); body.delete("file"); clearSensitive(); await reconcileAfterFailure(request.signal); }
    } finally {
      body.delete("password"); body.delete("file"); wipeInputs(); lock.current = false;
      if (mounted.current) { setFileLabel(""); setHasPassword(false); setBusy(false); }
    }
  }
  async function unlink() {
    if (lock.current || !workspace || !certificate || !confirmUnlink) return;
    lock.current = true; setBusy(true); setPhase("unlink"); setError(""); setSuccess("");
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    try {
      const result = await api<FiscalCertificateMutationResult>("/api/fiscal/certificates", { method: "POST", signal: request.signal, body: JSON.stringify({ action: "unlink_certificate", companyId: company.id, certificateId: certificate.id, expectedRevision: workspace.companyRevision, requestId: requestId("unlink", workspace.companyRevision, certificate.id) }) });
      if (mounted.current && !request.signal.aborted) applyResult(result, "Certificado desvinculado do PLN. A empresa e os documentos foram preservados.");
    } catch (failure) { if (mounted.current && !request.signal.aborted) { setError(errorText(failure)); await reconcileAfterFailure(request.signal); } }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }

  return <Modal title="Certificado digital A1" eyebrow="COFRE DA EMPRESA" onClose={close} closeDisabled={busy}>
    <div className="fiscal-certificate-dialog">
      <div className="fiscal-certificate-scroll">
        <div className="fiscal-certificate-company"><span><BuildingIdentity company={company}/></span><button type="button" className="fiscal-icon-button" disabled={loading || busy} onClick={refresh} aria-label="Atualizar status do certificado"><RefreshCw size={17} className={loading ? "spin" : ""}/></button></div>
        {loading && !workspace && <div className="fiscal-certificate-loading" role="status"><LoaderCircle size={22} className="spin"/>Consultando o cofre da empresa…</div>}
        {error && <div className="fiscal-error compact" role="alert"><AlertCircle size={18}/><div><strong>Revise o resultado desta etapa.</strong><p>{error}</p>{!busy && <p>O arquivo e a senha não são mantidos neste formulário após o envio. {reconciliation === "checked" ? "O status do cofre foi consultado. Confira o vínculo mostrado abaixo antes de tentar novamente." : reconciliation === "needed" ? "O status atual não pôde ser confirmado. Use Atualizar status antes de repetir o envio." : "Confira o status antes de tentar novamente."}</p>}</div></div>}
        {success && <div className="fiscal-certificate-success" role="status"><CheckCircle2 size={19}/><p>{success}</p></div>}
        {reconciliation === "pending" && workspace?.attempt?.action === "upload" && <div className="fiscal-certificate-retry"><strong>Aguardando o resultado do envio</strong><p>Você pode atualizar o status ou preparar outro envio. O certificado já vinculado permanece preservado. Se a tentativa anterior concluir primeiro, o sistema solicitará a atualização do status.</p><div><button type="button" className="button secondary" disabled={busy || loading} onClick={refresh}><RefreshCw size={15}/>Atualizar status</button><button type="button" className="button secondary" disabled={busy || loading} onClick={restartUpload}>Reiniciar envio</button></div></div>}
        {workspace && !workspace.vaultAvailable && <div className="fiscal-form-note"><LockKeyhole size={18}/><p>O cofre está indisponível para novos vínculos ou substituições. Atualize o status ou tente novamente após a configuração do servidor. A desvinculação continua disponível.</p></div>}
        {certificate && <CertificateDetails certificate={certificate}/>}
        {workspace && !certificate && !loading && <div className="fiscal-certificate-empty"><span><FileKey2 size={27}/></span><div><strong>Nenhum certificado vinculado</strong><p>Envie o A1 desta empresa para conferir o CNPJ, a chave e o período de validade.</p></div></div>}
        {certificate && !showUpload && !confirmUnlink && <div className="fiscal-certificate-actions"><button type="button" className="button secondary" disabled={busy || loading || !workspace?.vaultAvailable || !company.active} onClick={() => { setShowUpload(true); setSuccess(""); }}><Upload size={16}/>Substituir certificado</button><button type="button" className="fiscal-certificate-unlink" disabled={busy || loading} onClick={() => { setConfirmUnlink(true); setSuccess(""); }}><Link2Off size={15}/>Desvincular</button></div>}
        {confirmUnlink && certificate && <div className="fiscal-certificate-unlink-confirm"><strong>Desvincular este certificado do PLN?</strong><p>O sistema deixará de usá-lo. Esta ação não revoga o certificado na autoridade certificadora. Sua empresa e seus documentos continuam preservados.</p><div><button type="button" className="button secondary" disabled={busy} onClick={() => setConfirmUnlink(false)}>Voltar</button><button type="button" className="button primary" disabled={busy || loading} onClick={() => void unlink()}>{busy && <LoaderCircle size={16} className="spin"/>}Confirmar desvinculação</button></div></div>}
        {uploadVisible && <form id="fiscal-certificate-upload" method="post" action="/api/fiscal/certificates" encType="multipart/form-data" autoComplete="off" onSubmit={event => void upload(event)} className="fiscal-certificate-upload">
          <fieldset disabled={uploadDisabled}>
            {certificate && <div className="fiscal-form-note"><Info size={17}/><p>O certificado atual permanece vinculado até que o novo seja validado e armazenado.</p></div>}
            {!company.active && <div className="fiscal-form-note"><Info size={17}/><p>Esta empresa está arquivada. Reative o cadastro para vincular outro certificado.</p></div>}
            <label className="fiscal-certificate-file"><span><Upload size={22}/><strong>{fileLabel || "Selecione o certificado da empresa"}</strong><small>A1 e-CNPJ · .pfx ou .p12 · até 128 KiB</small></span><input ref={fileInput} type="file" name="certificate-file" required accept=".pfx,.p12,application/x-pkcs12" autoComplete="off" onChange={chooseFile}/></label>
            <label className="fiscal-certificate-password"><span>Senha do certificado</span><input ref={passwordInput} name="certificate-unlock" type="password" maxLength={FISCAL_CERTIFICATE_LIMITS.passwordCharacters} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-lpignore="true" data-1p-ignore="true" placeholder="Digite a senha do arquivo" onChange={() => { edited(); setHasPassword(!!passwordInput.current?.value.length); }}/><small>Se o arquivo não tiver senha, deixe em branco. A senha não será exibida novamente e seus espaços são preservados.</small></label>
            <label className="fiscal-certificate-consent"><input type="checkbox" required checked={consent} onChange={event => { edited(); setConsent(event.target.checked); }}/><span>{workspace?.consentText || FISCAL_CERTIFICATE_CONSENT_TEXT}</span></label>
            <p className="fiscal-certificate-storage"><LockKeyhole size={15}/>O arquivo e a senha serão protegidos com criptografia no cofre do PLN. Não serão enviados à SEFAZ ou a um provedor fiscal nesta etapa.</p>
          </fieldset>
        </form>}
        {workspace && <div className="fiscal-certificate-connection"><div><strong>Próxima etapa: conexão SEFAZ</strong><p>Confira a ativação do serviço e o resultado do teste em homologação.</p></div><button type="button" className="button secondary" disabled={busy || loading} onClick={() => leave(() => onOpenConnection(company))}><ShieldCheck size={16}/>Conexão SEFAZ</button></div>}
        {workspace && <p className="fiscal-certificate-scope"><Info size={15}/>A vinculação faz conferências locais. Cadeia de confiança e revogação não são verificadas aqui. Ela não habilita automaticamente captura ou emissão de NF-e.</p>}
      </div>
      <div className="fiscal-certificate-footer"><span role="status">{busy ? <><LoaderCircle size={15} className="spin"/>{phase === "check" ? "Conferindo o resultado no cofre…" : phase === "unlink" ? "Desvinculando certificado…" : "Validando e protegendo o certificado…"}</> : <><ShieldCheck size={15}/>Uso restrito a esta empresa</>}</span><div><button type="button" className="button secondary" disabled={busy} onClick={close}>Fechar</button>{uploadVisible && <button form="fiscal-certificate-upload" type="submit" className="button primary" disabled={uploadDisabled || !fileLabel || !consent}><Upload size={16}/>{certificate ? "Validar e substituir" : "Validar e vincular"}</button>}</div></div>
    </div>
  </Modal>;
}

function BuildingIdentity({ company }: { company: FiscalCompany }) { return <><strong>{company.tradeName || company.legalName}</strong>{company.tradeName && <small>{company.legalName}</small>}<span>{cnpjLabel(company.cnpj)} · {company.state}</span></>; }
function CertificateDetails({ certificate }: { certificate: FiscalCertificateMetadata }) {
  const validity = certificate.validityStatus === "within_dates" ? "Dentro do período de validade" : certificate.validityStatus === "expired" ? "Período de validade encerrado" : "Validade ainda não iniciada";
  return <section className="fiscal-certificate-details"><header><span><KeyRound size={19}/><strong>Certificado vinculado</strong></span><span className={"fiscal-certificate-validity " + certificate.validityStatus}>{validity}</span></header><dl><div><dt>CNPJ conferido</dt><dd>{cnpjLabel(certificate.certificateCnpj)}</dd></div><div><dt>Chave privada</dt><dd><Check size={14}/>Correspondência conferida</dd></div><div><dt>Válido a partir de</dt><dd>{dateLabel(certificate.validFrom)}</dd></div><div><dt>Válido até</dt><dd>{dateLabel(certificate.validTo)}</dd></div></dl><details><summary>Ver titular, emissor e identificação</summary><dl><div><dt>Titular</dt><dd>{certificate.subject}</dd></div><div><dt>Emissor</dt><dd>{certificate.issuer}</dd></div><div><dt>Número de série</dt><dd className="fiscal-certificate-code">{certificate.serialNumber}</dd></div><div><dt>Identificação SHA-256</dt><dd className="fiscal-certificate-code">{certificate.fingerprintSha256}</dd></div><div><dt>Chave</dt><dd>{certificate.keyAlgorithm} · {certificate.keyBits} bits</dd></div><div><dt>Armazenamento</dt><dd>Criptografado no cofre PLN</dd></div></dl></details><p><ShieldCheck size={15}/>Consulte a conexão SEFAZ para verificar a homologação.</p></section>;
}
