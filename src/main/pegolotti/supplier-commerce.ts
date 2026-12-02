import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueProduct,
  PegolottiCatalogueState
} from '../../shared/pegolotti-catalogue'
import type { SupplierCatalogueProducts } from './supplier-catalogue-products'
import type { PegolottiCatalogueLiveOffer } from '../../shared/pegolotti-catalogue-live-offer'
import { checkSupplierCatalogueLiveOffer } from './supplier-catalogue-live-offer'
import { supplierCatalogueState } from './supplier-catalogue-state'
import type { SupplierPromotionStorage } from './supplier-promotion-storage'
import { SupplierPromotions } from './supplier-promotions'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import { readSupplierDispatchOffers } from './gpt-dispatch-offers'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { SupplierPaginationError, supplierFailureLog } from './supplier-failure-log'
import { SupplierCarts } from './supplier-carts'

const pageSpacingMs = 750
const maxCataloguePages = 20_000
export class SupplierCommerce {
  private readonly importing = new Map<PegolottiLiveSupplierId, AbortController>()
  private readonly checkingOffers = new Set<PegolottiLiveSupplierId>()
  private readonly carts: SupplierCarts
  readonly readCart: SupplierCarts['readCart']
  readonly readCartEvidence: SupplierCarts['readCartEvidence']
  readonly readCatalogueCart: SupplierCarts['readCatalogueCart']
  readonly openCheckout: SupplierCarts['openCheckout']
  readonly setCatalogueCartQuantity: SupplierCarts['setCatalogueCartQuantity']
  readonly prepareCartChange: SupplierCarts['prepareCartChange']
  readonly confirmCartChange: SupplierCarts['confirmCartChange']
  readonly promotions?: SupplierPromotions

  constructor(
    private readonly products: SupplierCatalogueProducts,
    private readonly adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter,
    private readonly account: (supplier: SupplierAdapter) => Promise<string>,
    private readonly onChange?: (id: PegolottiLiveSupplierId) => void,
    private readonly report?: PegolottiLogReporter,
    promotionStorage?: SupplierPromotionStorage,
    collectionRunning?: (id: PegolottiLiveSupplierId) => boolean,
    private readonly boundAccount?: (id: PegolottiLiveSupplierId) => string | undefined
  ) {
    this.carts = new SupplierCarts(
      products,
      adapter,
      account,
      (id) => this.promotions?.isRunning(id) === true
    )
    this.readCart = this.carts.readCart
    this.readCartEvidence = this.carts.readCartEvidence
    this.readCatalogueCart = this.carts.readCatalogueCart
    this.openCheckout = this.carts.openCheckout
    this.setCatalogueCartQuantity = this.carts.setCatalogueCartQuantity
    this.prepareCartChange = this.carts.prepareCartChange.bind(this.carts)
    this.confirmCartChange = this.carts.confirmCartChange.bind(this.carts)
    if (promotionStorage) {
      this.promotions = new SupplierPromotions(
        promotionStorage,
        adapter,
        account,
        (id) => collectionRunning?.(id) === true || this.isBusy(id),
        onChange,
        report
      )
    }
  }

  readonly catalogueRunning = (id: PegolottiLiveSupplierId) => this.importing.has(id)
  readonly isBusy = (id: PegolottiLiveSupplierId): boolean =>
    this.catalogueRunning(id) ||
    this.carts.isChanging(id) ||
    this.promotions?.isRunning(id) === true

  pause(): void {
    this.carts.clearIntents()
    this.promotions?.stop()
    this.importing.forEach((importRun) => importRun.abort())
  }

  onConnectorReplaced(id: PegolottiLiveSupplierId, { documentRepair = false } = {}): void {
    if (!documentRepair) {
      this.carts.clearSupplierIntents(id)
    }
  }

  readonly state = (supplierId: PegolottiLiveSupplierId): PegolottiCatalogueState =>
    supplierCatalogueState(
      supplierId,
      this.adapter(supplierId),
      this.products,
      this.importing.has(supplierId),
      this.promotions?.observations
    )

