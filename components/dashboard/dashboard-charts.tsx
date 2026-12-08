"use client";

import { useState, type ReactNode } from "react";
import { moneyCompact, money, count } from "./dashboard-format";

/* Gráficos do painel em HTML/CSS: colunas e barras finas (≤ 24px), pontas
 * arredondadas de 4px, 2px de respiro entre segmentos, grade discreta.
 * Cada marca é um botão: passar o mouse ou focar mostra o valor; clicar
 * aplica o filtro correspondente. Os números completos ficam na tabela. */

export type Series = { key: string; label: string; tone: "s1" | "s2" | "critical" };
type Tip = { left: number; top: number; title: string; lines: { tone: Series["tone"]; label: string; value: string }[] } | null;

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value)), fraction = value / exponent;
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(step => fraction <= step) ?? 10) * exponent;
}

function Tooltip({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return <div className="dash-tip" role="presentation" style={{ left: tip.left, top: tip.top }}>
    <p>{tip.title}</p>
    {tip.lines.map(line => <div key={line.label}><i className={`dash-key-line ${line.tone}`} aria-hidden="true"/><strong>{line.value}</strong><span>{line.label}</span></div>)}
  </div>;
}

export function Legend({ series }: { series: Series[] }) {
  return <ul className="dash-legend">{series.map(item => <li key={item.key}><i className={`dash-key ${item.tone}`} aria-hidden="true"/>{item.label}</li>)}</ul>;
}

/** Colunas empilhadas por categoria ordenada (mês, faixa de vencimento). */
export function ColumnChart({ data, series, active, isActive, onSelect, label, emptyText, caption }: {
  data: { key: string; label: string; title: string; values: Record<string, number> }[];
  series: Series[]; active?: string; isActive?: (key: string) => boolean; onSelect?: (key: string) => void; label: string; emptyText: string; caption?: ReactNode;
}) {
  const [tip, setTip] = useState<Tip>(null);
  const totals = data.map(item => series.reduce((sum, s) => sum + Math.max(0, item.values[s.key] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  if (!data.length || totals.every(total => total === 0)) return <p className="dash-empty">{emptyText}</p>;
  const ticks = [max, max / 2, 0];
  function show(event: { currentTarget: HTMLElement }, index: number) {
    const bar = event.currentTarget, plot = bar.closest(".dash-columns") as HTMLElement;
    const a = bar.getBoundingClientRect(), b = plot.getBoundingClientRect();
    const item = data[index];
    setTip({ left: Math.min(Math.max(a.left - b.left + a.width / 2, 70), b.width - 70), top: 0, title: item.title,
      lines: [...series].reverse().map(s => ({ tone: s.tone, label: s.label, value: money(item.values[s.key] ?? 0) })) });
  }
  return <figure className="dash-chart" aria-label={label}>
    <div className="dash-columns" onPointerLeave={() => setTip(null)}>
      <div className="dash-axis" aria-hidden="true">{ticks.map(t => <span key={t}>{t === 0 ? "0" : moneyCompact(t)}</span>)}</div>
      <div className="dash-plot" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(22px, 1fr))` }}>
        {ticks.map((t, i) => <span key={t} className="dash-grid" style={{ bottom: `calc(var(--dash-label) + (100% - var(--dash-label)) * ${i === 0 ? 1 : i === 1 ? .5 : 0})` }} aria-hidden="true"/>)}
        {data.map((item, index) => {
          const total = totals[index], selected = isActive ? isActive(item.key) : active === item.key;
          const aria = `${item.title}: ${series.map(s => `${s.label} ${money(item.values[s.key] ?? 0)}`).join(", ")}`;
          return <div key={item.key} className="dash-col"><div className="dash-col-bar">
            <button type="button" className={`dash-stack${selected ? " is-active" : ""}${active && !selected ? " is-muted" : ""}`} style={{ height: `${(total / max) * 100}%` }}
              aria-label={aria} aria-pressed={onSelect ? selected : undefined} disabled={!onSelect}
              onPointerEnter={e => show(e, index)} onFocus={e => show(e, index)} onBlur={() => setTip(null)} onClick={() => onSelect?.(item.key)}>
              {series.map(s => { const v = Math.max(0, item.values[s.key] ?? 0); return v > 0 ? <span key={s.key} className={`dash-seg ${s.tone}`} style={{ flexGrow: v }}/> : null; })}
            </button></div>
            <span className="dash-col-label" aria-hidden="true">{item.label}</span>
          </div>;
        })}
      </div>
      <Tooltip tip={tip}/>
    </div>
    {caption && <figcaption>{caption}</figcaption>}
  </figure>;
}

/** Ranking horizontal: rótulo, barra (opcionalmente com a parte crítica) e um único número na ponta. */
export function BarList({ items, active, onSelect, label, critical, emptyText }: {
  items: { key: string; label: string; valueCents: number; criticalCents?: number; detail: string }[];
  active?: string; onSelect?: (key: string) => void; label: string; critical?: string; emptyText: string;
}) {
  if (!items.length) return <p className="dash-empty">{emptyText}</p>;
  const max = Math.max(1, ...items.map(item => item.valueCents));
  return <ol className="dash-bars" aria-label={label}>{items.map(item => {
    const selected = active === item.key, crit = Math.min(item.criticalCents ?? 0, item.valueCents);
    return <li key={item.key || "—"}>
      <button type="button" className={`${selected ? "is-active" : ""}${active && !selected ? " is-muted" : ""}`} aria-pressed={onSelect ? selected : undefined} disabled={!onSelect}
        title={`${item.label}: ${money(item.valueCents)}${crit ? ` (${critical} ${money(crit)})` : ""} · ${item.detail}`} onClick={() => onSelect?.(item.key)}>
        <span className="dash-bar-name">{item.label}</span>
        <span className="dash-bar-track" aria-hidden="true">
          <span className="dash-bar" style={{ width: `${Math.max(1.5, (item.valueCents / max) * 100)}%` }}>
            {crit > 0 && <span className="dash-seg critical" style={{ flexGrow: crit }}/>}
            {item.valueCents - crit > 0 && <span className="dash-seg s1" style={{ flexGrow: item.valueCents - crit }}/>}
          </span>
        </span>
        <span className="dash-bar-value">{moneyCompact(item.valueCents)}</span>
        <span className="sr-only">{money(item.valueCents)}{crit ? `, ${critical} ${money(crit)}` : ""}, {item.detail}</span>
      </button>
    </li>;
  })}</ol>;
}

export const rowsLabel = (n: number) => `${count(n)} ${n === 1 ? "registro" : "registros"}`;
