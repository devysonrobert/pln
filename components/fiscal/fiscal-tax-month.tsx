"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowDownLeft, ArrowUpRight, Building2, ChevronLeft, ChevronRight, FileWarning, Info, LoaderCircle, Receipt, RefreshCw } from "lucide-react";
import { api, errorText } from "@/lib/catalog-client";
import type { FiscalCompany } from "@/lib/fiscal-types";
import type { TaxDay, TaxFlowTotals, TaxMonthResult } from "@/lib/fiscal-tax-types";
import FiscalTaxCredit from "./fiscal-tax-credit";

type Props = { company?: FiscalCompany };
type State = { kind: "loading"; progress?: { done: number; total: number } } | { kind: "error"; message: string } | { kind: "ready"; data: TaxMonthResult };

const MAX_EXTRACTION_ROUNDS = 200;
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (cents: number) => money.format(cents / 100);
const dayLabel = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const stamp = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

function currentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}
function shiftMonth(month: string, delta: number): string {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}
const hasMovement = (day: TaxDay) => day.saida.documents > 0 || day.entrada.documents > 0;
const purposeText = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;

export default function FiscalTaxMonth({ company }: Props) {
  const [month, setMonth] = useState(currentMonth);
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });
  const cnpj = company?.cnpj ?? "";
  const silent = useRef(false);

  useEffect(() => {
    if (!cnpj) return;
    const controller = new AbortController();
    async function load() {
      // A criterion change reloads in place, keeping the current numbers on screen until the new ones arrive.
      if (!silent.current) setState({ kind: "loading" });
      silent.current = false;
      try {
        const query = `/api/fiscal/impostos?companyCnpj=${encodeURIComponent(cnpj)}&month=${month}`;
        let result = await api<TaxMonthResult>(query, { signal: controller.signal });
        // Each call reads a bounded batch of XMLs; continue while the server reports progress.
        for (let round = 0; result.coverage.pending > 0 && round < MAX_EXTRACTION_ROUNDS; round++) {
          if (controller.signal.aborted) return;
          setState({ kind: "loading", progress: { done: result.coverage.extracted + result.coverage.failed, total: result.coverage.documents } });
          const next = await api<TaxMonthResult>(query, { signal: controller.signal });
          if (next.coverage.pending >= result.coverage.pending) { result = next; break; }
          result = next;
        }
        if (!controller.signal.aborted) setState({ kind: "ready", data: result });
      } catch (failure) {
        if (!controller.signal.aborted) setState({ kind: "error", message: errorText(failure) });
      }
    }
    void load();
    return () => controller.abort();
  }, [cnpj, month, generation]);

  const header = <header className="tax-month-header">
    <div><h2>Impostos do mês</h2><p>Débitos e créditos destacados nas NF-e do Cofre, dia a dia. Os saldos são estimativas para acompanhamento, não substituem a apuração do escritório.</p></div>
    <div className="tax-month-controls">
      <button type="button" className="fiscal-icon-button" aria-label="Mês anterior" onClick={() => setMonth(value => shiftMonth(value, -1))}><ChevronLeft size={17}/></button>
      <label className="tax-month-picker"><span className="sr-only">Mês de referência</span><input type="month" value={month} min="2000-01" max="2100-12" onChange={event => { if (/^\d{4}-\d{2}$/.test(event.target.value)) setMonth(event.target.value); }}/></label>
      <button type="button" className="fiscal-icon-button" aria-label="Próximo mês" onClick={() => setMonth(value => shiftMonth(value, 1))}><ChevronRight size={17}/></button>
      <button type="button" className="button secondary" disabled={!cnpj || state.kind === "loading"} onClick={() => setGeneration(value => value + 1)}><RefreshCw size={15} className={state.kind === "loading" && cnpj ? "spin" : ""}/><span>Atualizar</span></button>
    </div>
  </header>;

  if (!company) return <section className="tax-month">{header}<div className="fiscal-empty"><span><Building2 size={31} strokeWidth={1.3}/></span><h3>Selecione a empresa</h3><p>A apuração é feita por CNPJ. Escolha a empresa no seletor acima para ver os impostos do mês.</p></div></section>;
  if (state.kind === "loading") return <section className="tax-month">{header}<div className="fiscal-loading" role="status"><LoaderCircle size={22} className="spin"/>{state.progress ? `Lendo os XMLs do mês… ${state.progress.done} de ${state.progress.total}` : "Carregando impostos do mês…"}</div></section>;
  if (state.kind === "error") return <section className="tax-month">{header}<div className="fiscal-error" role="alert"><AlertCircle size={19}/><div><strong>Não foi possível carregar os impostos do mês.</strong><p>{state.message}</p></div><button type="button" className="button secondary" onClick={() => setGeneration(value => value + 1)}>Tentar novamente</button></div></section>;

  const { data } = state;
  const monthName = monthLabel.format(new Date(`${data.month}-01T00:00:00Z`));
  if (!data.coverage.documents) return <section className="tax-month">{header}<div className="fiscal-empty"><span><Receipt size={31} strokeWidth={1.3}/></span><h3>Nenhuma NF-e no Cofre em {monthName}</h3><p>Importe os XMLs de saída e de entrada no Cofre de Notas. Sem notas, não há valor a mostrar; isso não significa imposto zero.</p></div></section>;
  return <section className="tax-month">{header}<TaxMonthBody data={data} monthName={monthName} onCreditChanged={() => { silent.current = true; setGeneration(value => value + 1); }}/></section>;
}

