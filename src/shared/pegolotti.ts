import type { PegolottiSupplierConnector } from './pegolotti-supplier-connector'
import type { PegolottiSupplierPortalBusy } from './pegolotti-supplier-collection-activity'
import type { PegolottiInvoiceChannel } from './pegolotti-connector-document-import'

export {
  PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT,
  type PegolottiSupplierConnector
} from './pegolotti-supplier-connector'
export type { PegolottiInvoiceAnalysisProgress } from './pegolotti-invoice-analysis-activity'

export type PegolottiConnectorId = `connector-${string}`
export type PegolottiLiveSupplierId = string
export type PegolottiAutomatedSupplierId = PegolottiLiveSupplierId
export type PegolottiSupplierId = PegolottiLiveSupplierId
export type PegolottiOrderSource = 'portal' | 'invoice'

export const PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS = 300

export type PegolottiInvoiceCadenceSettings = {
  intervalSeconds: number
}

export type PegolottiInvoiceCadence = PegolottiInvoiceCadenceSettings & {
  minimumIntervalSeconds: number
  // When a pass the portal paused resumes; null while nothing waits.
  nextDownloadAt: string | null
}

export function isPegolottiLiveSupplierId(value: unknown): value is PegolottiLiveSupplierId {
  if (typeof value !== 'string') {
    return false
  }
  if (value.startsWith('connector-')) {
    return isPegolottiConnectorId(value)
  }
  return !value.startsWith('demo-') && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
}

export function isPegolottiConnectorId(value: unknown): value is PegolottiConnectorId {
  return typeof value === 'string' && /^connector-[a-f0-9]{16}$/.test(value)
}

export function isPegolottiAutomatedSupplierId(
  value: unknown
): value is PegolottiAutomatedSupplierId {
  return isPegolottiLiveSupplierId(value)
}

export function pegolottiSupplierName(
  id: PegolottiLiveSupplierId,
  suppliers: readonly Pick<PegolottiSupplier, 'id' | 'name'>[] = []
): string {
  return (
    suppliers.find((supplier) => supplier.id === id)?.name ??
    (isPegolottiConnectorId(id) ? 'Fournisseur' : id.replaceAll('-', ' '))
  )
}

export type PegolottiConnectionStatus =
  | 'needs_login'
  | 'awaiting_login'
  | 'checking'
  | 'connected'
  | 'failed'

export type PegolottiSupplierPortalPreviewStatus =
  | 'awaiting-connection'
  | 'checking'
  | 'ready'
  | 'unavailable'

export type PegolottiOrderCoverage = {
  orders: number
  firstOrderedOn: string | null
  lastOrderedOn: string | null
  read: {
    pages: number
    complete: boolean
    observedAt: string
    scope?: 'portal-latest'
  } | null
}

export type PegolottiSupplier = {
  connectorArchived?: true
  id: PegolottiSupplierId
  name: string
  description: string
  invoiceImport?: 'portal' | 'manual'
  invoiceImportReason?: string
  invoiceChannel?: PegolottiInvoiceChannel
  orderHistory?: boolean
  orderSource?: PegolottiOrderSource
  orderCoverage?: PegolottiOrderCoverage
  lastSyncedAt: string | null
  catalogueObservedAt?: string
  nextRunAt: string | null
  monitoring: boolean
  /** The connector can run a scheduled collection; absent when imports are manual only. */
  automaticCollection?: true
  status: 'idle' | 'running' | 'done' | 'partial' | 'failed'
  documentRecoveryPending?: true
  error: string | null
  connectionStatus?: PegolottiConnectionStatus
  connectionError?: string | null
  connector?: PegolottiSupplierConnector
  portalPreview?: PegolottiSupplierPortalPreviewStatus
  portalBusy?: PegolottiSupplierPortalBusy
}

export type PegolottiSupplierDirectoryEntry = {
  id: PegolottiLiveSupplierId
  name: string
  collection?: true
  checkout?: boolean
  orderPortal?: true
}

export type PegolottiSupplierRun = {
  id: string
  supplierId: PegolottiSupplierId
  trigger: 'manual' | 'scheduled'
  status: 'running' | 'done' | 'partial' | 'failed' | 'needs_login' | 'interrupted'
  startedAt: string
  finishedAt: string | null
  priceCount: number | null
  priceChanges: number | null
  invoiceCount: number | null
  message: string | null
  /** An orders or invoice read alone, not a full collection. */
  documentsOnly?: true
  /** Collected when a saved connection was restored, at app start or connector redeploy. */
  startup?: true
}

export type PegolottiSupplierAutomation = {
  supplier: PegolottiSupplier
  runs: PegolottiSupplierRun[]
}

export type PegolottiPrice = {
  supplierId: PegolottiSupplierId
  reference: string
  name: string
  unit: string
  currency: 'EUR'
  amountCents: number
  previousAmountCents: number | null
  observedAt: string
  taxBasis?: 'HT' | 'TTC' | null
  sourceUrl?: string | null
  variant?: string | null
  packaging?: string | null
  promotion?: 'active' | 'inactive' | null
  category?: string | null
}

export type PegolottiPriceObservation = Omit<PegolottiPrice, 'previousAmountCents'> & {
  revision: number
}

export type PegolottiPriceMovement = PegolottiPriceObservation & { previousAmountCents: number }

export const PEGOLOTTI_PRICE_SOURCES = ['all', 'portal', 'order', 'invoice'] as const
export type PegolottiPriceSource = (typeof PEGOLOTTI_PRICE_SOURCES)[number]
export type PegolottiDocumentPriceSource = Exclude<PegolottiPriceSource, 'all' | 'portal'>

