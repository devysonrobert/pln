"use client";

import type { ReactNode } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Inbox, LoaderCircle } from "lucide-react";
import type { SalesDocumentSummary, SalesKind, SalesStatus } from "@/lib/sales-types";
import { salesStatusLabel } from "@/lib/sales-types";
import { formatBRL, salesToday } from "@/lib/sales-money";
import { Modal } from "@/components/catalog/ui";

export const money = formatBRL;
export const count = (value: number) => new Intl.NumberFormat("pt-BR").format(value);
/** Quantidade com o substantivo concordando: "1 proposta", "3 propostas". */
export const countOf = (value: number, singular: string, plural: string) => `${count(value)} ${value === 1 ? singular : plural}`;
export function shortDate(value: string) {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join("/");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}
export function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}
export const todayBrazil = salesToday;
export function dateAfter(days: number) {
  const date = new Date(`${todayBrazil()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function confirmDiscard(dirty: boolean) { return !dirty || window.confirm("Você tem alterações ainda não salvas. Deseja descartá-las e continuar?"); }

export function StatusBadge({ kind, status }: { kind: SalesKind; status: SalesStatus }) {
  return <span className={`sales-status sales-status-${status}`}><i aria-hidden="true"/>{salesStatusLabel(kind, status)}</span>;
}
export function SalesEmpty({ title, children, action, actionLabel }: { title: string; children: ReactNode; action?: () => void; actionLabel?: string }) {
  return <div className="sales-empty"><span className="sales-empty-icon"><Inbox size={25} strokeWidth={1.4}/></span><h3>{title}</h3><p>{children}</p>{action && <button className="button secondary" onClick={action}>{actionLabel}<ArrowRight size={16}/></button>}</div>;
}
export function SalesPagination({ total, page, pageSize, busy, onPage }: { total: number; page: number; pageSize: number; busy?: boolean; onPage: (page: number) => void }) {
  if (total <= pageSize) return null;
  const last = Math.ceil(total / pageSize);
  return <div className="sales-pagination"><span>{count((page - 1) * pageSize + 1)}–{count(Math.min(page * pageSize, total))} de {count(total)}</span><div><button className="icon-button" aria-label="Página anterior" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={18}/></button><span>{page} / {last}</span><button className="icon-button" aria-label="Próxima página" disabled={busy || page >= last} onClick={() => onPage(page + 1)}><ChevronRight size={18}/></button></div></div>;
}
export function SalesConfirm({ title, children, actionLabel, busy, onClose, onConfirm }: { title: string; children: ReactNode; actionLabel: string; busy?: boolean; onClose: () => void; onConfirm: () => void }) {
  return <Modal title={title} eyebrow="CONFIRMAR ALTERAÇÃO" onClose={() => { if (!busy) onClose(); }}><div className="sales-modal-body"><div className="sales-confirm-copy">{children}</div><div className="sales-form-actions"><button className="button secondary" disabled={busy} onClick={onClose}>Voltar</button><button className="button primary" disabled={busy} onClick={onConfirm}>{busy && <LoaderCircle className="spin" size={16}/>} {actionLabel}</button></div></div></Modal>;
}
export function DocumentTable({ items, onOpen, showKind = false, dateMode = "default" }: { items: SalesDocumentSummary[]; onOpen: (id: string) => void; showKind?: boolean; dateMode?: "default" | "followup" }) {
  const onlyOrders = items.length > 0 && items.every(item => item.kind === "order");
  const dateLabel = dateMode === "followup" ? "Próximo contato" : onlyOrders ? "Entrega prevista" : showKind ? "Contato / entrega" : "Próximo contato";
  return <div className="sales-table-scroll"><table className="sales-table sales-doc-table"><thead><tr><th>{showKind ? "Documento" : "Identificação"}</th><th>Cliente</th><th>Etapa</th><th>{dateLabel}</th><th className="sales-number">Valor total</th><th><span className="sr-only">Abrir</span></th></tr></thead><tbody>{items.map(item => <tr key={item.id} className="sales-row-link" onClick={() => onOpen(item.id)}><td className="sales-col-doc"><button className="sales-doc-link" onClick={event => { event.stopPropagation(); onOpen(item.id); }}><strong>{item.code}</strong><span>{item.title}</span></button>{showKind && <small className="sales-table-caption">{item.kind === "proposal" ? "Proposta" : "Pedido"}</small>}</td><td className="sales-col-customer"><span className="sales-truncate">{item.customerName}</span></td><td className="sales-col-status"><StatusBadge kind={item.kind} status={item.status}/></td><td className={`sales-col-date${(dateMode === "followup" ? item.followUpOn : item.kind === "order" ? item.deliveryOn : item.followUpOn) ? "" : " sales-col-empty"}`} data-label={dateLabel}><span>{shortDate(dateMode === "followup" ? item.followUpOn : item.kind === "order" ? item.deliveryOn : item.followUpOn)}</span>{dateMode !== "followup" && showKind && item.kind === "order" && item.deliveryOn && <small className="sales-table-caption">Entrega prevista</small>}</td><td className="sales-number sales-col-value"><strong>{money(item.totals.totalCents)}</strong>{item.totals.totalCents === null && item.totals.knownSubtotalCents > 0 && <small className="sales-table-caption">{money(item.totals.knownSubtotalCents)} informados</small>}</td><td className="sales-col-open"><button className="icon-button" tabIndex={-1} aria-label={`Abrir ${item.code}`} onClick={event => { event.stopPropagation(); onOpen(item.id); }}><ArrowRight size={17}/></button></td></tr>)}</tbody></table></div>;
}
