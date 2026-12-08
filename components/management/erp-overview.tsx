"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, BriefcaseBusiness, ChartNoAxesColumn, ChevronRight, CircleHelp, Upload, FileCheck2, Home, Images, Palette, Search, Shirt, WalletCards, X } from "lucide-react";
import type { CatalogStats } from "@/lib/catalog-types";

export const erpDestinations = [
  { id: "home", label: "Visão geral", hint: "Início · rotinas do ERP", icon: Home },
  { id: "commercial", label: "Vendas", hint: "Comercial · propostas e pedidos", icon: BriefcaseBusiness },
  { id: "portfolio", label: "Carteira", hint: "Comercial · entrega e saldo a faturar", icon: ChartNoAxesColumn },
  { id: "references", label: "Referências", hint: "Designer · peças e fotos", icon: Shirt },
  { id: "catalogs", label: "Catálogos", hint: "Designer · seleções de peças", icon: BookOpen },
  { id: "colors", label: "Tabelas de cores", hint: "Designer · cores e tecidos", icon: Palette },
  { id: "finance", label: "Financeiro", hint: "Contas a pagar e a receber", icon: WalletCards },
  { id: "fiscal", label: "Fiscal", hint: "Homologação, documentos e histórico Planner", icon: FileCheck2 },
  { id: "import", label: "Importar acervo", hint: "Designer · planilha e fotos", icon: Upload },
  { id: "help", label: "Como usar", hint: "Ajuda e rotinas do ERP", icon: CircleHelp },
  { id: "indicators", label: "Indicadores", hint: "Visão por setor e mês de referência", icon: ChartNoAxesColumn },
] as const;
export type ErpDestination = typeof erpDestinations[number]["id"];
/** Telas fora do menu (o Início já mostra os indicadores; a ajuda antiga foi retirada) também saem da busca. */
const jumpDestinations = erpDestinations.filter(item => item.id !== "help" && item.id !== "indicators");
const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function ErpJump({ onNavigate }: { onNavigate: (id: ErpDestination) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = jumpDestinations.filter(item => normalize(query).trim().split(/\s+/).every(word => normalize(item.label + " " + item.hint).includes(word)));
  function open() {
    if (dialog.current?.open) { input.current?.focus(); return; }
    if (document.querySelector("dialog[open], [aria-modal='true']")) return;
    setQuery(""); setActive(0); dialog.current?.showModal(); input.current?.focus();
  }
  useEffect(() => {
    function hotkey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        if (!dialog.current?.open && document.querySelector("dialog[open], [aria-modal='true']")) return;
        event.preventDefault(); open();
      }
    }
    window.addEventListener("keydown", hotkey);
    return () => window.removeEventListener("keydown", hotkey);
  }, []);
  function choose(id: ErpDestination) { dialog.current?.close(); onNavigate(id); }
  return <>
    <button type="button" className="erp-search-trigger" onClick={open}><Search size={17} aria-hidden="true"/><span>Buscar telas do ERP</span><kbd>Ctrl K</kbd></button>
    <dialog className="erp-jump" ref={dialog} aria-labelledby="erp-jump-title">
      <header><h2 id="erp-jump-title">Ir para uma tela</h2><form method="dialog"><button type="submit" aria-label="Fechar busca"><X size={21} aria-hidden="true"/></button></form></header>
      <input ref={input} type="search" value={query} aria-label="Nome da tela ou do módulo" placeholder="Ex.: carteira, catálogo ou fiscal" onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault(); if (results.length) setActive(i => (i + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
        } else if (e.key === "Enter" && results[active]) { e.preventDefault(); choose(results[active].id); }
      }}/>
      <ul>{results.map((item, i) => <li key={item.id}><button className={i === active ? "jump-highlight" : undefined} type="button" onClick={() => choose(item.id)}><item.icon size={18} aria-hidden="true"/><span><strong>{item.label}</strong><small>{item.hint}</small></span><ChevronRight size={17} aria-hidden="true"/></button></li>)}</ul>
      {!results.length && <p role="status">Nenhuma tela encontrada. Tente outro nome.</p>}
    </dialog>
  </>;
}

export function ErpOverview({ stats, failed, onNavigate, indicators }: { stats: CatalogStats | null; failed: boolean; onNavigate: (id: ErpDestination) => void; indicators?: ReactNode }) {
  // Com o painel de setores, o Início mostra só ele: atalhos e notas repetiam o menu.
  if (indicators) return <div className="erp-overview">{indicators}</div>;
  return <div className="erp-overview">
    {indicators ?? <section aria-labelledby="erp-metrics-title">
      <h2 id="erp-metrics-title">Acervo em números</h2>
      <p className="erp-source" role="status">{failed ? "Fonte do acervo indisponível nesta consulta." : stats ? "Posição atual do módulo Designer." : "Consultando a posição do acervo…"}</p>
      <div className="erp-metrics">{[
        { label: "Referências cadastradas", value: stats?.products, icon: Shirt, id: "references" },
        { label: "Fotos no acervo", value: stats?.photos, icon: Images, id: "references" },
        { label: "Catálogos", value: stats?.catalogs, icon: BookOpen, id: "catalogs" },
      ].map(metric => <button type="button" key={metric.label} className="erp-metric" onClick={() => onNavigate(metric.id as ErpDestination)}>
        <span><metric.icon size={20} aria-hidden="true"/></span><div><p>{metric.label}</p><strong>{metric.value?.toLocaleString("pt-BR") ?? "—"}</strong></div>
      </button>)}</div>
    </section>}
    <div className="erp-workgrid">
      <section className="erp-panel" aria-labelledby="erp-quick-title"><h2 id="erp-quick-title">Acessos rápidos</h2>
        <p className="erp-source">Abra as rotinas de trabalho sem procurar no menu.</p>
        <ul>{erpDestinations.filter(i => ["commercial","portfolio","references","finance","fiscal"].includes(i.id)).map(item => <li key={item.id}><button type="button" onClick={() => onNavigate(item.id)}><item.icon size={20} aria-hidden="true"/><span><strong>{item.label}</strong><small>{item.hint}</small></span><ChevronRight size={17} aria-hidden="true"/></button></li>)}</ul>
      </section>
      <section className="erp-panel erp-context" aria-labelledby="erp-context-title"><h2 id="erp-context-title">Antes de comparar</h2><dl>
        <div><dt>Carteira comercial</dt><dd>Use o mês de entrega para acompanhar saldo a faturar.</dd></div>
        <div><dt>Financeiro</dt><dd>Use o mês de vencimento. Carteira não é saldo de caixa.</dd></div>
        <div><dt>Fiscal</dt><dd>Homologação é ambiente de teste. O histórico Planner 004 não configura a emissão da PLN 012.</dd></div>
      </dl>{!indicators && <button type="button" className="erp-outline" onClick={() => onNavigate("indicators")}>Ver indicadores por setor</button>}</section>
    </div>
  </div>;
}
