"use client";

import { useState, type FormEvent } from "react";
import { AlertCircle, LoaderCircle, Plus, X } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { CreditCategory, CreditRule, CreditRuleKind, ExclusionReason } from "@/lib/fiscal-tax-credit";
import type { TaxMonthResult } from "@/lib/fiscal-tax-types";

type Props = { companyCnpj: string; credit: TaxMonthResult["inputCredit"]; onChanged: () => void };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (cents: number) => money.format(cents / 100);
const CATEGORY_LABEL: Record<CreditCategory, string> = { tecido: "Tecido", aviamento: "Aviamento", faccao: "Facção", nao_insumo: "Não é insumo" };
const KIND_LABEL: Record<Exclude<CreditRuleKind, "supplier">, string> = { cfop: "CFOP do fornecedor", ncm: "NCM (início)" };
const REASON_LABEL: Record<ExclusionReason, string> = {
  unclassified: "Fornecedor ou item sem critério definido",
  not_input: "Marcado como não insumo",
  conflict: "Regras em conflito (categorias diferentes para o mesmo item)",
  return_or_adjustment: "Devolução, complementar ou ajuste",
  own_issued: "Nota de entrada emitida pela própria empresa",
  import: "Importação (CFOP 3xxx, regime próprio)",
  shipment: "Remessa, retorno ou outra operação sem compra (CFOP x.9xx)",
  no_contribution: "Fornecedor informou operação sem PIS/COFINS devido (CST 04 a 09)",
  cst_other: "CST do fornecedor fora de 01 a 03 (ex.: Simples Nacional), a confirmar",
  invalid_base: "Base negativa no XML",
};
const cnpjLabel = (value: string) => /^[A-Z0-9]{12}\d{2}$/.test(value) ? value.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5") : value;

