"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X, Shirt, AlertCircle, LoaderCircle } from "lucide-react";
import type { Product } from "@/lib/catalog-types";

export function Modal({ title, eyebrow, children, onClose, wide = false, closeDisabled = false, role = "dialog", descriptionId }: { title: string; eyebrow?: string; children: ReactNode; onClose: () => void; wide?: boolean; closeDisabled?: boolean; role?: "dialog" | "alertdialog"; descriptionId?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { ref.current?.showModal(); const old = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = old; }; }, []);
  return <dialog ref={ref} role={role} aria-labelledby={titleId} aria-describedby={descriptionId} className={`modal ${wide ? "modal-wide" : ""}`} onCancel={event => { event.preventDefault(); if (!closeDisabled) onClose(); }} onClick={event => { if (!closeDisabled && event.target === ref.current) onClose(); }}>
    <div className="modal-inner">
      <header className="modal-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2 id={titleId}>{title}</h2></div><button type="button" className="icon-button" aria-label="Fechar" disabled={closeDisabled} onClick={onClose}><X size={21}/></button></header>
      {children}
    </div>
  </dialog>;
}

export function ErrorNotice({ children }: { children: ReactNode }) {
  return <div className="error-notice" role="alert"><AlertCircle size={18}/><span>{children}</span></div>;
}

export function Loading({ label = "Carregando seu acervo…" }: { label?: string }) {
  return <div className="loading-state" role="status"><LoaderCircle size={23} className="spin"/><span>{label}</span></div>;
}

export function GarmentPlaceholder({ className = "" }: { className?: string }) {
  return <div className={`garment-placeholder ${className}`} aria-label="Referência sem foto"><Shirt strokeWidth={.8}/><span>Sem foto</span></div>;
}

export function TechnicalFields({ product }: { product: Product }) {
  const fields = [["Tecido", product.fabric], ["Cores", product.colors], ["Tamanhos", product.sizes], ["Coleção", product.collection]];
  return <dl className="technical-fields">{fields.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export const views = [{ value: "frente", label: "Frente" }, { value: "costas", label: "Costas" }, { value: "lateral", label: "Lateral" }, { value: "detalhe", label: "Detalhe" }, { value: "outro", label: "Outro" }];