function TaxMonthBody({ data, monthName, onCreditChanged }: { data: TaxMonthResult; monthName: string; onCreditChanged: () => void }) {
  const { saida, entrada } = data.fromXml;
  const movementDays = useMemo(() => data.days.filter(hasMovement), [data.days]);
  const incomplete = data.coverage.pending > 0 || data.coverage.failed > 0;
  const creditReady = data.inputCredit.rules.some(rule => rule.category !== "nao_insumo");
  const returnsCount = data.coverage.returns.saida + data.coverage.returns.entrada;
  const adjustmentsCount = data.coverage.adjustments.saida + data.coverage.adjustments.entrada;
  const monthNotes = [returnsCount > 0 ? purposeText(returnsCount, "nota de devolução", "notas de devolução") : "", adjustmentsCount > 0 ? purposeText(adjustmentsCount, "nota complementar ou de ajuste", "notas complementares ou de ajuste") : ""].filter(Boolean);
  return <>
    <div className="tax-month-source">
      <span><strong>{data.coverage.extracted}</strong> de {data.coverage.documents} NF-e lidas em {monthName}</span>
      <span><ArrowUpRight size={14}/>{saida.documents} saídas</span>
      <span><ArrowDownLeft size={14}/>{entrada.documents} entradas</span>
      {data.lastImportAt && <span>Última importação {stamp.format(new Date(data.lastImportAt))}</span>}
    </div>
    {incomplete && <div className="fiscal-error compact" role="alert"><FileWarning size={18}/><div><strong>Totais parciais.</strong><p>{data.coverage.failed > 0 && `${data.coverage.failed} XML(s) não puderam ser lidos. `}{data.coverage.pending > 0 && `${data.coverage.pending} XML(s) ainda não foram processados; use Atualizar.`}</p></div></div>}

    <div className="tax-cards">
      <TaxCard name="ICMS" out={saida.icmsCents} inn={entrada.icmsCents} balance={data.estimate.icmsBalanceCents} extra={saida.icmsStCents || entrada.icmsStCents ? `ICMS-ST: ${brl(saida.icmsStCents)} retido nas saídas · ${brl(entrada.icmsStCents)} nas entradas` : undefined}/>
      <TaxCard name="IPI" out={saida.ipiCents} inn={entrada.ipiCents} balance={data.estimate.ipiBalanceCents}/>
      <TaxCard name="PIS" out={saida.pisCents} inn={creditReady ? data.inputCredit.pisCents : null} inLabel="Entradas · crédito estimado" balance={creditReady ? data.estimate.pisBalanceCents : undefined}/>
      <TaxCard name="COFINS" out={saida.cofinsCents} inn={creditReady ? data.inputCredit.cofinsCents : null} inLabel="Entradas · crédito estimado" balance={creditReady ? data.estimate.cofinsBalanceCents : undefined}/>
    </div>

    <div className="tax-days">
      <header><h3>Dia a dia</h3><p>Somente dias com nota. Saldo de ICMS acumulado é estimativa.</p></header>
      <TaxDaysTable days={movementDays}/>
    </div>

    <FiscalTaxCredit companyCnpj={data.companyCnpj} credit={data.inputCredit} onChanged={onCreditChanged}/>

    {data.issues.length > 0 && <div className="tax-issues"><h3>XMLs que não puderam ser lidos</h3><ul>{data.issues.map(issue => <li key={issue.documentId}><span>NF {issue.number}/{issue.series}</span><span>{issue.counterpartyName}</span><span>{issue.issuedOn.split("-").reverse().join("/")}</span><code>{issue.errorCode}</code></li>)}</ul></div>}

    <aside className="tax-notes">
      <Info size={17}/>
      <div>
        <strong>Como ler estes números</strong>
        <ul>
          <li><b>Do XML:</b> ICMS, ICMS-ST, IPI, PIS e COFINS são os valores destacados em cada NF-e (grupo de totais), somados por dia de emissão. Nada é recalculado.</li>
          <li><b>Estimativa:</b> saldo de ICMS e IPI = destacado nas saídas − destacado nas entradas. O crédito real depende da finalidade da compra (insumo, uso e consumo, ativo) e da escrituração; confira com o escritório.</li>
          <li><b>PIS/COFINS:</b> nas saídas mostramos o que a NF-e informa. O crédito não vem destacado na nota do fornecedor: ele é estimado pelo seu critério de insumos (veja a seção de crédito), e o que for ambíguo fica fora.</li>
          <li><b>IRPJ/CSLL:</b> no Lucro Real dependem do resultado contábil ajustado, que este painel não tem. Não são estimados.</li>
          <li><b>Cobertura:</b> entram as NF-e modelo 55 autorizadas do Cofre de Notas e as lançadas no financeiro, sem contar a mesma chave duas vezes. Canceladas, homologação, NFC-e, CT-e e NFS-e ficam fora desta conta. Entradas usam a data de emissão do fornecedor, não a data de entrada.</li>
          {monthNotes.length > 0 && <li><b>No mês:</b> {monthNotes.join(" e ")}, já incluídas nos totais pelo lado em que ocorreram.</li>}
        </ul>
      </div>
    </aside>
  </>;
}

