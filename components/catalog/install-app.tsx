"use client";

import { useEffect, useRef, useState } from "react";
import { AppWindow, Check, Copy, Download, MonitorDown, Wifi } from "lucide-react";
import { Modal } from "./ui";

const APP_URL = "https://pln-referencias-ze.josemenezes.chatgpt.site";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type InstallNavigator = Navigator & {
  install?: () => Promise<unknown>;
  standalone?: boolean;
};

export default function InstallApp() {
  const [open, setOpen] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [supportsInstall, setSupportsInstall] = useState(false);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const deferredPrompt = useRef<InstallPromptEvent | null>(null);
  const installing = useRef(false);

  useEffect(() => {
    const displayMode = window.matchMedia("(display-mode: standalone)");
    const browser = navigator as InstallNavigator;
    const updateDisplay = () => setStandalone(displayMode.matches || browser.standalone === true);
    const capturePrompt = (event: Event) => {
      event.preventDefault();
      deferredPrompt.current = event as InstallPromptEvent;
      setHasPrompt(true);
    };
    const completeInstall = () => {
      deferredPrompt.current = null;
      setHasPrompt(false);
      setInstalled(true);
    };

    updateDisplay();
    setSupportsInstall(window.isSecureContext && window.self === window.top && typeof browser.install === "function");
    displayMode.addEventListener("change", updateDisplay);
    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", completeInstall);
    return () => {
      displayMode.removeEventListener("change", updateDisplay);
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", completeInstall);
      deferredPrompt.current = null;
    };
  }, []);

  async function install() {
    if (installing.current) return;
    const browser = navigator as InstallNavigator;
    const nativeInstall = supportsInstall && typeof browser.install === "function";
    const prompt = deferredPrompt.current;
    if (!nativeInstall && !prompt) {
      setStatus("Use as instruções do Edge ou Chrome abaixo para instalar.");
      return;
    }
    installing.current = true;
    setBusy(true);
    setStatus("");
    try {
      if (nativeInstall) {
        // Keep the browser call in the click handler to preserve user activation.
        await browser.install!();
        setCompleted(true);
        setStatus("A PLN foi instalada ou aberta pelo navegador.");
      } else if (prompt) {
        // A beforeinstallprompt event may only be used once.
        deferredPrompt.current = null;
        setHasPrompt(false);
        await prompt.prompt();
        const { outcome } = await prompt.userChoice;
        setStatus(outcome === "accepted"
          ? "Instalação autorizada. Aguarde o navegador concluir a configuração."
          : "Você pode instalar quando quiser pelo menu do navegador.");
      }
    } catch (error) {
      setStatus(error instanceof Error && error.name === "AbortError"
        ? "A instalação não foi concluída. Você pode tentar novamente ou usar o menu do navegador."
        : "Não foi possível abrir a instalação automática. Siga as instruções do navegador abaixo.");
    } finally {
      installing.current = false;
      setBusy(false);
    }
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(APP_URL);
      setCopyStatus("Endereço copiado. Cole na barra de endereços do Edge ou Chrome.");
    } catch {
      setCopyStatus("Selecione o endereço e copie com Ctrl+C.");
    }
  }

  if (standalone) return null;
  const canInstall = (supportsInstall || hasPrompt) && !installed && !completed;

  return <>
    <button type="button" className="nav-item help-nav install-nav" aria-haspopup="dialog" aria-label={installed ? "Aplicativo instalado" : "Instalar aplicativo"} onClick={() => setOpen(true)}>
      {installed ? <Check size={19}/> : <MonitorDown size={19}/>}
      <span>{installed ? "Aplicativo instalado" : "Instalar aplicativo"}</span>
    </button>
    {open && <Modal title="PLN no seu Windows" eyebrow="SEU ACERVO, SEMPRE À MÃO" wide onClose={() => setOpen(false)}>
      <div className="install-content">
        <div className="install-intro">
          <img src="/icons/pln-app-192.png" alt="Símbolo PLN" width={64} height={64}/>
          <div><h3>Uma janela própria para o seu acervo.</h3><p>Instale pelo navegador e abra a PLN pelo menu Iniciar, pela área de trabalho ou pela barra de tarefas.</p></div>
        </div>

        {(canInstall || busy) && <div className="install-direct"><button type="button" className="button primary" aria-disabled={busy} onClick={() => void install()}><Download size={17}/>{busy ? "Aguardando o navegador…" : "Instalar agora"}</button><span>A confirmação será exibida pelo navegador.</span></div>}
        <p className="install-status" role="status">{installed ? "Aplicativo instalado. Abra a PLN pelo menu Iniciar do Windows." : status}</p>

        <section className="install-browser-guide" aria-label="Instalação pelo navegador">
          <div className="install-section-heading"><AppWindow size={18}/><h3>Instalar pelo Edge ou Chrome</h3></div>
          <p>Abra o endereço abaixo em um desses navegadores do Windows. Entre na sua conta e aguarde a tela da PLN aparecer.</p>
          <div className="install-address"><label className="sr-only" htmlFor="pln-install-address">Endereço da aplicação</label><input id="pln-install-address" value={APP_URL} readOnly onFocus={event => event.target.select()}/><button type="button" className="button secondary" onClick={() => void copyAddress()}><Copy size={16}/>Copiar</button></div>
          <p className="install-copy-status" role="status">{copyStatus}</p>
          <div className="install-browser-options">
            <article><h4>Microsoft Edge</h4><ol><li>Abra o menu <strong>…</strong>, no canto superior direito.</li><li>Acesse <strong>Mais ferramentas → Aplicativos → Instale este site como um aplicativo</strong>.</li><li>Confirme o nome <strong>PLN Referências</strong> e clique em <strong>Instalar</strong>.</li></ol></article>
            <article><h4>Google Chrome</h4><ol><li>Abra o menu <strong>⋮</strong>, no canto superior direito.</li><li>Acesse <strong>Transmitir, salvar e compartilhar → Instalar esta página como um app</strong>.</li><li>Confirme a instalação. O navegador criará o acesso ao aplicativo.</li></ol></article>
          </div>
        </section>
        <div className="install-online-note"><Wifi size={17}/><p>Use sua mesma conta. O acervo e os catálogos continuam online e precisam de internet.</p></div>
      </div>
    </Modal>}
  </>;
}