  readonly catalogueImportActivity = (id: PegolottiLiveSupplierId) =>
    this.products.importProgress(id, this.adapter(id), this.importing.has(id))

  list(
    supplierId: PegolottiLiveSupplierId,
    query: string,
    offset: number,
    limit: number,
    productId?: string,
    filters?: PegolottiCatalogueFilters
  ): PegolottiCataloguePage {
    const state = this.state(supplierId)
    if (productId !== undefined) {
      const product = this.product(supplierId, productId)
      return { state, products: product ? [product] : [], total: product ? 1 : 0 }
    }
    const promotional =
      filters?.promotionHistory || (filters?.promotionOnly && state.promotionCheck?.lastSuccessAt)
        ? this.promotions?.observations
        : undefined
    const page = (promotional ?? this.products).list(supplierId, query, offset, limit, filters)
    return { state, ...page }
  }

  readonly product = (supplierId: PegolottiLiveSupplierId, productId: string) =>
    this.products.product(supplierId, productId)

  readonly stockHistory = (supplierId: PegolottiLiveSupplierId, productId: string) =>
    this.products.stockHistory(supplierId, productId)

  readonly relatedProducts = (
    supplierId: PegolottiLiveSupplierId,
    productId: string,
    supplierIds: readonly PegolottiLiveSupplierId[]
  ) => this.products.relatedProducts(supplierId, productId, supplierIds)

  readonly catalogueImageOrigin = (supplierId: PegolottiLiveSupplierId): string | undefined =>
    this.adapter(supplierId).catalogueImageOrigin

  async checkLiveOffer(
    supplierId: PegolottiLiveSupplierId,
    productId: string,
    isActive: () => boolean
  ): Promise<PegolottiCatalogueLiveOffer> {
    if (!isActive()) {
      return { status: 'changed' }
    }
    if (this.checkingOffers.has(supplierId) || this.isBusy(supplierId)) {
      return { status: 'busy' }
    }
    this.checkingOffers.add(supplierId)
    try {
      return await checkSupplierCatalogueLiveOffer({
        currentAdapter: () => this.adapter(supplierId),
        readProduct: () => this.product(supplierId, productId),
        boundAccount: () => this.boundAccount?.(supplierId),
        verifyAccount: this.account,
        isActive,
        onVerified: (product, accountKey) =>
          this.products.recordStockObservation(product, accountKey)
      })
    } finally {
      this.checkingOffers.delete(supplierId)
    }
  }

  readonly readDispatchOffers = (
    supplierId: PegolottiLiveSupplierId,
    products: readonly PegolottiCatalogueProduct[],
    isActive: () => boolean
  ) => {
    const adapter = this.adapter(supplierId)
    return readSupplierDispatchOffers(
      adapter,
      products,
      () => this.account(adapter),
      this.products,
      () => isActive() && this.adapter(supplierId) === adapter
    )
  }

  beginImport(
    supplierId: PegolottiLiveSupplierId,
    verifiedAccount?: string
  ): PegolottiCatalogueState {
    const supplier = this.adapter(supplierId)
    if (!supplier.catalogue || !supplier.verifyAccount) {
      throw new Error('La collecte de ce catalogue est indisponible.')
    }
    if (this.promotions?.isRunning(supplierId)) {
      throw new Error('Le relevé des promotions de ce fournisseur est déjà en cours.')
    }
    if (!this.importing.has(supplierId)) {
      const checkpoint = this.products.begin(supplierId, supplier.catalogueSourceVersion)
      const controller = new AbortController()
      this.importing.set(supplierId, controller)
      this.onChange?.(supplierId)
      void this.scan(
        supplierId,
        supplier,
        supplier.catalogue,
        checkpoint,
        controller.signal,
        verifiedAccount
      )
        .finally(() => {
          this.importing.delete(supplierId)
          this.onChange?.(supplierId)
        })
        .catch(() => console.warn('[pegolotti] Impossible de conserver le résultat du catalogue.'))
    }
    return this.state(supplierId)
  }