export type PegolottiPriceDocument = {
  id: string
  label: string
  date: string
  line: number
  quantity: number
  totalCents: number
  billingUnit?: string
  printedPackQuantity?: string
  page?: number
}

export type PegolottiDocumentPriceMovement = Omit<PegolottiPrice, 'reference'> & {
  reference: string | null
  source: PegolottiDocumentPriceSource
  previousAmountCents: number
  amountMicros: number
  previousAmountMicros: number
  document: PegolottiPriceDocument
  previousDocument: PegolottiPriceDocument
}

export type PegolottiTimelinePriceMovement = Omit<PegolottiPrice, 'reference'> & {
  reference: string | null
  previousAmountCents: number
  amountMicros: number
  previousAmountMicros: number
  previousObservedAt: string
  anchor: PegolottiPriceSeriesQuery
}

export type PegolottiHistoricalPriceMovement =
  | PegolottiPriceMovement
  | PegolottiDocumentPriceMovement
  | PegolottiTimelinePriceMovement
export type PegolottiExplainablePrice =
  | (PegolottiPrice & { previousAmountCents: number })
  | PegolottiHistoricalPriceMovement
export type PegolottiDocumentPriceAnchor = {
  source: PegolottiDocumentPriceSource
  documentId: string
  line: number
}
export type PegolottiDocumentPriceQuery = PegolottiDocumentPriceAnchor & {
  supplierId: PegolottiSupplierId
}
export type PegolottiPriceSeriesQuery =
  | { supplierId: PegolottiSupplierId; source: 'portal'; reference: string; revision: number }
  | PegolottiDocumentPriceQuery
export type PegolottiPortalPriceFocus = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  reference: string
  revision: number
}
export type PegolottiDocumentPriceFocus = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
} & PegolottiDocumentPriceAnchor
export type PegolottiPriceFocus = PegolottiPortalPriceFocus | PegolottiDocumentPriceFocus

export type PegolottiPriceSeriesPoint = {
  observedAt: string
  amountMicros: number
  selected: boolean
  document?: PegolottiPriceDocument
}

export function comparablePegolottiPrices(
  left: PegolottiPriceObservation,
  right: PegolottiPriceObservation
): boolean {
  return (
    left.currency === right.currency &&
    left.unit === right.unit &&
    (left.taxBasis ?? null) === (right.taxBasis ?? null) &&
    (left.variant ?? null) === (right.variant ?? null) &&
    (left.packaging ?? null) === (right.packaging ?? null)
  )
}

export type PegolottiPriceRow = PegolottiPrice | PegolottiHistoricalPriceMovement

export function isPegolottiPriceSource(value: unknown): value is PegolottiPriceSource {
  return PEGOLOTTI_PRICE_SOURCES.some((source) => source === value)
}

export const PEGOLOTTI_PRICE_PERIODS = [7, 30, 90, 'all'] as const
export type PegolottiPricePeriod = (typeof PEGOLOTTI_PRICE_PERIODS)[number]

export function isPegolottiPricePeriod(value: unknown): value is PegolottiPricePeriod {
  return PEGOLOTTI_PRICE_PERIODS.some((days) => days === value)
}

export type PegolottiInvoice = {
  id: string
  supplierId: PegolottiSupplierId
  number: string | null
  issuedOn: string | null
  totalCents: number | null
  currency: 'EUR'
  source?: 'portal' | 'manual'
  fileName?: string
  analysisStatus?: PegolottiInvoiceAnalysis['status']
  documentState?: 'replaced' | 'relation-to-review' | 'credit-to-link' | 'credit-linked'
}

export type PegolottiManualInvoiceImportResult = {
  imported: number
  duplicates: number
  rejected: number
  cancelled: boolean
}

export type PegolottiOrderProductMatch =
  | { status: 'matched'; productId: string; productName: string }
  | { status: 'unmatched' | 'ambiguous' }

export type PegolottiOrderLine = {
  name: string
  reference: string | null
  gtin?: string
  quantity: number | null
  billingUnit?: string
  printedPackQuantity?: string
  unitPriceCents: number | null
  unitPriceDecimal?: string
  totalCents: number | null
  taxBasis: 'HT' | 'TTC' | null
  promotion?: boolean
  sourceInvoicePage?: number
  catalogueMatch?: PegolottiOrderProductMatch
  storeLink?:
    | { kind: 'article'; productId: string; productName: string }
    | { kind: 'non-merchandise' }
}

export type PegolottiInvoiceAnalysis = {
  status: 'complete' | 'partial' | 'unavailable'
  documentType: 'invoice' | 'credit-note' | null
  number: string | null
  orderReference?: string
  issuedOn: string | null
  totalHtCents: number | null
  totalTtcCents: number | null
  lines: (PegolottiOrderLine & { page: number })[]
}

export type PegolottiOrder = {
  id: string
  supplierId: PegolottiSupplierId
  reference: string
  orderedOn: string | null
  status: string | null
  totalCents: number | null
  currency: 'EUR'
  detailsStatus: 'available' | 'unavailable'
  lines: PegolottiOrderLine[]
  sourceUrl?: string
  source?: PegolottiOrderSource
  sourceInvoiceId?: string
  sourceInvoiceIssuedOn?: string | null
  linkedInvoices?: { id: string; number: string }[]
  reconstructionStatus?: 'complete' | 'partial'
}

export type PegolottiSnapshot = {
  suppliers: PegolottiSupplier[]
  prices: PegolottiPrice[]
  invoices: PegolottiInvoice[]
  orders?: PegolottiOrder[]
}
