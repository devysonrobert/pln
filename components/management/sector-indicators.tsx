"use client";

import { useEffect, useState } from "react";
import { BarChart3, CircleHelp, RefreshCw } from "lucide-react";
import ShareSummary from "../collaboration/share-summary";
import { sectorQueries, sectorResult, sectorSummary, type Sector } from "../../lib/sector-indicators";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const initialMonth = () => new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date());
const dateLabel = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) + " (Brasília)";
type PanelState = { key: string; results: Record<string, Sector>; stamp: string };

export function SectorIndicators() {
  const [month, setMonth] = useState(initialMonth);
  const [revision, refresh] = useState(0);
  const key = month + ":" + revision;
  const [data, setData] = useState<PanelState | null>(null);
  const current = data?.key === key ? data : null;
  const queries = sectorQueries(month);
  const results = queries.flatMap(([title]) => current?.results[title] ? [current.results[title]] : []);
  const complete = results.length === queries.length;
  const summary = complete && current ? sectorSummary(results, current.stamp) : "";

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 20000);
    const requests = sectorQueries(month);
    function settle(sector: Sector) {
      if (!active) return;
      const stamp = dateLabel();
      setData(previous => ({
        key, stamp,
        results: { ...(previous?.key === key ? previous.results : {}), [sector.title]: sector },
      }));
    }
    void Promise.all(requests.map(async ([title, source, url]) => {
      try {
        const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: controller.signal });
        if (!response.ok) throw Error("Fonte indisponível");
        settle(sectorResult(title, source, await response.json()));
      } catch {
        settle({ title, source, metrics: [], notice: "Fonte indisponível nesta consulta.", unavailable: true });
      }
    })).finally(() => clearTimeout(timeout));
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, [key, month]);

  return <section className="pln-sector" aria-label="Indicadores por setor">
    <div className="pln-sector-toolbar">
      <div className="pln-sector-intro"><span className="pln-sector-icon"><BarChart3 size={21} aria-hidden="true"/></span>
        <div><h2>Visão por setor</h2><p>Carteira por entrega. Financeiro por vencimento. Os demais cartões mostram a posição atual.</p></div>
      </div>
      <div className="pln-sector-controls">
        <label>Mês de referência <input type="month" value={month}
          onChange={event => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value) && event.target.value !== month) { setMonth(event.target.value); refresh(value => value + 1); } }}/></label>
        <button className="button secondary" type="button" onClick={() => refresh(value => value + 1)}>
          <RefreshCw size={16} aria-hidden="true"/> Atualizar
        </button>
        <ShareSummary summary={summary}/>
      </div>
    </div>
    <p className="pln-sector-stamp" role="status">{complete && current ? (results.some(s => s.unavailable) ? "Consulta parcial em " : "Consulta concluída em ") + current.stamp : "Fontes respondidas: " + results.length + " de " + queries.length}</p>
    <div className="pln-sector-grid">
      {queries.map(([title, source]) => {
        const sector = current?.results[title];
        return <article key={title} className="pln-sector-card" aria-busy={!sector}>
          <header><h3>{title}</h3><p>{sector?.source ?? source}</p></header>
          {!sector ? <p className="pln-sector-notice">Consultando fonte…</p>
            : sector.notice ? <p className="pln-sector-notice">{sector.notice}</p> : <dl>
            {sector.metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt>
              <dd>{metric.money ? brl.format(metric.value / 100) : metric.value.toLocaleString("pt-BR")}</dd></div>)}
          </dl>}
        </article>;
      })}
    </div>
    <aside className="pln-sector-note"><CircleHelp size={18} aria-hidden="true"/>
      <div><strong>Como interpretar</strong><p>Carteira comercial: mês de entrega dentro da última posição importada, não histórico de posições. Contas a receber mostra os títulos lançados no ERP; Carteira a receber mostra a carteira importada (Carteira simples), só das notas selecionadas. Cadastro fiscal não comprova autorização de emissão. PCP, estoque físico e RH estão sem fonte integrada neste painel.</p></div>
    </aside>
  </section>;
}
