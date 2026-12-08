/** Painel gerencial: leitura agregada da carteira comercial e do contas a receber.
 * Valores monetários em centavos inteiros (BRL); datas em YYYY-MM-DD; meses em YYYY-MM.
 * O painel não grava nada: só consulta as posições já importadas. */

export type DashboardCommercialScope = "regular" | "saldos" | "all";
export type DashboardFinanceScope = "selected" | "all";
export type DashboardAging = "overdue" | "over60" | "over30" | "over1" | "next7" | "next30" | "next60" | "later";
export type DashboardSource = "commercial" | "finance";

export interface DashboardFilters {
  /** Período por mês: entrega (carteira) e vencimento (receber). */
  from?: string; to?: string;
  /** Código da empresa emissora, sem zeros à esquerda. */
  company?: string;
  /** Chave normalizada do grupo econômico (mesma regra nas duas fontes). */
  group?: string;
  representative?: string;
  /** Só carteira. */
  reference?: string; collection?: string; scope?: DashboardCommercialScope;
  /** Só receber. */
  aging?: DashboardAging; finScope?: DashboardFinanceScope;
  /** Busca livre nas duas fontes (cliente, pedido, nota, referência...). */
  q?: string;
}

export interface DashboardOption { value: string; label: string }
export interface DashboardPositions {
  commercial: { snapshotId: string; asOfDate: string; fileName: string } | null;
  finance: { baseId: string; asOfDate: string; fileName: string; selectionId: string | null; selectionAsOfDate: string | null; revision: number } | null;
  today: string;
}
export interface DashboardFacets {
  positions: DashboardPositions;
  companies: DashboardOption[]; groups: DashboardOption[]; representatives: DashboardOption[];
  references: DashboardOption[]; collections: DashboardOption[];
}

export interface DashboardRank { key: string; label: string; valueCents: number; secondaryCents: number; count: number }
export interface DashboardMonthCommercial { month: string; soldCents: number; invoicedCents: number; balanceCents: number }
export interface DashboardMonthFinance { month: string; openCents: number; overdueCents: number }

export interface DashboardCommercial {
  soldCents: number; invoicedCents: number; balanceCents: number; lateBalanceCents: number;
  soldQuantity: number; invoicedQuantity: number; balanceQuantity: number;
  rowCount: number; orderCount: number; groupCount: number; referenceCount: number;
  months: DashboardMonthCommercial[];
  groups: DashboardRank[]; references: DashboardRank[]; collections: DashboardRank[];
  /** Filtros pedidos que não existem nesta fonte. */
  ignored: string[];
}
export interface DashboardAgingBucket { key: DashboardAging; label: string; cents: number; count: number }
export interface DashboardFinance {
  openCents: number; overdueCents: number; next7Cents: number; next30Cents: number;
  titleCount: number; overdueCount: number; groupCount: number;
  aging: DashboardAgingBucket[];
  months: DashboardMonthFinance[];
  groups: DashboardRank[]; representatives: DashboardRank[];
  /** Visão aplicada: só as notas selecionadas na carteira simples, ou a base inteira. */
  scope: DashboardFinanceScope;
  ignored: string[];
}
export interface DashboardOverview {
  positions: DashboardPositions;
  commercial: DashboardCommercial | null; finance: DashboardFinance | null;
  notices: { commercial?: string; finance?: string };
}

export interface DashboardCommercialRow {
  sourceRow: number; companyCode: string; companyName: string; orderCode: string; economicGroup: string;
  reference: string; article: string; color: string; collection: string; deliveryDate: string;
  soldQuantity: number; invoicedQuantity: number; balanceQuantity: number;
  soldCents: number; invoicedCents: number; balanceCents: number;
}
export interface DashboardFinanceRow {
  sourceRow: number; companyCode: string; companyAlias: string; note: string; duplicata: string; titleType: string;
  clientName: string; economicGroup: string; representative: string; issuedOn: string; effectiveDueOn: string;
  originalCents: number; balanceCents: number; daysLate: number;
}
export interface DashboardRowsPage<T> {
  source: DashboardSource; rows: T[]; total: number; totalCents: number; page: number; pageSize: number;
}

export const DASHBOARD_AGING: { key: DashboardAging; label: string }[] = [
  { key: "over60", label: "Vencido há mais de 60 dias" }, { key: "over30", label: "Vencido de 31 a 60 dias" },
  { key: "over1", label: "Vencido até 30 dias" }, { key: "next7", label: "Vence em até 7 dias" },
  { key: "next30", label: "Vence de 8 a 30 dias" }, { key: "next60", label: "Vence de 31 a 60 dias" },
  { key: "later", label: "Vence depois de 60 dias" },
];
export const DASHBOARD_RANK_LIMIT = 8;
export const DASHBOARD_PAGE_SIZE = 25;
