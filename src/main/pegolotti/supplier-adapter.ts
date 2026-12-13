import {
  isPegolottiLiveSupplierId,
  PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT,
  type PegolottiInvoice,
  type PegolottiInvoiceAnalysis,
  type PegolottiOrder,
  type PegolottiPrice,
  type PegolottiSupplier,
  type PegolottiSupplierConnector,
  type PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import type { PegolottiSupplierDeliveryTerms } from '../../shared/pegolotti-supplier-delivery-terms'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import type { SupplierPdfDownload } from './supplier-invoice-downloads'
import type { PegolottiCartExpectation } from './supplier-cart-expectation'
import type { SupplierCatalogueSourceStatus } from './supplier-catalogue-source-evidence'
import type { SupplierPortalPreview } from './supplier-catalogue-preview'
import type {
  PegolottiCartChange,
  PegolottiCataloguePartialReason,
  PegolottiCatalogueProduct,
  PegolottiSupplierCart,
  PegolottiSupplierCheckoutResult,
  PegolottiSupplierOrderPortalResult
} from '../../shared/pegolotti-catalogue'
import type { SupplierAutomaticLoginOutcome } from './supplier-portal-automatic-login'
import { supplierAdapterOrdering } from './connector-ordering-capability'

export type SupplierIdentity = Pick<
  PegolottiSupplier,
  | 'id'
  | 'name'
  | 'description'
  | 'invoiceImport'
  | 'invoiceImportReason'
  | 'invoiceChannel'
  | 'orderHistory'
  | 'orderSource'
  | 'connector'
  | 'connectorArchived'
> & { invoiceLineHeaders?: readonly string[] }
export type SupplierPrice = Pick<
  PegolottiPrice,
  | 'reference'
  | 'name'
  | 'unit'
  | 'amountCents'
  | 'taxBasis'
  | 'sourceUrl'
  | 'variant'
  | 'packaging'
  | 'promotion'
  | 'category'
>
export type SupplierInvoice = Omit<
  PegolottiInvoice,
  'supplierId' | 'number' | 'source' | 'fileName'
> & {
  number: string
  pdf: Uint8Array
}
export type SupplierOrder = Omit<PegolottiOrder, 'supplierId'>
export type SupplierInvoiceBackfillProgress = {
  expected: number
  saved: number
  remaining: number
  unavailable: number
  status: 'ready' | 'complete' | 'deferred' | 'restricted' | 'temporary' | 'unavailable'
  httpStatus?: 403 | 429 | 503
}
export type SupplierOrderCoverage = {
  pages: number
  complete: boolean
  /** The portal publishes only its latest orders online; older ones exist only on invoices. */
  scope?: 'portal-latest'
}
export type SupplierCollection = {
  prices: SupplierPrice[]
  invoices: SupplierInvoice[]
  orders?: SupplierOrder[]
  orderCoverage?: SupplierOrderCoverage
  notice?: string
  invoiceBackfill?: SupplierInvoiceBackfillProgress
}
export type SupplierDocumentCollection = Pick<
  SupplierCollection,
  'invoices' | 'orders' | 'orderCoverage' | 'notice' | 'invoiceBackfill'
>
export type SupplierDocumentOperation = 'invoice-list' | 'orders'

export class SupplierLoginRequired extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SupplierLoginRequired'
  }
}

export type SupplierCollectionContext = {
  accountKey: string | null
  documentOperation?: SupplierDocumentOperation
  invoiceBackfill?: string
  knownInvoices: ReadonlySet<string>
  deferredInvoiceFiles?: ReadonlySet<string>
  knownOrderDetails?: ReadonlySet<string>
  documentDetailLimit?: number
  catalogueSources?: SupplierCatalogueSourceStatus
  reportCatalogueFailure?: (error: unknown) => void
  reportReadFailure?: (operation: SupplierDocumentOperation, error: unknown) => void
  downloadInvoice: SupplierPdfDownload
}

export type SupplierCatalogueProduct = Omit<PegolottiCatalogueProduct, 'supplierId' | 'observedAt'>
export type SupplierCataloguePage = {
  products: SupplierCatalogueProduct[]
  nextCursor: string | null
  incomplete?: boolean
  partialReason?: PegolottiCataloguePartialReason
  missingProducts?: number
  progress?:
    | { inspected: number; expected: number }
    | { variants: readonly { id: string; incomplete: boolean }[]; expected: number | null }
}

export type SupplierPromotionCollection = {
  products: SupplierCatalogueProduct[]
  coverage: 'listed' | 'partial'
  store?: string
  observedRegularIds?: string[]
}

export type SupplierPortalOrderTerms = {
  requirements: readonly PegolottiSupplierOrderRequirement[]
  delivery?: PegolottiSupplierDeliveryTerms
}

export type SupplierDispatchOffer = {
  product: PegolottiCatalogueProduct
  vatRate: number | null
  stockPacks: number | null
  fulfillment?: 'delivery' | 'pickup' | null
  /** The owner's delivery or pickup choice among the catalogue's two prices. */
  priceFulfillment?: 'delivery' | 'pickup'
  cartContext?: { accountProof: string; fulfillment: string }
  metroPurchaseModeUnconfirmed?: true
  availableOn: string | null
  deliveryOn: string | null
  validThrough: string | null
  datedDeliveryPrice?: { date: string; establishment: string; scopeFingerprint: string }
  /** Taken from the same-day catalogue reading: the supplier's cart confirms the price. */
  catalogueReading?: true
}