export default function FiscalTaxCredit({ companyCnpj, credit, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"cfop" | "ncm">("cfop");
  const [value, setValue] = useState("");
  const [category, setCategory] = useState<CreditCategory>("nao_insumo");

  async function save(rule: { kind: CreditRuleKind; value: string; category: CreditCategory | null }) {
    if (busy) return false;
    setBusy(true); setError("");
    try {
      await api("/api/fiscal/impostos", { method: "POST", body: JSON.stringify({ action: "set_credit_rule", companyCnpj, ...rule }) });
      onChanged();
      return true;
    } catch (failure) { setError(errorText(failure)); return false; }
    finally { setBusy(false); }
  }
  async function addRule(event: FormEvent) {
    event.preventDefault();
    if (await save({ kind, value, category })) setValue("");
  }
  const otherRules = credit.rules.filter((rule): rule is CreditRule & { kind: "cfop" | "ncm" } => rule.kind !== "supplier");
  const exclusions = (Object.entries(credit.excluded) as Array<[ExclusionReason, { items: number; baseCents: number }]>).filter(([, entry]) => entry.items > 0);
  const hasCriterion = credit.rules.some(rule => rule.category !== "nao_insumo");

  return <section className="tax-credit" aria-busy={busy}>
    <header>
      <div><h3>Crédito de PIS/COFINS sobre insumos <span className="tax-tag">Estimativa</span></h3>
        <p>Pelo seu critério: tecido, aviamento e facção. Base = valor dos itens − desconto − ICMS destacado (Lei 14.592/2023). Alíquotas de 1,65% (PIS) e 7,6% (COFINS), Leis 10.637/2002 e 10.833/2003.</p></div>
    </header>
    {error && <div className="fiscal-error compact" role="alert"><AlertCircle size={18}/><span>{error}</span></div>}

    {hasCriterion ? <dl className="tax-credit-summary">
      <div><dt>Tecido</dt><dd>{brl(credit.byCategory.tecido)}</dd></div>
      <div><dt>Aviamento</dt><dd>{brl(credit.byCategory.aviamento)}</dd></div>
      <div><dt>Facção</dt><dd>{brl(credit.byCategory.faccao)}</dd></div>
      <div className="total"><dt>Base do crédito</dt><dd>{brl(credit.baseCents)}</dd></div>
      <div><dt>PIS 1,65%</dt><dd>{brl(credit.pisCents)}</dd></div>
      <div><dt>COFINS 7,6%</dt><dd>{brl(credit.cofinsCents)}</dd></div>
    </dl> : <p className="tax-credit-hint">Classifique os fornecedores abaixo para estimar o crédito. Sem classificação, nenhum crédito é considerado.</p>}

    <div className="tax-credit-block">
      <h4>Fornecedores do mês</h4>
      {credit.suppliers.length === 0 ? <p className="tax-muted">Nenhuma nota de fornecedor neste mês.</p> : <ul className="tax-supplier-list">{credit.suppliers.map(supplier => <li key={supplier.cnpj}>
        <div><strong>{supplier.name}</strong><span>{cnpjLabel(supplier.cnpj)} · {supplier.documents} {supplier.documents === 1 ? "nota" : "notas"} · {brl(supplier.productsCents)}</span></div>
        <label><span className="sr-only">Categoria de {supplier.name}</span><select value={supplier.category ?? ""} disabled={busy} onChange={event => void save({ kind: "supplier", value: supplier.cnpj, category: (event.target.value || null) as CreditCategory | null })}>
          <option value="">Não classificado</option>{(Object.keys(CATEGORY_LABEL) as CreditCategory[]).map(key => <option key={key} value={key}>{CATEGORY_LABEL[key]}</option>)}
        </select></label>
      </li>)}</ul>}
    </div>

    <div className="tax-credit-block">
      <h4>Regras por CFOP ou NCM <small>opcional; valem para todos os fornecedores</small></h4>
      {otherRules.length > 0 && <ul className="tax-rule-list">{otherRules.map(rule => <li key={rule.kind + rule.value}><span>{KIND_LABEL[rule.kind]} <b>{rule.value}</b> → {CATEGORY_LABEL[rule.category]}</span><button type="button" className="fiscal-icon-button" aria-label={`Remover regra ${rule.value}`} disabled={busy} onClick={() => void save({ kind: rule.kind, value: rule.value, category: null })}><X size={15}/></button></li>)}</ul>}
      <form className="tax-rule-form" onSubmit={addRule}>
        <select value={kind} disabled={busy} onChange={event => setKind(event.target.value as "cfop" | "ncm")} aria-label="Tipo de regra"><option value="cfop">CFOP</option><option value="ncm">NCM</option></select>
        <input value={value} disabled={busy} onChange={event => setValue(event.target.value)} inputMode="numeric" maxLength={10} placeholder={kind === "cfop" ? "Ex.: 5101" : "Ex.: 5208"} aria-label="Código"/>
        <select value={category} disabled={busy} onChange={event => setCategory(event.target.value as CreditCategory)} aria-label="Categoria">{(Object.keys(CATEGORY_LABEL) as CreditCategory[]).map(key => <option key={key} value={key}>{CATEGORY_LABEL[key]}</option>)}</select>
        <button type="submit" className="button secondary" disabled={busy || !value.trim()}>{busy ? <LoaderCircle size={15} className="spin"/> : <Plus size={15}/>}Adicionar</button>
      </form>
    </div>

    {exclusions.length > 0 && <div className="tax-credit-block">
      <h4>Fora do crédito <small>base que não entrou na estimativa</small></h4>
      <ul className="tax-exclusion-list">{exclusions.map(([reason, entry]) => <li key={reason}><span>{REASON_LABEL[reason]}</span><span>{entry.items} {entry.items === 1 ? "item" : "itens"} · {brl(entry.baseCents)}</span></li>)}</ul>
    </div>}
    <p className="tax-extra">Facção paga por NFS-e (nota de serviço da prefeitura) não aparece aqui: o painel lê só NF-e modelo 55. Confira o critério e os valores com o escritório antes de usar na apuração.</p>
  </section>;
}
