import {
  scanSupplierCatalogue,
  beginFirstCatalogueImport,
  SupplierCatalogueInterrupted
} from './supplier-catalogue-import'
import { recoverSupplierCataloguePromotions } from './supplier-promotion-catalogue'
import type {
  SupplierStorageClient,
  SupplierDatabaseRemote
} from './database-worker/supplier-storage-client'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueProduct,
  PegolottiCatalogueState
} from '../../shared/pegolotti-catalogue'
import { readSupplierCartAccount } from './supplier-cart-account-check'

import type { PegolottiCatalogueLiveOffer } from '../../shared/pegolotti-catalogue-live-offer'
import { checkSupplierCatalogueLiveOffer } from './supplier-catalogue-live-offer'
import { supplierCatalogueState, type SupplierCatalogueProducts } from './supplier-catalogue-view'

import { SupplierPromotions } from './supplier-promotions'
import type { SupplierAdapter } from './supplier-adapter'
import { readSupplierDispatchOffers } from './gpt-dispatch-offers'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { SupplierCarts } from './supplier-carts'
import { supplierAdapterOrdering } from './connector-ordering-capability'
import { retrySupplierCatalogueImport } from './supplier-catalogue-retry'
import type { SupplierCatalogueStart } from './supplier-catalogue-resume'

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
    private readonly collectionRunning?: (id: PegolottiLiveSupplierId) => boolean,
    private readonly boundAccount?: (
      id: PegolottiLiveSupplierId
    ) => string | undefined | Promise<string | undefined>,
    private readonly onCatalogueSettled?: () => void,
    private readonly isActive?: () => boolean,
    private readonly portalWaits?: SupplierStorageClient['invoiceDownloads']['portalWaits']
  ) {
    this.carts = new SupplierCarts(
      products,
      adapter,
      (supplier, fresh) => readSupplierCartAccount(supplier.id, () => account(supplier), fresh),
      portalWaits && ((id) => portalWaits(id, false)),
      report,
      (id) => collectionRunning?.(id) === true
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
        report,
        portalWaits
      )
    }
  }

  readonly ordering = (id: PegolottiLiveSupplierId) => supplierAdapterOrdering(this.adapter(id))
  readonly portalOrderTerms = (id: PegolottiLiveSupplierId) => this.adapter(id).orderTerms ?? null

  readonly catalogueRunning = (id: PegolottiLiveSupplierId) => this.importing.has(id)
  readonly cartRunning = (id: PegolottiLiveSupplierId) => this.carts.isChanging(id)
  readonly isBusy = (id: PegolottiLiveSupplierId): boolean =>
    this.catalogueRunning(id) || this.cartRunning(id) || this.promotions?.isRunning(id) === true

  pause(): void {
    this.carts.clearIntents()
    this.promotions?.stop()
    this.importing.forEach((importRun) => importRun.abort(new SupplierCatalogueInterrupted()))
  }

  async onConnectorReplaced(
    id: PegolottiLiveSupplierId,
    { documentRepair = false, archived = false, catalogueKept = false } = {}
  ): Promise<void> {
    if (!documentRepair) {
      this.carts.clearSupplierIntents(id)
      if (!archived && !catalogueKept) {
        await this.products.invalidate(id)
        await this.promotions?.observations.invalidate(id)
      }
    }
  }

  readonly state = (supplierId: PegolottiLiveSupplierId): Promise<PegolottiCatalogueState> =>
    supplierCatalogueState(
      supplierId,
      this.adapter(supplierId),
      this.products,
      this.importing.has(supplierId),
      this.promotions?.observations
    )

  readonly catalogueImportActivity = (id: PegolottiLiveSupplierId) =>
    this.products.importProgress(id, this.adapter(id), this.importing.has(id))

  async list(
    supplierId: PegolottiLiveSupplierId,
    query: string,
    offset: number,
    limit: number,
    productId?: string,
    filters?: PegolottiCatalogueFilters
  ): Promise<PegolottiCataloguePage> {
    const state = await this.state(supplierId)
    if (productId !== undefined) {
      const product = await this.product(supplierId, productId)
      return { state, products: product ? [product] : [], total: product ? 1 : 0 }
    }
    const promotional =
      filters?.promotionHistory || (filters?.promotionOnly && state.promotionCheck?.lastSuccessAt)
        ? this.promotions?.observations
        : undefined
    const page = await (promotional ?? this.products).list(
      supplierId,
      query,
      offset,
      limit,
      filters
    )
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

  readonly catalogueGraph = (ids: readonly PegolottiLiveSupplierId[]) => this.products.graph(ids)

  readonly catalogueImageOrigin = (id: PegolottiLiveSupplierId) =>
    this.adapter(id).catalogueImageOrigin

  async checkLiveOffer(
    supplierId: PegolottiLiveSupplierId,
    productId: string,
    isActive: () => boolean | Promise<boolean>
  ): Promise<PegolottiCatalogueLiveOffer> {
    if (!(await isActive())) {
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
    isActive: () => boolean | Promise<boolean>
  ) => {
    const adapter = this.adapter(supplierId)
    return readSupplierDispatchOffers(
      adapter,
      products,
      () => this.account(adapter),
      this.products,
      async () => (await isActive()) && this.adapter(supplierId) === adapter
    )
  }

  async beginImport(
    supplierId: PegolottiLiveSupplierId,
    verifiedAccount?: string,
    start: SupplierCatalogueStart = {}
  ): Promise<PegolottiCatalogueState> {
    const supplier = this.adapter(supplierId)
    if (!supplier.catalogue || !supplier.verifyAccount || supplier.connectorArchived) {
      throw new Error('La collecte de ce catalogue est indisponible.')
    }
    if (this.promotions?.isRunning(supplierId)) {
      throw new Error('Le relevé des promotions de ce fournisseur est déjà en cours.')
    }
    if (!this.importing.has(supplierId)) {
      const controller = new AbortController()
      this.importing.set(supplierId, controller)
      this.onChange?.(supplierId)
      try {
        const checkpoint = await this.products.begin(
          supplierId,
          supplier.catalogueSourceVersion,
          start
        )
        const catalogue = supplier.catalogue
        let accountKey = verifiedAccount
        withoutPegolottiDatabaseAuthority(() => {
          void scanSupplierCatalogue({
            supplierId,
            supplier,
            catalogue,
            checkpoint,
            signal: controller.signal,
            verifiedAccount,
            products: this.products,
            account: async (adapter) => (accountKey = await this.account(adapter)),
            state: this.state,
            promotions: this.promotions?.observations,
            isCurrent: async () =>
              this.adapter(supplierId) === supplier &&
              !supplier.connectorArchived &&
              (!accountKey ||
                !this.boundAccount ||
                (await this.boundAccount(supplierId)) === accountKey),
            onChange: this.onChange,
            report: this.report,
            portalWaits: this.portalWaits?.(supplierId, Boolean(start.resume || start.runId))
          })
            .finally(() => {
              this.importing.delete(supplierId)
              this.onChange?.(supplierId)
              this.onCatalogueSettled?.()
            })
            .catch(() =>
              console.warn('[pegolotti] Impossible de conserver le résultat du catalogue.')
            )
        })
      } catch (error) {
        this.importing.delete(supplierId)
        this.onChange?.(supplierId)
        throw error
      }
    }

    return this.state(supplierId)
  }

  retryImport(supplierId: PegolottiLiveSupplierId): Promise<void> {
    return retrySupplierCatalogueImport(
      this,
      supplierId,
      this.adapter,
      this.boundAccount,
      this.collectionRunning,
      this.isActive
    )
  }

  readonly beginFirstImport = (
    supplier: SupplierAdapter,
    verifiedAccount?: string
  ): Promise<void> => beginFirstCatalogueImport(this, supplier, verifiedAccount)

  readonly recoverCataloguePromotions = (supplier: SupplierAdapter) =>
    recoverSupplierCataloguePromotions(
      supplier,
      this.products,
      this.promotions?.observations,
      this.boundAccount,
      this.adapter,
      this.isActive,
      this.onChange
    )

  async refreshCatalogue(supplier: SupplierAdapter, accountKey: string, runId?: string) {
    const { id } = supplier
    if (
      supplier.catalogue &&
      isPegolottiLiveSupplierId(id) &&
      this.adapter(id) === supplier &&
      !this.isBusy(id) &&
      !this.checkingOffers.has(id) &&
      (!supplier.catalogueStockPublished ||
        (await this.products.canRefreshStock(id, accountKey, supplier.catalogueSourceVersion ?? 0)))
    ) {
      await this.beginImport(id, accountKey, { runId })
    }
  }
}

export type { SupplierCatalogueProducts } from './supplier-catalogue-view'
type SupplierPromotionStorage = AwaitableDatabaseMethods<SupplierDatabaseRemote<'promotions'>>
