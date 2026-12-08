export type Metric = { label: string; value: number; money?: boolean };
export type Sector = { title: string; source: string; metrics: Metric[]; notice?: string; unavailable?: boolean };
type Dict = Record<string, unknown>;
const obj = (x: unknown): Dict => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Dict : {});
function metric(data: Dict, key: string, label: string, money = false): Metric {
  const v = data[key]; if (typeof v !== "number" || !Number.isSafeInteger(v)) throw Error("Dado inválido");
  return { label, value: v, money };
}
/** "2026-12-08" → "08/12/2026" para exibição; o valor interno continua ISO. */
const brDate = (iso: string) => iso.split("-").reverse().join("/");
export function sectorQueries(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Competência inválida");
  const [year, mm] = month.split("-");
  const label = mm + "/" + year;
  return [
    ["Vendas", "Documentos comerciais · posição atual", "/api/sales/dashboard"],
    ["Carteira comercial", "Coleções regulares · entrega " + label, "/api/portfolio?section=summary&scope=regular&year="+year+"&month="+Number(mm)],
    ["Contas a receber", "Títulos do ERP · vencimento "+label, "/api/finance?section=summary&direction=receivable&month="+month],
    ["Carteira a receber", "Carteira simples · vencimento "+label, "/api/receivables?section=summary&month="+month],
    ["Contas a pagar", "Títulos do ERP · vencimento "+label, "/api/finance?section=summary&direction=payable&month="+month],
    ["Designer", "Acervo · posição atual", "/api/stats"],
    ["Fiscal", "Cadastro fiscal · posição atual", "/api/fiscal?section=companies"]
  ] as const;
}
export function sectorResult(title: string, source: string, raw: unknown): Sector {
  const d=obj(raw); let metrics: Metric[]=[];
  if (title === "Vendas") metrics=[metric(d,"negotiatingProposals","Propostas em negociação"),metric(d,"openOrders","Pedidos em aberto"),metric(d,"followUpsDue","Retornos pendentes")];
  else if (title === "Carteira comercial") {
    if (d.snapshot === null) return {title,source,metrics,notice:"Nenhuma posição importada."};
    const snap=obj(d.snapshot); if (snap.status!=="complete" || typeof snap.asOfDate!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(snap.asOfDate)) throw Error("Posição inválida");
    source+=" · posição "+brDate(snap.asOfDate); const t=obj(d.totals);
    if (t.rowCount === 0) return { title, source, metrics, notice: "Sem registros para este mês de entrega na posição consultada." };
    metrics=[metric(t,"soldQuantity","Peças vendidas"),metric(t,"invoicedQuantity","Peças faturadas"),metric(t,"balanceQuantity","Peças em saldo")];
  } else if (title === "Contas a receber" || title === "Contas a pagar") {
    // Zero titles means "nothing registered for this month", never a R$ 0,00 balance.
    const count=metric(d,"titleCount","Títulos");
    if (count.value === 0) return { title, source, metrics, notice: title === "Contas a receber"
      ? "Nenhum título com vencimento neste mês. A carteira importada do ERP fica em Financeiro › Carteira simples."
      : "Nenhum título com vencimento neste mês." };
    metrics=[count,metric(d,"openCents","Saldo em aberto",true),metric(d,"overdueCents","Parcela vencida do saldo",true)];
  }
  else if (title === "Carteira a receber") {
    // Without an imported base or a note selection the totals are not a balance: say what is missing instead of R$ 0,00.
    if (metric(d,"baseTitleCount","Títulos na base").value === 0) return { title, source, metrics, notice: "Nenhuma base de títulos importada. Importe em Financeiro › Carteira simples." };
    if (metric(d,"selectedTitleCount","Títulos selecionados").value === 0) return { title, source, metrics, notice: "Base importada, mas nenhuma nota selecionada para acompanhar." };
    if (typeof d.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.asOfDate)) source += " · posição " + brDate(d.asOfDate);
    metrics=[metric(d,"titleCount","Títulos em aberto"),metric(d,"balanceCents","Saldo selecionado",true),metric(d,"overdueCents","Vencido",true),metric(d,"monthCents","Vence no mês",true)];
  }
  else if (title === "Designer") metrics=[metric(d,"products","Referências"),metric(d,"withoutPhotos","Sem foto"),metric(d,"catalogs","Catálogos")];
  else if (title === "Fiscal") metrics=[metric(d,"total","Empresas ativas cadastradas")];
  else throw Error("Setor desconhecido");
  return {title,source,metrics};
}
export function sectorSummary(results: Sector[], stamp: string) {
  if (!results.some(s=>s.metrics.length)) return "";
  return ["ERP PLN | Indicadores" + (results.some(item => item.unavailable) ? " (consulta parcial)" : ""), "Consulta: "+stamp, ...results.map(s=>s.title+" ("+s.source+"): "+(s.notice || s.metrics.filter(m=>!m.money).map(m=>m.label+": "+m.value.toLocaleString("pt-BR")).join("; ")))].join("\n");
}