function TaxCard({ name, out, inn, inLabel = "Entradas · destacado", balance, extra }: { name: string; out: number; inn: number | null; inLabel?: string; balance?: number; extra?: string }) {
  return <article className="tax-card">
    <header><h3>{name}</h3>{balance !== undefined && <span className="tax-tag">Estimativa</span>}</header>
    <dl>
      <div><dt>Saídas · destacado</dt><dd>{brl(out)}</dd></div>
      <div><dt>{inLabel}</dt><dd>{inn === null ? <span className="tax-muted">Defina os insumos abaixo</span> : brl(inn)}</dd></div>
    </dl>
    {balance !== undefined && <footer><span>{balance >= 0 ? "Saldo devedor estimado" : "Saldo credor estimado"}</span><strong className={balance < 0 ? "is-credit" : ""}>{brl(Math.abs(balance))}</strong></footer>}
    {extra && <p className="tax-extra">{extra}</p>}
  </article>;
}

function TaxDaysTable({ days }: { days: TaxDay[] }) {
  const rows = days.reduce<Array<{ day: TaxDay; running: number }>>((list, day) => [...list, { day, running: (list.at(-1)?.running ?? 0) + day.saida.icmsCents - day.entrada.icmsCents }], []);
  const cell = (totals: TaxFlowTotals, key: keyof TaxFlowTotals) => totals.documents ? brl(totals[key]) : "—";
  return <div className="tax-table-wrap"><table className="tax-table">
    <thead><tr><th rowSpan={2}>Dia</th><th colSpan={5} className="group">Saídas</th><th colSpan={3} className="group">Entradas</th><th rowSpan={2}>ICMS acumulado<small>estimativa</small></th></tr>
      <tr><th>Notas</th><th>Valor</th><th>ICMS</th><th>IPI</th><th>PIS/COFINS</th><th>Notas</th><th>Valor</th><th>ICMS</th></tr></thead>
    <tbody>{rows.map(({ day, running: total }) => <tr key={day.date}>
      <th scope="row">{dayLabel.format(new Date(`${day.date}T00:00:00Z`))}</th>
      <td data-label="Saídas">{day.saida.documents || "—"}</td>
      <td data-label="Valor saídas">{cell(day.saida, "invoiceCents")}</td>
      <td data-label="ICMS saídas">{cell(day.saida, "icmsCents")}</td>
      <td data-label="IPI saídas">{cell(day.saida, "ipiCents")}</td>
      <td data-label="PIS/COFINS saídas">{day.saida.documents ? brl(day.saida.pisCents + day.saida.cofinsCents) : "—"}</td>
      <td data-label="Entradas">{day.entrada.documents || "—"}</td>
      <td data-label="Valor entradas">{cell(day.entrada, "invoiceCents")}</td>
      <td data-label="ICMS entradas">{cell(day.entrada, "icmsCents")}</td>
      <td data-label="ICMS acumulado" className={total < 0 ? "is-credit" : ""}>{total < 0 ? `${brl(-total)} credor` : brl(total)}</td>
    </tr>)}</tbody>
  </table></div>;
}
