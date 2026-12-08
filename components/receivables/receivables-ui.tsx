"use client";

import { AlertCircle, ChevronLeft, ChevronRight, FileText, Info, LoaderCircle, Search } from "lucide-react";
import type { ReactNode } from "react";
import type { ReceivableTitle, ReceivablesMatrix, ReceivablesMatrixRow, ReceivablesWeek } from "@/lib/receivables-types";
import type { ReceivablesSection } from "./use-receivables-data";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat("pt-BR");
export const money = (cents: number) => currency.format(cents / 100);
export const amount = (cents: number) => decimal.format(cents / 100);
export const count = (value: number) => integer.format(value);
export const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export function dateLabel(value: string | null | undefined, short = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return short ? `${day}/${month}` : `${day}/${month}/${year}`;
}
export function monthLabel(value: string) { const [year, month] = value.split("-"); return `${MONTHS[Number(month) - 1] || "Mês"} ${year}`; }
export function todayLocal() { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }

export function SectionNotice<T>({ state, label, onRetry }: { state: ReceivablesSection<T>; label: string; onRetry: () => void }) {
  if (state.error) return <div className="rec-section-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível carregar {label}.</strong><p>{state.error}</p></div><button type="button" className="button secondary" onClick={onRetry} disabled={state.loading}>Tentar novamente</button></div>;
  if (!state.data || !state.current) return <div className="rec-loading" role="status"><LoaderCircle size={19} className="spin"/><span>Carregando {label}…</span></div>;
  if (state.loading) return <div className="rec-loading rec-loading-compact" role="status"><LoaderCircle size={15} className="spin"/><span>Atualizando {label}…</span></div>;
  return null;
}

export function EmptySection({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="rec-empty"><span className="rec-empty-icon"><Search size={25} strokeWidth={1.4}/></span><h3>{title}</h3><p>{children}</p>{action}</div>;
}

export function Pagination({ page, pageSize, total, onPage, busy = false, unit = "registros" }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; busy?: boolean; unit?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <div className="rec-pagination"><span>{total ? `${count((page - 1) * pageSize + 1)}–${count(Math.min(page * pageSize, total))} de ${count(total)}` : "0"} {unit}</span><div><button type="button" className="button secondary" aria-label="Página anterior" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={16}/><span>Anterior</span></button><span>{page} / {pages}</span><button type="button" className="button secondary" aria-label="Próxima página" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}><span>Próxima</span><ChevronRight size={16}/></button></div></div>;
}

export function StatusBadge({ status }: { status: ReceivableTitle["status"] }) {
  const labels = { overdue: "Vencido", today: "Vence hoje", future: "A vencer", closed: "Sem saldo", canceled: "Cancelado" };
  return <span className={`rec-badge rec-status-${status || "future"}`}>{labels[status || "future"]}</span>;
}

function directDiscountClass(name: string) {
  const group=name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toUpperCase().replace(/\s+/g," ");
  return group==="TORRA TORRA" ? "rec-discount-torra" : group==="BESNI" ? "rec-discount-besni" : group==="ESKALA" ? "rec-discount-eskala" : undefined;
}
function DirectDiscount({group}:{group:string}) { return directDiscountClass(group) ? <small className="rec-direct-label">Desconto direto</small> : null; }

