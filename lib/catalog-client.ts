export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const controller = new AbortController();
  const external = init?.signal;
  const cancel = () => controller.abort(external?.reason ?? new DOMException("Operação cancelada.", "AbortError"));
  external?.addEventListener("abort", cancel, { once: true });
  if (external?.aborted) cancel();
  const timer = setTimeout(() => controller.abort(new DOMException("A conexão demorou mais que o esperado.", "TimeoutError")), init?.body instanceof FormData ? 120_000 : 30_000);

  // A caller's cancellation signal must not remove the transport deadline. The
  // deadline covers the response body too, including a stream that never ends.
  const bounded = <R,>(work: Promise<R>): Promise<R> => new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(controller.signal.reason); };
    const cleanup = () => controller.signal.removeEventListener("abort", abort);
    work.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    controller.signal.addEventListener("abort", abort, { once: true });
    if (controller.signal.aborted) abort();
  });
  try {
    controller.signal.throwIfAborted();
    let response: Response;
    try {
      response = await bounded(fetch(url, { ...init, headers, credentials: "same-origin", cache: "no-store", signal: controller.signal }));
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw new Error("Não foi possível conectar ao sistema. Confira sua conexão e tente novamente.");
    }
    if (response.status === 401) throw new Error("Entre com sua conta ChatGPT para abrir seu acervo.");
    if (response.status === 204 && response.ok) return undefined as T;
    const json = /(?:^|\s|;)application\/(?:[a-z0-9.+-]+\+)?json(?:\s|;|$)/i.test(response.headers.get("Content-Type") || "");
    if (!json) throw new Error(response.ok ? "O servidor não retornou os dados esperados. Atualize a página e confira se sua sessão continua aberta." : "Não foi possível concluir a operação. Tente novamente.");
    let payload: unknown;
    try { payload = await bounded(response.json()); }
    catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw new Error("A resposta do servidor está incompleta ou inválida. Atualize a página e tente novamente.");
    }
    if (!response.ok) {
      const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : "Não foi possível concluir. Tente novamente.";
      throw new Error(message);
    }
    return payload as T;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") throw new Error("A conexão demorou mais que o esperado. Confira sua conexão e tente novamente.");
    // Preserve explicit cancellation so consumers can ignore abandoned work.
    if (controller.signal.aborted && !(error instanceof Error)) throw new DOMException("Operação cancelada.", "AbortError");
    throw error;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", cancel);
  }
}

export function downloadText(name: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Não foi possível concluir a operação.";
}

export function safeFilename(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 80) || "catalogo";
}
