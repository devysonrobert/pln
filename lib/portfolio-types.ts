/** ERP portfolio snapshots. All money is integer BRL cents; quantities are pieces. */
export const PORTFOLIO_LIMITS = {
  rows: 100_000, fileBytes: 50 * 1024 * 1024, chunkRows: 250,
  chunkBytes: 1_500_000, chunks: 2_000, columns: 80, cellLength: 4_000, issues: 80,
} as const;

export type PortfolioScope = "regular" | "saldos";
export type PortfolioDimension = "economicGroup" | "article" | "color" | "reference";
export type PortfolioMetric = "value" | "quantity";
export type PortfolioSection = "meta" | "summary" | "ranking" | "rows" | "facets";
export type PortfolioEncoding = "UTF-8" | "Windows-1252";

export interface PortfolioMeasures {
  soldQuantity: number;
  invoicedQuantity: number;
  balanceQuantity: number;
  canceledQuantity: number;
  reservedQuantity: number;
  soldValueCents: number;
  invoicedValueCents: number;
  balanceValueCents: number;
  canceledValueCents: number;
  rowCount: number;
  orderCount: number;
  referenceCount: number;
}

/** Preserve source occurrences, including equal ERP rows. No deduplication by SKU. */
export interface PortfolioSourceRecord {
  sourceRow: number;
  values: Record<string, string>;
}

export interface PortfolioRow {
  sourceRow: number;
  companyCode: string;
  companyName: string;
  orderCode: string;
  customerOrder: string;
  economicGroup: string;
  clientName: string;
  clientDocument: string;
  tradeName: string;
  articleCode: string;
  article: string;
  reference: string;
  productCode: string;
  colorCode: string;
  color: string;
  size: string;
  collectionCode: string;
  collection: string;
  isSaldos: boolean;
  emissionDate: string;
  deliveryDate: string;
  deliveryYear: number;
  deliveryMonth: number;
  lineCode: string;
  line: string;
  representativeCode: string;
  representative: string;
  state: string;
  region: string;
  depot: string;
  status: string;
  type: string;
  name: string;
  description: string;
  soldQuantity: number;
  invoicedQuantity: number;
  balanceQuantity: number;
  canceledQuantity: number;
  reservedQuantity: number;
  unitPriceCents: number;
  soldValueCents: number;
  invoicedValueCents: number;
  balanceValueCents: number;
  canceledValueCents: number;
  searchText: string;
  raw: Record<string, string>;
  productId?: string | null;
  coverUrl?: string | null;
}

export interface PortfolioIssue {
  row: number;
  severity: "error" | "warning";
  message: string;
}

export interface PortfolioParsedCsv {
  headers: string[];
  records: PortfolioSourceRecord[];
  preview: PortfolioRow[];
  totalRows: number;
  totals: PortfolioMeasures;
  scopes: { regular: PortfolioMeasures; saldos: PortfolioMeasures };
  years: number[];
  issues: PortfolioIssue[];
  errorCount: number;
  warningCount: number;
  /** Records equal to an earlier record in every column. Kept in totals; reported for reconciliation. */
  duplicateRowCount: number;
  delimiter: string;
}

export interface PortfolioParsedFile extends PortfolioParsedCsv {
  fileName: string;
  fileHash: string;
  encoding: PortfolioEncoding;
  fileSize: number;
}

export interface PortfolioImportInput {
  fileName: string;
  fileHash: string;
  totalRows: number;
  chunkCount: number;
  asOfDate: string;
  encoding: PortfolioEncoding;
  headers: string[];
}

export interface PortfolioSnapshot {
  id: string;
  fileName: string;
  fileHash: string;
  asOfDate: string;
  encoding: PortfolioEncoding;
  status: "staging" | "complete";
  totalRows: number;
  receivedRows: number;
  chunkCount: number;
  createdAt: string;
  committedAt: string | null;
}

export interface PortfolioImportStatus {
  snapshot: PortfolioSnapshot;
  receivedChunks: number[];
  alreadyImported: boolean;
}

export interface PortfolioFilters {
  snapshotId: string;
  year: number;
  month: number | null;
  scope: PortfolioScope;
  company: string;
  economicGroup: string;
  article: string;
  color: string;
  reference: string;
  q: string;
  page: number;
  pageSize: number;
}

export interface PortfolioOption { value: string; label: string }
export interface PortfolioRanking extends PortfolioMeasures {
  key: string;
  label: string;
  code?: string;
  productId?: string | null;
  coverUrl?: string | null;
}
export interface PortfolioMonth extends PortfolioMeasures { month: number }
export interface PortfolioRowPage {
  items: PortfolioRow[];
  total: number;
  page: number;
  pageSize: number;
}
export interface PortfolioDashboard {
  snapshot: PortfolioSnapshot | null;
  snapshots: PortfolioSnapshot[];
  filters: PortfolioFilters;
  totals: PortfolioMeasures;
  months: PortfolioMonth[];
  rankings: Record<PortfolioDimension, PortfolioRanking[]>;
  facets: {
    years: number[];
    companies: PortfolioOption[];
    economicGroups: PortfolioOption[];
    articles: PortfolioOption[];
    colors: PortfolioOption[];
    references: PortfolioOption[];
  };
  rows: PortfolioRowPage;
  warnings?: string[];
}

/** Section responses keep unrelated queries and payloads out of each interaction. */
export interface PortfolioSectionBase {
  snapshot: PortfolioSnapshot | null;
  /** The complete history is returned by the metadata request only. */
  snapshots: PortfolioSnapshot[];
  filters: PortfolioFilters;
  warnings?: string[];
}
export interface PortfolioMetaResponse extends PortfolioSectionBase { section: "meta" }
export interface PortfolioSummaryResponse extends PortfolioSectionBase {
  section: "summary";
  totals: PortfolioMeasures;
  months: PortfolioMonth[];
}
export interface PortfolioRankingPage {
  dimension: PortfolioDimension;
  metric: PortfolioMetric;
  items: PortfolioRanking[];
  total: number;
  page: number;
  pageSize: number;
}
export interface PortfolioRankingResponse extends PortfolioSectionBase {
  section: "ranking";
  ranking: PortfolioRankingPage;
}
export interface PortfolioRowsResponse extends PortfolioSectionBase { section: "rows"; rows: PortfolioRowPage }
export interface PortfolioFacetsResponse extends PortfolioSectionBase { section: "facets"; facets: PortfolioDashboard["facets"] }
export type PortfolioSectionResponse = PortfolioMetaResponse | PortfolioSummaryResponse | PortfolioRankingResponse | PortfolioRowsResponse | PortfolioFacetsResponse;
export type PortfolioQueryInput = Partial<Record<keyof PortfolioFilters | "section" | "dimension" | "metric" | "rankPage" | "rankPageSize", unknown>>;

export const emptyPortfolioMeasures = (): PortfolioMeasures => ({
  soldQuantity: 0, invoicedQuantity: 0, balanceQuantity: 0, canceledQuantity: 0,
  reservedQuantity: 0, soldValueCents: 0, invoicedValueCents: 0, balanceValueCents: 0,
  canceledValueCents: 0, rowCount: 0, orderCount: 0, referenceCount: 0,
});
