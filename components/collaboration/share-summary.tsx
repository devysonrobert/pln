"use client";

import { useRef, useState } from "react";
import { Copy, ExternalLink, MessageCircle, X } from "lucide-react";

export default function ShareSummary({ summary }: { summary: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState("");
  const draft = summary.trim();
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft);
      setNotice("Resumo copiado.");
    } catch { setNotice("Não foi possível copiar. Selecione o texto da prévia."); }
  }
  return <>
    <button className="button secondary pln-share-trigger" type="button" disabled={!draft}
      onClick={() => { setNotice(""); dialog.current?.showModal(); }}>
      <MessageCircle size={17} aria-hidden="true"/> Resumo para WhatsApp
    </button>
    <dialog className="pln-share-dialog" ref={dialog} aria-labelledby="pln-share-title">
      <header className="pln-chat-head"><div><p>COMPARTILHAR</p><h2 id="pln-share-title">Revise o resumo</h2></div>
        <form method="dialog"><button type="submit" className="pln-collab-icon" aria-label="Fechar prévia"><X size={20}/></button></form>
      </header>
      <div className="pln-share-body">
        <p>Somente indicadores agregados, sem nomes, documentos ou cifras financeiras. Você escolhe a conversa e confirma o envio no WhatsApp.</p>
        <textarea readOnly aria-label="Prévia do resumo" value={draft} rows={9}/>
        <div className="pln-share-actions">
          <button type="button" className="button secondary" onClick={() => void copy()}><Copy size={16}/> Copiar texto</button>
          {draft && <a className="button primary" href={"https://wa.me/?text=" + encodeURIComponent(draft)}
            target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/> Abrir no WhatsApp</a>}
        </div>
        <div className="pln-share-notice" role="status">{notice}</div>
      </div>
    </dialog>
  </>;
}
