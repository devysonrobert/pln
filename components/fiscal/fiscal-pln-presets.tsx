"use client";

import { useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { FISCAL_FIELDS, FISCAL_PRESET_ROWS, FISCAL_REFERENCE_DATE, FISCAL_SOURCES, REGULATORY_MILESTONES, RTC_BASELINES, filterPlnFiscalPresets } from "@/lib/fiscal-pln-presets";

const ufs = [...new Set(FISCAL_PRESET_ROWS.map(row => row.uf))].sort();
const codes = new Set(FISCAL_PRESET_ROWS.map(row => row.cfop)).size;
const codeLabel = (code: string) => code.slice(0, 1) + "." + code.slice(1);
const sourceNames = {
  cfop: "CFOP · RICMS-SP", nfe: "Notas Técnicas da NF-e", classTrib: "Tabelas IBS/CBS", ncm: "NCM e TIPI · Classif",
  rtc: "LC 214/2025 atualizada", calendar: "Cronograma Receita / CGIBS", benefit: "Tabela cBenef de SP",
  textile: "Benefício têxtil · art. 52", interstate: "ICMS interestadual · Res. 22/1989", imports: "ICMS de importados · Res. 13/2012",
  schedules: "Aviso de implantação das NTs de dezembro", sped: "Escriturações e programas SPED",
} as const;

export default function FiscalPlnPresets() {
  const [query, setQuery] = useState("");
  const [uf, setUf] = useState("");
  const [onlyXml, setOnlyXml] = useState(false);
  const rows = filterPlnFiscalPresets(query, uf, onlyXml);
  return <section className="fiscal-pln-presets" aria-labelledby="pln-fiscal-presets">
    <header className="fiscal-heading"><div>
      <h2 id="pln-fiscal-presets">Parâmetros fiscais da PLN</h2>
      <p>NF-e 55 de saída · Emitente paulista · Lucro Real · Referências revisadas em {FISCAL_REFERENCE_DATE.split("-").reverse().join("/")}</p>
    </div></header>
    <div className="fiscal-presets-summary">
      <div><strong>{codes}</strong><span>CFOPs</span></div>
      <div><strong>{FISCAL_PRESET_ROWS.length}</strong><span>Combinações CFOP e UF</span></div>
      <div><strong>{FISCAL_PRESET_ROWS.filter(row => row.sampleXmlCount > 0).length}</strong><span>Cenários com XML de referência</span></div>
    </div>
    <div className="fiscal-presets-notice"><AlertTriangle size={19} aria-hidden="true"/><p><strong>Pré-cadastro para revisão, não autoriza emissão.</strong> CFOP e UF já vêm preenchidos. Os dados dos XMLs são históricos e não alimentam o cálculo automático. Nenhuma regra está aprovada.</p></div>
    <div className="fiscal-company-filters">
      <label className="fiscal-search"><Search size={17} aria-hidden="true"/><span className="sr-only">Buscar CFOP ou operação</span><input type="search" placeholder="Buscar CFOP ou operação" value={query} maxLength={80} onChange={e => setQuery(e.target.value)}/></label>
      <label className="fiscal-company-select"><span className="sr-only">UF de destino</span><select value={uf} onChange={e => setUf(e.target.value)}><option value="">Todas as UFs de destino</option>{ufs.map(state => <option key={state} value={state}>{state}</option>)}</select></label>
      <label className="fiscal-checkbox"><input type="checkbox" checked={onlyXml} onChange={e => setOnlyXml(e.target.checked)}/>Apenas com XML</label>
    </div>
    <p className="fiscal-presets-count" aria-live="polite">{rows.length} de {FISCAL_PRESET_ROWS.length} combinações</p>
    <div className="fiscal-preset-list">
      {!rows.length && <p>Nenhuma combinação encontrada. Ajuste os filtros.</p>}
      {rows.map(row => <details key={row.cfop + row.uf}>
        <summary><span className="fiscal-preset-key">{codeLabel(row.cfop)} · {row.uf}</span><strong>{row.label}</strong><span className="fiscal-preset-state">{row.alert ? "Conferência prioritária" : row.sampleXmlCount ? "Tem XML de referência" : "A validar"}</span></summary>
        <div className="fiscal-preset-detail">
          <p><strong>Escopo:</strong> {row.scope} · NF-e 55 de saída</p>
          <p><strong>Antes de aprovar:</strong> {row.review}</p>
          {row.sampleDescription && <p><strong>Histórico, sem aplicação automática:</strong> {row.sampleDescription}</p>}
          {row.alert && <p className="fiscal-preset-alert">{row.alert}</p>}
          <p><strong>Regra fiscal:</strong> pendente de validação. Emissão indisponível neste painel.</p>
        </div>
      </details>)}
    </div>
    <div className="fiscal-preset-list fiscal-preset-help">
      <details><summary><strong>Campos para revisão fiscal</strong></summary><dl className="fiscal-preset-detail">{FISCAL_FIELDS.map(([field, description]) => <div key={field}><dt>{field}</dt><dd>{description}</dd></div>)}</dl></details>
      <details><summary><strong>Vigências e fontes oficiais</strong></summary><div className="fiscal-preset-detail">
        <p>Alíquotas gerais de referência da transição, sem cálculo automático e sujeitas ao enquadramento de cada operação:</p>
        <ul>{RTC_BASELINES.map(row => <li key={row.from}>{row.from.slice(0,4)}{row.through.slice(0,4) !== row.from.slice(0,4) && " a " + row.through.slice(0,4)}: IBS estadual {row.ibsStatePercent.toLocaleString("pt-BR")}%, IBS municipal {row.ibsCityPercent.toLocaleString("pt-BR")}% e {row.cbsPercent === null ? "CBS a conferir na tabela vigente" : "CBS " + row.cbsPercent.toLocaleString("pt-BR") + "%"}.</li>)}</ul>
        <ul>{REGULATORY_MILESTONES.map(([date, item]) => <li key={date}><strong>{date}:</strong> {item}</li>)}</ul>
        <p>Este painel cobre a preparação da NF-e de saída. EFD-ICMS/IPI, EFD-Contribuições, ECD e ECF são escriturações separadas e não são geradas ou transmitidas por aqui.</p>
        <ul className="fiscal-preset-links">{Object.entries(FISCAL_SOURCES).map(([key,url]) => <li key={key}><a href={url} target="_blank" rel="noreferrer">{sourceNames[key as keyof typeof sourceNames]}</a></li>)}</ul>
      </div></details>
    </div>
  </section>;
}