export type SupplierAdapter = SupplierIdentity & {
  catalogueMetadata?: Partial<Pick<PegolottiSupplierConnector, 'photos' | 'promotions'>>
  catalogueImageOrigin?: string
  parseInvoice?: (text: string) => PegolottiInvoiceAnalysis
  connect?: (onReturn: () => void) => Promise<void>
  signInAutomatically?: () => Promise<SupplierAutomaticLoginOutcome>
  persistSession?: () => Promise<void>
  /** False while a browser extension carries the session: nothing of Pegolotti's to keep warm. */
  usesNativeSession?: () => boolean
  verifyAccount?: () => Promise<string>
  openCataloguePreview?: (
    accountKey: string,
    signal?: AbortSignal
  ) => Promise<SupplierPortalPreview>
  collect?: (revision: number, context: SupplierCollectionContext) => Promise<SupplierCollection>
  collectDocuments?: (
    revision: number,
    context: SupplierCollectionContext
  ) => Promise<SupplierDocumentCollection>
  catalogue?: (
    accountKey: string,
    cursor: string | null,
    sources?: SupplierCatalogueSourceStatus
  ) => Promise<SupplierCataloguePage>
  catalogueSourceVersion?: number
  /** Order minimums and delivery terms the activated connector read on the portal. */
  orderTerms?: SupplierPortalOrderTerms
  cataloguePromotionCoverage?: SupplierPromotionCollection['coverage']
  catalogueStockPublished?: boolean
  /** Its collection reads no prices: catalogue readings record the price history instead. */
  catalogueRecordsPrices?: boolean
  readDispatchOffer?: (
    accountKey: string,
    product: PegolottiCatalogueProduct
  ) => Promise<SupplierDispatchOffer>
  promotions?: (accountKey: string, signal: AbortSignal) => Promise<SupplierPromotionCollection>
  openCheckout?: (
    accountKey: string,
    assertCurrent: () => void
  ) => Promise<PegolottiSupplierCheckoutResult>
  openOrderPortal?: (
    accountKey: string,
    assertCurrent: () => void
  ) => Promise<PegolottiSupplierOrderPortalResult>
  /** The cart below is the portal's editable order draft, submitted separately by the owner. */
  orderEntry?: 'direct-order'
  cart?: {
    read(accountKey: string): Promise<PegolottiSupplierCart>
    readWithContext?(
      accountKey: string,
      add?: { product: SupplierCatalogueProduct; quantity: number }
    ): Promise<{
      cart: PegolottiSupplierCart
      contextKey: readonly (string | null)[]
      establishment: string
      cartIdentity?: string
      fulfillment?: { value: string; label: string }
    }>
    change(
      accountKey: string,
      change: PegolottiCartChange,
      product?: SupplierCatalogueProduct,
      expected?: PegolottiCartExpectation,
      authorizeWrite?: () => void | Promise<void>
    ): Promise<PegolottiSupplierCart>
    /** Removes an empty cart container (such as a pending order) left by an interrupted probe. */
    discardEmptyContext?(
      accountKey: string,
      contextKey: readonly (string | null)[],
      authorizeWrite?: () => void | Promise<void>
    ): Promise<PegolottiSupplierCart>
    canChangeVariant?: boolean
  }
}

type SupplierPortalSignIn = Pick<
  SupplierAdapter,
  'signInAutomatically' | 'persistSession' | 'usesNativeSession'
>

export function supplierPortalSignIn(transport: SupplierPortalSignIn): SupplierPortalSignIn {
  return {
    signInAutomatically: transport.signInAutomatically?.bind(transport),
    persistSession: transport.persistSession?.bind(transport),
    usesNativeSession: transport.usesNativeSession?.bind(transport)
  }
}

export function supplierAdapterDirectory(
  adapters: readonly SupplierAdapter[],
  previewOnly: boolean
): PegolottiSupplierDirectoryEntry[] {
  return adapters.flatMap(
    ({
      id,
      name,
      collect,
      openCataloguePreview,
      openCheckout,
      openOrderPortal,
      connectorArchived
    }) =>
      isPegolottiLiveSupplierId(id) && !connectorArchived && (!previewOnly || openCataloguePreview)
        ? [
            {
              id,
              name,
              ...(collect && { collection: true as const }),
              ...(openCheckout && { checkout: true }),
              ...(openOrderPortal && { orderPortal: true as const })
            }
          ]
        : []
  )
}

export function describeSupplierConnector(adapter: SupplierAdapter): PegolottiSupplierConnector {
  return {
    version: PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT,
    session: adapter.connect && adapter.verifyAccount ? 'portal' : 'unavailable',
    catalogue: adapter.catalogue ? 'portal' : 'unavailable',
    photos: adapter.catalogueMetadata?.photos ?? 'unavailable',
    promotions: adapter.catalogueMetadata?.promotions ?? 'unavailable',
    orders: adapter.orderSource ?? (adapter.orderHistory ? 'portal' : 'unavailable'),
    invoices: adapter.invoiceImport ?? 'unavailable',
    ordering: supplierAdapterOrdering(adapter)
  }
}
