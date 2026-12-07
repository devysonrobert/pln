"use client";

import { useEffect, useId, useRef, useState } from "react";
import { BookOpen, LoaderCircle, Trash2 } from "lucide-react";
import type { Catalog } from "@/lib/catalog-types";
import { api, errorText } from "@/lib/catalog-client";
import { ErrorNotice, Modal } from "./ui";

export default function CatalogDeleteDialog({ catalog, onClose, onDeleted }: { catalog: Catalog; onClose: () => void; onDeleted: (catalog: Catalog) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  useEffect(() => { cancelRef.current?.focus(); }, []);

  function close() { if (!inFlight.current) onClose(); }

  async function remove() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ deleted: true }>(`/api/catalogs/${encodeURIComponent(catalog.id)}`, { method: "DELETE" });
      if (result.deleted !== true) throw new Error("A exclusão não foi confirmada. Atualize a lista e tente novamente.");
      onDeleted(catalog);
    } catch (cause) {
      setError(errorText(cause));
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <Modal title="Excluir catálogo?" eyebrow="GERENCIAR CATÁLOGO" role="alertdialog" descriptionId={descriptionId} closeDisabled={busy} onClose={close}>
    <div className="modal-body catalog-delete-body" aria-busy={busy}>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="catalog-delete-selection"><span><BookOpen size={23} strokeWidth={1.5}/></span><div><strong>{catalog.name}</strong>{catalog.client && <p>{catalog.client}</p>}<small>{catalog.itemCount.toLocaleString("pt-BR")} referência{catalog.itemCount === 1 ? "" : "s"}</small></div></div>
      <div id={descriptionId} className="catalog-delete-description"><p>Este catálogo e sua seleção serão excluídos definitivamente. Esta ação não pode ser desfeita.</p><p>As peças e fotos do acervo, as propostas e os pedidos continuam disponíveis.</p></div>
    </div>
    <footer className="modal-footer"><button ref={cancelRef} type="button" className="button secondary" disabled={busy} onClick={close}>Cancelar</button><button type="button" className="button catalog-delete-confirm" disabled={busy} onClick={() => void remove()}>{busy ? <LoaderCircle className="spin" size={17}/> : <Trash2 size={17}/>}<span aria-live="polite">{busy ? "Excluindo…" : "Excluir catálogo"}</span></button></footer>
  </Modal>;
}
