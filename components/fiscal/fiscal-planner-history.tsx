"use client";

import { useEffect, useMemo, useState } from "react";
import { Archive, Info, Search } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { PlannerHistory } from "@/lib/planner-history";

const count = (n = 0) => n.toLocaleString("pt-BR");
const date = (iso: string) => iso.split("-").reverse().join("/");
const pageSize = 20;

export default function FiscalPlannerHistory() {
  const [data, setData] = useState<PlannerHistory | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [uf, setUf] = useState("");
  const [page, setPage] = useState(1);
  const [revision, retry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<PlannerHistory>("/api/fiscal/planner-history", { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (result.companyCode !== "4" || result.schemaVersion !== 1) throw Error("Origem fiscal não reconhecida.");
        setData(result);
      })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [revision]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return data?.groups.filter(g => (!uf || g.uf === uf) &&
      (!q || [g.natureza, ...g.catalogCodes, ...g.observedBenefits].some(v => v.toUpperCase().includes(q)))) ?? [];
  }, [data, search, uf]);

  if (error) return <section className="fiscal-connection-note" role="alert"><Info size={20}/><div><strong>Base histórica indisponível</strong><p>{error}</p></div><button className="button secondary" type="button" onClick={() => { setError(""); retry(v => v + 1); }}>Tentar novamente</button></section>;
  if (!data) return <p className="fiscal-loading" role="status">Carregando base histórica da Planner…</p>;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const states = [...new Set(data.groups.map(g => g.uf))].sort();
  return <section className="fiscal-pln-presets" aria-labelledby="planner-history-heading">
    <header className="fiscal-heading"><div><span className="eyebrow">SYSTÊXTIL · EMPRESA 004</span><h2 id="planner-history-heading">Histórico fiscal da Planner</h2>
      <p>Referência de consulta • {date(data.startDate)} a {date(data.endDate)} • {data.sourceLabel}</p></div><span className="fiscal-badge">Somente leitura</span></header>
    <div className="fiscal-presets-summary" aria-label="Resumo do arquivo">
      <div><strong>{count(data.counts.SAIDA_NOTA)}</strong><span> Notas de saída</span></div>
      <div><strong>{count(data.counts.SAIDA_ITEM)}</strong><span> Itens de saída</span></div>
      <div><strong>{count(data.counts.NATUREZA)}</strong><span> Naturezas no cadastro</span></div>
    </div>
    <section className="fiscal-connection-note"><Archive size={21} aria-hidden="true"/><div><strong>Histórico da Planner, separado da PLN 012</strong>
      <p>{count(data.totalRows)} linhas verificadas. Nenhuma chave duplicada de nota ou item, nem item sem nota. A origem não contém movimentos de entrada, apenas o mapa de campos e chaves.</p>
      <p>O arquivo traz CFOP completo em {count(data.fullCfopItems)} itens e em {count(data.fullCfopNotes)} notas. Os códigos do cadastro abaixo são originais do Systêxtil; não são CFOP confirmado. Nada aqui altera a emissão ou valida benefício fiscal.</p></div></section>
    <header className="fiscal-heading"><div><h3>Operações registradas por natureza e UF</h3><p>UF informada na natureza do item, não necessariamente a UF do destinatário. {count(data.benefitItems)} itens com benefício preenchido na origem.</p></div></header>
    <div className="fiscal-company-filters">
      <label className="fiscal-search"><Search size={17} aria-hidden="true"/><span className="sr-only">Buscar por natureza, código do cadastro ou benefício</span><input type="search" placeholder="Natureza, código ou benefício" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}/></label>
      <label className="fiscal-company-select"><span className="sr-only">UF da natureza</span><select value={uf} onChange={e => { setUf(e.target.value); setPage(1); }}><option value="">Todas as UFs da natureza</option>{states.map(s => <option key={s}>{s}</option>)}</select></label>
    </div>
    <div className="planner-history-table" tabIndex={0} aria-label="Operações históricas por natureza e UF">
      <table><thead><tr><th scope="col">Natureza</th><th scope="col">UF da natureza</th><th scope="col">Itens</th><th scope="col">Cód. no cadastro</th><th scope="col">Itens com benefício</th><th scope="col">Códigos observados</th></tr></thead>
      <tbody>{filtered.slice((page - 1) * pageSize, page * pageSize).map(g => <tr key={g.natureza + "|" + g.uf}><th scope="row">{g.natureza}</th><td>{g.uf}</td><td>{count(g.items)}</td><td>{g.catalogCodes.join(" · ") || "Não identificado"}</td><td>{count(g.withBenefit)}</td><td>{g.observedBenefits.join(" · ") || "—"}</td></tr>)}</tbody></table>
    </div>
    {!filtered.length && <p role="status">Nenhuma natureza encontrada para os filtros escolhidos.</p>}
    <div className="button-row"><button className="button secondary" type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</button><span aria-live="polite">{count(filtered.length)} combinações · {page}/{pages}</span><button className="button secondary" type="button" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Próxima</button></div>
  </section>;
}
