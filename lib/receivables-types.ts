/** Receivables contract. Amounts are integer BRL cents; dates are YYYY-MM-DD. */
export const RECEIVABLES_LIMITS = { rows: 100_000, fileBytes: 50 * 1024 * 1024, chunkRows: 250, chunkBytes: 1_500_000, canonicalChunkBytes: 1_900_000, chunks: 2_000, columns: 80, cellLength: 4_000, issues: 80, pageSize: 50, exportPageSize: 500 } as const;
export type ReceivablesImportKind = "base" | "selection";
export type ReceivablesEncoding = "UTF-8" | "Windows-1252" | "XLSX";
export type ReceivablesSelectionMode = "replace" | "add";
export interface ReceivablesSourceRecord { sourceRow: number; values: Record<string, string> }
export interface ReceivablesIssue { row: number; severity: "error" | "warning"; message: string }
export interface ReceivableTitle {
  sourceRow: number; titleKey: string;
  companyCode: string; companyName: string; companyAlias: string; companyAliasKey: string;
  note: string; noteKey: string; duplicata: string; duplicataKey: string; titleType: string; titleTypeKey: string;
  clientDocument: string; clientName: string; economicGroupCode: string; economicGroup: string; economicGroupKey: string; groupIsClient: boolean;
  representative: string; order: string; customerOrder: string; carrier: string; position: string;
  issuedOn: string; dueOn: string; extendedDueOn: string; effectiveDueOn: string;
  originalCents: number; balanceCents: number; cancellationCode: string; cancellationReason: string; canceled: boolean;
  searchText: string; selected?: boolean; status?: "overdue" | "today" | "future" | "closed" | "canceled";
}
/** Shared canonical mapping keeps upload sizing identical to the database payload. */
export const RECEIVABLES_TITLE_FIELDS: [string, keyof ReceivableTitle][] = [["source_row","sourceRow"],["title_key","titleKey"],["company_code","companyCode"],["company_name","companyName"],["company_alias","companyAlias"],["company_alias_key","companyAliasKey"],["note","note"],["note_key","noteKey"],["duplicata","duplicata"],["duplicata_key","duplicataKey"],["title_type","titleType"],["title_type_key","titleTypeKey"],["client_document","clientDocument"],["client_name","clientName"],["economic_group_code","economicGroupCode"],["economic_group","economicGroup"],["economic_group_key","economicGroupKey"],["group_is_client","groupIsClient"],["representative","representative"],["order_code","order"],["customer_order","customerOrder"],["carrier","carrier"],["position","position"],["issued_on","issuedOn"],["due_on","dueOn"],["extended_due_on","extendedDueOn"],["effective_due_on","effectiveDueOn"],["original_cents","originalCents"],["balance_cents","balanceCents"],["cancellation_code","cancellationCode"],["cancellation_reason","cancellationReason"],["canceled","canceled"],["search_text","searchText"]];
export interface ReceivablesSelectionEntry {
  sourceRow: number; companyAlias: string; companyAliasKey: string; note: string; noteKey: string;
  duplicata: string; duplicataKey: string;
  /** Exact company is set by explicit import mappings or manual overrides; type is manual-only. */
  companyCode?: string; titleTypeKey?: string; action?: "include" | "exclude";
}
/** A confirmed mapping belongs only to the immutable import that records it. */
export interface ReceivablesCompanyMapping { inputAlias: string; companyCode: string; companyAlias: string }
export interface ReceivablesParsedFile {
  kind: ReceivablesImportKind; headers: string[]; records: ReceivablesSourceRecord[]; totalRows: number;
  encoding: ReceivablesEncoding; issues: ReceivablesIssue[]; errorCount: number; warningCount: number;
  skippedRows: number; originalCents: number; balanceCents: number; uniqueNotes: number; duplicateRows: number;
  preview: (ReceivableTitle | ReceivablesSelectionEntry)[];
  typeTotals?: { titleType: string; count: number; balanceCents: number }[];
  /** Computed in the parsing worker; counts input rows, including repeated notes. */
  selectionCompanies?: { inputAlias: string; aliasKey: string; rowCount: number }[];
}
export interface ReceivablesSnapshot {
  id: string; kind: ReceivablesImportKind; fileName: string; fileHash: string; asOfDate: string;
  encoding: ReceivablesEncoding; mode: ReceivablesSelectionMode; status: "staging" | "complete";
  totalRows: number; receivedRows: number; chunkCount: number; createdAt: string; committedAt: string | null;
  rowCount: number; balanceCents: number; parentId: string | null;
  companyMappings?: ReceivablesCompanyMapping[];
}
export interface ReceivablesContext {
  base: ReceivablesSnapshot | null; selection: ReceivablesSnapshot | null; revision: number; today: string;
  baseId: string | null; selectionId: string | null;
}
export interface ReceivablesImportStatus {
  snapshot: ReceivablesSnapshot; receivedChunks: number[]; alreadyImported: boolean;
}
export interface ReceivablesImportStart {
  kind: ReceivablesImportKind; fileName: string; fileHash: string; asOfDate: string;
  encoding: ReceivablesEncoding; mode?: ReceivablesSelectionMode; headers: string[];
  totalRows: number; chunkCount: number; expectedRevision: number;
  companyMappings?: Pick<ReceivablesCompanyMapping, "inputAlias" | "companyCode">[];
}
export interface ReceivablesImportReview {
  snapshot: ReceivablesSnapshot; ready: boolean; totalRows: number; uniqueEntries: number; duplicates: number;
  titleCount: number; noteCount: number; originalCents: number; balanceCents: number;
  selectedTitleCount: number; selectedNoteCount: number; selectedBalanceCents: number;
  unmatchedCount: number; ambiguousCount: number; coversWholeBase: boolean;
  groupFallbackCount: number; types: { titleType: string; count: number; balanceCents: number }[];
  examples: { company: string; note: string; duplicata: string; reason: string }[];
  warnings: string[];
}
export interface ReceivablesFilters {
  baseId?: string; selectionId?: string; month?: string; asOfDate?: string;
  q?: string; company?: string; group?: string; titleType?: string;
  status?: "all" | "open" | "overdue" | "today" | "future" | "closed" | "canceled";
  scope?: "selected" | "all" | "unselected";
  from?: string; to?: string; page?: number; pageSize?: number;
}
export interface ReceivablesFacets {
  companies: { value: string; label: string }[]; groups: { value: string; label: string; isClient: boolean }[];
  types: { value: string; label: string }[]; months: string[]; years: number[];
}
export interface ReceivablesSummary {
  balanceCents: number; originalCents: number; titleCount: number; noteCount: number; groupCount: number;
  overdueCents: number; overdueCount: number; todayCents: number; todayCount: number;
  monthCents: number; monthRemainingCents: number; weekRemainingCents: number;
  month: string; asOfDate: string; weekFrom: string; weekTo: string;
  selectedTitleCount: number; baseTitleCount: number; coversWholeBase: boolean;
  /** Selection-wide diagnostics, independent of dashboard search/date filters. */
  selectionUnmatchedCount?: number; selectionAmbiguousCount?: number;
}
export interface ReceivablesWeek { key: string; label: string; from: string; to: string }
export interface ReceivablesMatrixRow { groupKey: string; group: string; isClient: boolean; weeks: number[]; totalCents: number; titleCount: number }
export interface ReceivablesMatrix {
  month: string; weeks: ReceivablesWeek[]; rows: ReceivablesMatrixRow[]; totals: number[]; totalCents: number;
  groupCount: number; titleCount: number; page: number; pageSize: number;
}
export interface ReceivablesTitlePage { rows: ReceivableTitle[]; total: number; balanceCents: number; originalCents: number; page: number; pageSize: number }
export interface ReceivablesSelectionReview {
  entries: { company: string; companyKey: string; note: string; noteKey: string; duplicata: string; action: string; matchCount: number; status: "matched" | "missing" | "ambiguous" }[];
  total: number; page: number; pageSize: number; selectedTitleCount: number; selectedBalanceCents: number; selectedNoteCount: number;
  baseTitleCount: number; unmatchedCount: number; ambiguousCount: number; coversWholeBase: boolean;
}
export interface ReceivablesHistory { snapshots: ReceivablesSnapshot[]; total: number; page: number; pageSize: number }
export interface ReceivablesSelectionMutation {
  expectedRevision: number; baseId: string; selectionId?: string;
  changes: { companyCode: string; noteKey: string; duplicataKey?: string; titleTypeKey?: string; selected: boolean }[];
}
/** API: GET /api/receivables?section=context|facets|summary|matrix|titles|selection|history + filters.
 * POST /api/receivables/imports (ReceivablesImportStart); GET /imports/:id status;
 * PUT /imports/:id/chunks/:index {records}; GET /imports/:id/review;
 * POST /imports/:id/commit {expectedRevision}; POST /selection (ReceivablesSelectionMutation).
 * Query sections are independent, private, server-paginated and pinned to baseId+selectionId.
 */
