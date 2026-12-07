/** Shared contract for the private PLN commercial workspace. Money is integer BRL cents. */
// Applies to commercial document creation. Saved snapshots have a separate 16 MiB guard.
export const SALES_PROPOSAL_MAX_BODY_BYTES = 16 * 1024 * 1024;
export type ProposalStatus = "draft" | "negotiating" | "approved" | "declined" | "canceled";
export type OrderStatus = "confirmed" | "in_production" | "ready" | "delivered" | "canceled";
export type SalesStatus = ProposalStatus | OrderStatus;
export type SalesKind = "proposal" | "order";

export interface CustomerInput {
  name: string;
  document?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  paymentTerms?: string;
  notes?: string;
}
export interface SalesCustomer extends Required<CustomerInput> {
  id: string;
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export type CustomerSnapshot = Required<CustomerInput>;

export interface SalesLine {
  id: string;
  position: number;
  productId: string | null;
  reference: string;
  name: string;
  fabric: string;
  sizes: string;
  color: string;
  quantity: number | null;
  unitPriceCents: number | null;
  notes: string;
  /** Current, owner-scoped acervo media; commercial text and prices remain snapshots. */
  coverUrl?: string | null;
  availableColors?: string;
}
export interface SalesTotals {
  lineCount: number;
  referenceCount: number;
  knownQuantity: number;
  missingQuantityCount: number;
  missingPriceCount: number;
  missingColorCount: number;
  /** Sum of complete lines only; never present this as a final total. */
  knownSubtotalCents: number;
  subtotalCents: number | null;
  discountCents: number | null;
  totalCents: number | null;
}
export interface SalesDocumentSummary {
  id: string;
  code: string;
  kind: SalesKind;
  title: string;
  status: SalesStatus;
  /** Empty for a name entered directly in the proposal; this does not create a CRM customer. */
  customerId: string;
  customerName: string;
  sourceCatalogId: string | null;
  sourceCatalogName: string;
  sourceCatalogRevision: number | null;
  sourceProposalId: string | null;
  convertedOrderId: string | null;
  validUntil: string;
  followUpOn: string;
  deliveryOn: string;
  totals: SalesTotals;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface SalesEvent {
  id: string;
  action: string;
  label: string;
  fromStatus: string;
  toStatus: string;
  revision: number;
  createdAt: string;
}
export interface SalesDocument extends SalesDocumentSummary {
  customerSnapshot: CustomerSnapshot;
  paymentTerms: string;
  notes: string;
  /** Hundredths of a percent: 500 = 5%; applies to items, before freight. */
  discountBps: number;
  shippingCents: number;
  events: SalesEvent[];
}
export interface SalesPage<T> { items: T[]; total: number; page: number; pageSize: number; }
export interface SalesLinesPage extends SalesPage<SalesLine> { revision: number; }
export interface SalesDashboard {
  activeCustomers: number;
  draftProposals: number;
  negotiatingProposals: number;
  negotiatingCents: number;
  approvedProposals: number;
  expiredProposals: number;
  followUpsDue: number;
  openOrders: number;
  openOrdersCents: number;
  ordersByStatus: { status: OrderStatus; count: number; totalCents: number }[];
  followUps: SalesDocumentSummary[];
  recentDocuments: SalesDocumentSummary[];
  /** Calendar date in America/Sao_Paulo used by overdue indicators. */
  today: string;
}

export interface DirectSalesLineInput {
  productId: string;
  expectedReference?: string;
  expectedProductUpdatedAt?: string;
  color?: string;
  quantity?: number | null;
  unitPriceCents?: number | null;
  notes?: string;
}

export interface CreateProposalInput {
  kind?: "proposal";
  requestId: string;
  /** Direct atendimento flow. Free names are stored only on this document. */
  customerName?: string;
  customerId?: string;
  lines?: DirectSalesLineInput[];
  /** Kept for existing integrations; the direct flow does not require a catalog. */
  catalogId?: string;
  catalogRevision?: number;
  title?: string;
  validUntil?: string;
  followUpOn?: string;
  deliveryOn?: string;
  paymentTerms?: string;
  notes?: string;
  discountBps?: number;
  shippingCents?: number;
}
/** A direct order is confirmed only after every commercial line is complete. */
export interface CreateOrderInput extends Omit<CreateProposalInput, "kind" | "catalogId" | "catalogRevision" | "validUntil"> {
  kind: "order";
  lines: DirectSalesLineInput[];
}
export type CreateSalesDocumentInput = CreateProposalInput | CreateOrderInput;
export interface UpdateDocumentInput {
  expectedRevision: number;
  customerName?: string;
  title?: string;
  validUntil?: string;
  followUpOn?: string;
  deliveryOn?: string;
  paymentTerms?: string;
  notes?: string;
  discountBps?: number;
  shippingCents?: number;
}
export interface UpdateLinesInput {
  expectedRevision: number;
  /** At most 100 explicit lines in one edit. */
  lines?: { id: string; color?: string; quantity?: number | null; unitPriceCents?: number | null; notes?: string }[];
  /** Combined explicit edits, additions and removals are limited to 100 operations. */
  addLines?: DirectSalesLineInput[];
  removeIds?: string[];
  /** Explicitly apply one price to all colors of a reference, or all lines. */
  priceScope?: { reference?: string; all?: boolean; unitPriceCents: number | null };
}

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  draft: "Rascunho", negotiating: "Em negociação", approved: "Aprovada", declined: "Recusada", canceled: "Cancelada",
};
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  confirmed: "Confirmado", in_production: "Em produção", ready: "Pronto", delivered: "Concluído", canceled: "Cancelado",
};
export const SALES_STATUS_TRANSITIONS: Record<SalesKind, Record<string, readonly SalesStatus[]>> = {
  proposal: { draft: ["negotiating", "canceled"], negotiating: ["draft", "approved", "declined", "canceled"], approved: ["canceled"], declined: [], canceled: [] },
  order: { confirmed: ["in_production", "ready", "canceled"], in_production: ["ready", "canceled"], ready: ["delivered", "canceled"], delivered: [], canceled: [] },
};
export function salesStatusLabel(kind: SalesKind, status: SalesStatus): string {
  return (kind === "proposal" ? PROPOSAL_STATUS_LABELS[status as ProposalStatus] : ORDER_STATUS_LABELS[status as OrderStatus]) || status;
}
export function isSalesEditable(document: Pick<SalesDocumentSummary, "kind" | "status">): boolean {
  return document.kind === "proposal" && (document.status === "draft" || document.status === "negotiating");
}