export function TitleTable({ rows, disabled = false, onToggle, onDetail }: { rows: ReceivableTitle[]; disabled?: boolean; onToggle?: (row: ReceivableTitle, selected: boolean) => void; onDetail: (row: ReceivableTitle) => void }) {
  return <div className="rec-table-scroll"><table className="rec-table rec-titles-table"><thead><tr>{onToggle && <th scope="col" className="rec-select-column"><span className="sr-only">Na carteira simples</span></th>}<th scope="col">Nota / parcela</th><th scope="col">Cliente / grupo econômico</th><th scope="col">Empresa</th><th scope="col">Vencimento</th><th scope="col" className="rec-number">Saldo a receber</th><th scope="col">Situação</th><th scope="col"><span className="sr-only">Detalhes</span></th></tr></thead><tbody>{rows.map(row => <tr key={row.titleKey} className={row.groupIsClient ? undefined : directDiscountClass(row.economicGroup)}>
    {onToggle && <td className="rec-select-column"><input type="checkbox" checked={!!row.selected} disabled={disabled} aria-label={`${row.selected ? "Retirar" : "Incluir"} parcela ${row.duplicata} da empresa ${row.companyAlias} na carteira simples`} onChange={event => onToggle(row, event.target.checked)}/></td>}
    <td className="rec-col-note"><button type="button" className="rec-cell-link" onClick={() => onDetail(row)}>{row.note || "Sem NF"}</button><small>{row.duplicata}</small></td>
    <td className="rec-client-cell"><strong title={row.clientName}>{row.clientName}</strong><small title={row.economicGroup}>{row.groupIsClient ? "Razão social como grupo" : row.economicGroup}</small>{!row.groupIsClient && <DirectDiscount group={row.economicGroup}/>}</td>
    <td className="rec-col-company"><span>{row.companyAlias}</span><small>{row.titleType}</small></td>
    <td className="rec-col-due"><span>{dateLabel(row.effectiveDueOn)}</span>{row.extendedDueOn && row.extendedDueOn !== row.dueOn && <small>Prorrogado</small>}</td>
    <td className="rec-number rec-col-balance"><strong>{money(row.balanceCents)}</strong></td>
    <td className="rec-col-status"><StatusBadge status={row.status}/>{!onToggle && !row.selected && <small>Fora da seleção</small>}</td>
    <td className="rec-col-detail"><button type="button" className="rec-icon-button" aria-label={`Detalhes da parcela ${row.duplicata}`} onClick={() => onDetail(row)}><FileText size={17}/></button></td>
  </tr>)}</tbody></table></div>;
}

export function MonthMatrix({ data, onCell, onGroup }: { data: ReceivablesMatrix; onCell: (row: ReceivablesMatrixRow, week: ReceivablesWeek) => void; onGroup: (row: ReceivablesMatrixRow) => void }) {
  const maximum = Math.max(1, ...data.rows.flatMap(row => row.weeks));
  return <>
    <div className="rec-table-scroll rec-matrix-scroll"><table className="rec-table rec-matrix"><caption className="sr-only">Recebíveis de {monthLabel(data.month)}, por grupo econômico e semana. Valores em reais.</caption><thead><tr><th scope="col">Grupo econômico <small>Cliente, quando não há grupo</small></th>{data.weeks.map((week, index) => <th scope="col" key={week.key} className="rec-number"><span>Semana {index + 1}</span><small>{dateLabel(week.from, true)} – {dateLabel(week.to, true)}</small></th>)}<th scope="col" className="rec-number rec-matrix-total">Total no mês</th></tr></thead><tbody>{data.rows.map(row => <tr key={row.groupKey} className={row.isClient ? undefined : directDiscountClass(row.group)}><th scope="row"><button type="button" className="rec-group-link" onClick={() => onGroup(row)} title={row.group}>{row.group}</button>{row.isClient && <small>Razão social</small>}{!row.isClient && <DirectDiscount group={row.group}/>}</th>{data.weeks.map((week, index) => <td key={week.key} className="rec-number"><button type="button" className={`rec-matrix-cell ${row.weeks[index] ? "has-value" : ""}`} style={row.weeks[index] ? { backgroundColor: `rgba(185, 143, 58, ${.025 + row.weeks[index] / maximum * .10})` } : undefined} disabled={!row.weeks[index]} aria-label={`${row.group}, ${dateLabel(week.from)} a ${dateLabel(week.to)}: ${money(row.weeks[index] || 0)}. Ver títulos.`} onClick={() => onCell(row, week)}>{row.weeks[index] ? amount(row.weeks[index]) : <span className="rec-zero">—</span>}</button></td>)}<td className="rec-number rec-matrix-total"><button type="button" className="rec-total-link" onClick={() => onGroup(row)}>{amount(row.totalCents)}</button></td></tr>)}</tbody><tfoot><tr><th scope="row">Total do mês<small>Todos os grupos filtrados</small></th>{data.totals.map((value, index) => <td key={index} className="rec-number">{amount(value)}</td>)}<td className="rec-number rec-matrix-total">{amount(data.totalCents)}</td></tr></tfoot></table></div>
    <div className="rec-matrix-note"><Info size={15}/><span>Valores em R$. Clique em um valor para abrir os títulos. Semanas de segunda a domingo, limitadas aos dias deste mês.</span></div>
  </>;
}
