"use client";

import type { ReactNode } from "react";
import { ArrowRight, FileSpreadsheet, ChevronLeft, ChevronRight } from "lucide-react";

const numberFormatter = new Intl.NumberFormat("pt-BR");
const currencyFormatter = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compactCurrencyFormatter = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1, style: "currency", currency: "BRL" });
export const count = (value: number) => numberFormatter.format(value);
export const money = (cents: number) => currencyFormatter.format(cents / 100);
export const compactMoney = (cents: number) => compactCurrencyFormatter.format(cents / 100);
export const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const SHORT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
export function dateLabel(value: string) {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join("/");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function PortfolioEmpty({ title, children, onImport }: { title: string; children: ReactNode; onImport?: () => void }) {
  return <section className="portfolio-empty"><span className="portfolio-empty-icon"><FileSpreadsheet size={31} strokeWidth={1.35}/></span><h2>{title}</h2><p>{children}</p>{onImport && <button type="button" className="button primary" onClick={onImport}>Importar CSV da carteira<ArrowRight size={16}/></button>}</section>;
}

export function PortfolioPagination({ total, page, pageSize, busy, onPage, unit = "linhas", contextLabel = "carteira" }: { total: number; page: number; pageSize: number; busy?: boolean; onPage: (page: number) => void; unit?: string; contextLabel?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <div className="portfolio-pagination"><span>{total ? `${count((page - 1) * pageSize + 1)}–${count(Math.min(page * pageSize, total))} de ${count(total)} ${unit}` : "Nenhum resultado nesta seleção"}</span><div><button type="button" className="icon-button" aria-label={`Página anterior da ${contextLabel}`} disabled={busy || page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={18}/></button><span>{page} / {pages}</span><button type="button" className="icon-button" aria-label={`Próxima página da ${contextLabel}`} disabled={busy || page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={18}/></button></div></div>;
}