  beginFirstImport(supplier: SupplierAdapter, verifiedAccount?: string): void {
    if (supplier.catalogue && isPegolottiLiveSupplierId(supplier.id)) {
      const current = this.state(supplier.id)
      const legacyPartial =
        current.status === 'partial' &&
        !current.partialReason &&
        ((supplier.id === 'metro' && !current.progressUnit && current.batches > 0) ||
          (current.expectedCount != null &&
            current.expectedCount > 0 &&
            current.inspectedCount === current.expectedCount))
      if (current.status === 'idle' || current.status === 'paused' || legacyPartial) {
        this.beginImport(supplier.id, verifiedAccount)
      }
    }
  }

  refreshStock(supplier: SupplierAdapter, accountKey: string): void {
    const { id } = supplier
    if (
      supplier.catalogue &&
      supplier.catalogueStockPublished &&
      isPegolottiLiveSupplierId(id) &&
      this.adapter(id) === supplier &&
      !this.isBusy(id) &&
      !this.checkingOffers.has(id) &&
      this.products.canRefreshStock(id, accountKey, supplier.catalogueSourceVersion ?? 0)
    ) {
      this.beginImport(id, accountKey)
    }
  }

  private async scan(
    supplierId: PegolottiLiveSupplierId,
    supplier: SupplierAdapter,
    catalogue: NonNullable<SupplierAdapter['catalogue']>,
    checkpoint: { scanId: string; cursor: string | null },
    signal: AbortSignal,
    verifiedAccount?: string
  ): Promise<void> {
    const { scanId } = checkpoint
    let cursor = checkpoint.cursor
    const visited = new Set<string>()
    const cursorHash = (value: string) => createHash('sha256').update(value).digest('base64url')
    try {
      const key = verifiedAccount ?? (await this.account(supplier))
      const sources = this.products.sourceStatus(supplierId, key)
      for (let pageNumber = 0; pageNumber < maxCataloguePages; pageNumber += 1) {
        signal.throwIfAborted()
        if (cursor !== null) {
          visited.add(cursorHash(cursor))
        }
        const page = await catalogue(key, cursor, sources)
        signal.throwIfAborted()
        if (page.nextCursor !== null && visited.has(cursorHash(page.nextCursor))) {
          throw new SupplierPaginationError('Le portail répète la même page du catalogue.')
        }
        this.products.commitPage(supplierId, scanId, page, key, supplier.catalogueStockPublished)
        if (page.missingProducts) {
          this.report?.({
            code: 'product-unavailable',
            operation: 'catalogue',
            supplierId,
            runId: scanId,
            occurrences: page.missingProducts
          })
        }
        this.onChange?.(supplierId)
        cursor = page.nextCursor
        if (cursor === null) {
          const result = this.state(supplierId)
          if (result.status === 'partial') {
            this.report?.({
              code:
                result.partialReason === 'unrecognized-format'
                  ? 'incompatible-response'
                  : 'partial-coverage',
              operation: 'catalogue',
              supplierId,
              runId: scanId
            })
          }
          return
        }
        await delay(pageSpacingMs, undefined, { signal })
      }
      throw new Error('Le relevé a atteint sa limite de pages. Relancez-le pour reprendre.')
    } catch (error) {
      const diagnostic = signal.aborted ? undefined : supplierFailureLog(error)
      this.products.mark(
        supplierId,
        scanId,
        signal.aborted ? 'paused' : 'failed',
        signal.aborted
          ? null
          : error instanceof SupplierLoginRequired
            ? error.message
            : 'La lecture du catalogue a été interrompue. Tu peux reprendre l’import.',
        diagnostic
      )
      if (diagnostic) {
        this.report?.({
          ...diagnostic,
          operation: 'catalogue',
          supplierId,
          runId: scanId
        })
      }
    }
  }
}
