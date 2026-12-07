"use client";

import { useEffect, useRef, useState } from "react";
import { MessageCircle, Send, X } from "lucide-react";

type Person = { employeeId: string; displayName: string; online: boolean };
type Message = { id: number; senderId: string; text: string; createdAt: number };
type Directory = { self: Pick<Person, "employeeId" | "displayName">; people: Person[] };
type Thread = { messages: Message[]; nextBefore: number | null };
type Availability = "checking" | "active" | "restricted" | "unavailable";

const endpoint = "/api/internal-chat";
class ChatError extends Error { constructor(readonly status: number) { super("Chat indisponível"); } }
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(endpoint + path, { cache: "no-store", ...init });
  if (!res.ok) throw new ChatError(res.status);
  return res.json() as Promise<T>;
}
function post<T>(body: object) {
  return request<T>("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
function sortMessages(old: Message[], fresh: Message[]) {
  const byId = new Map([...old, ...fresh].map(m => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export default function InternalChat() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Availability>("checking");
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [peerId, setPeerId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [earlier, setEarlier] = useState<number | null>(null);
  const [previousBusy, setPreviousBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const currentPeer = useRef("");
  const resultId = useRef(0);
  const entitled = useRef(false);
  const initializedPeer = useRef("");

  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function check() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const result = await request<Directory>("", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setDirectory(result);
        entitled.current = true;
        setStatus("active");
        if (!document.hidden) {
          void request("", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "heartbeat" }), signal: controller.signal }).catch(() => {});
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setStatus(e instanceof ChatError && (e.status === 401 || e.status === 403) ? "restricted" : "unavailable");
          setDirectory(null);
          entitled.current = false;
        }
      } finally { busy = false; }
    }
    void check();
    const timer = window.setInterval(() => { if (open || entitled.current) void check(); }, open ? 18000 : 45000);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !peerId || status !== "active") return;
    const controller = new AbortController();
    let busy = false;
    const generation = ++resultId.current;
    let lastPolled = 0;
    async function poll() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const query = "?peerId=" + encodeURIComponent(peerId) + (lastPolled ? "&after=" + lastPolled : "");
        const response = await request<Thread>(query, { signal: controller.signal });
        if (controller.signal.aborted || resultId.current !== generation) return;
        if (response.messages.length) lastPolled = response.messages[response.messages.length - 1].id;
        setMessages(previous => sortMessages(previous, response.messages));
        if (initializedPeer.current !== peerId) {
          initializedPeer.current = peerId;
          setEarlier(response.nextBefore);
        }
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível atualizar esta conversa.");
      } finally { busy = false; }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 6500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [open, peerId, status]);

  useEffect(() => { if (open) title.current?.focus(); }, [open]);
  function choose(id: string) {
    resultId.current++;
    currentPeer.current = id;
    initializedPeer.current = "";
    setPeerId(id);
    setMessages([]);
    setEarlier(null);
    setDraft("");
    setError("");
  }
  function close() { setOpen(false); window.requestAnimationFrame(() => trigger.current?.focus()); }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !peerId || !draft.trim()) return;
    const to = peerId;
    const text = draft.trim();
    setSending(true);
    setError("");
    try {
      const result = await post<{ message: Message }>({ action: "send", peerId: to, text });
      if (currentPeer.current !== to) return;
      setMessages(old => sortMessages(old, [result.message]));
      setDraft(old => old.trim() === text ? "" : old);
    } catch (e) {
      if (currentPeer.current === to) setError(e instanceof ChatError && e.status === 429
        ? "Aguarde um instante antes de enviar outra mensagem." : "A mensagem não foi enviada. O texto foi mantido.");
    } finally { setSending(false); }
  }
  async function more() {
    if (!peerId || earlier === null || previousBusy) return;
    const to = peerId;
    setPreviousBusy(true);
    try {
      const data = await request<Thread>("?peerId=" + encodeURIComponent(to) + "&before=" + earlier);
      if (currentPeer.current === to) {
        setMessages(old => sortMessages(old, data.messages));
        setEarlier(data.nextBefore);
      }
    } catch { if (currentPeer.current === to) setError("Não foi possível carregar as mensagens anteriores."); }
    finally { setPreviousBusy(false); }
  }

  const selected = directory?.people.find(person => person.employeeId === peerId);
  return <div className="pln-chat no-print">
    {open && <section className="pln-chat-panel" aria-labelledby="pln-chat-title"
      onKeyDown={event => { if (event.key === "Escape") close(); }}>
      <header className="pln-chat-head"><div><p>ESPAÇO DE TRABALHO</p><h2 ref={title} tabIndex={-1} id="pln-chat-title">Chat interno</h2></div>
        <button className="pln-collab-icon" type="button" aria-label="Fechar chat" onClick={close}><X size={20}/></button>
      </header>
      {status !== "active" || !directory ? <p className="pln-chat-empty" role="status">{status === "checking" ? "Verificando seu acesso…" : status === "restricted"
        ? "Seu usuário ainda não está habilitado para o chat da empresa." : "Chat indisponível agora. Feche e reabra para tentar novamente."}</p>
        : <div className="pln-chat-grid">
          <label className="pln-chat-directory">Funcionário
            <select value={peerId} onChange={event => choose(event.target.value)}>
              <option value="">Selecione uma pessoa</option>
              {directory.people.map(person => <option value={person.employeeId} key={person.employeeId}>
                {person.displayName}{person.online ? " · Online" : ""}
              </option>)}
            </select>
          </label>
          {selected ? <>
            <div className="pln-chat-history" aria-label="Mensagens">
              {earlier !== null && <button className="button secondary" type="button" disabled={previousBusy} onClick={() => void more()}>Carregar anteriores</button>}
              {!messages.length && <p className="pln-chat-empty">Ainda sem mensagens nesta conversa.</p>}
              {messages.map(item => <article key={item.id} className={item.senderId === directory.self.employeeId ? "pln-chat-message mine" : "pln-chat-message"}>
                <strong>{item.senderId === directory.self.employeeId ? "Você" : selected.displayName}</strong>
                <p>{item.text}</p><time dateTime={new Date(item.createdAt).toISOString()}>
                  {new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(item.createdAt)}
                </time>
              </article>)}
            </div>
            {error && <p className="pln-chat-error" role="status">{error}</p>}
            <form className="pln-chat-compose" onSubmit={send}>
              <textarea value={draft} onChange={event => setDraft(event.target.value)} maxLength={1000} aria-label="Mensagem de chat" placeholder="Escreva uma mensagem" rows={2}/>
              <button aria-label="Enviar mensagem" className="button primary" type="submit" disabled={sending || !draft.trim()}><Send size={17}/></button>
            </form>
          </> : <p className="pln-chat-empty">{directory.people.length ? "Escolha uma pessoa para abrir a conversa." : "Nenhum outro funcionário habilitado na sua empresa."}</p>}
        </div>}
    </section>}
    <button ref={trigger} type="button" className="pln-chat-trigger" onClick={() => open ? close() : setOpen(true)} aria-expanded={open}>
      <MessageCircle size={19}/><span>Chat interno</span>
    </button>
  </div>;
}
