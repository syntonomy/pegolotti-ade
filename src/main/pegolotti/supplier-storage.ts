import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from '../sqlite/sync-database'
import { PegolottiBasketDraft } from './basket-draft'
import { PegolottiCommercialModulesStore } from './commercial-module-store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSnapshot,
  type PegolottiSupplierAutomation,
  type PegolottiSupplierId,
  type PegolottiSupplierRun
} from '../../shared/pegolotti'
import type { SupplierCollection, SupplierIdentity } from './supplier-adapter'
import { bindSupplierAccount, readBoundSupplierAccount } from './supplier-account-binding'
import type { SupplierDocumentRecoveryWait } from './supplier-document-recovery-state'
import type { PegolottiLogEvent, PegolottiLogReporter } from './pegolotti-logs'
import type {
  PegolottiSupplierOverview,
  PegolottiMobileInvoicePdfChunk
} from '../../shared/pegolotti-mobile'
import {
  listSupplierRuns,
  readSupplierAutomationState,
  readSupplierRun,
  recoverInterruptedSupplierRuns
} from './supplier-run-history'
import { supplierRunTransactions } from './supplier-run-transactions'
import {
  readSupplierCollectionReferences,
  writeSupplierCollection
} from './supplier-collection-result'
import { initializeSupplierSchema } from './supplier-schema'
import { SupplierInvoiceDownloads } from './supplier-invoice-downloads'
import { supplierInvoiceDelegationAssignments } from './pegolotti-invoice-delegation-store'
import { MetroInvoiceBackfillStore } from './metro-invoice-backfill-store'
import { initializeSupplierOrderSchema, readConfiguredSupplierOrders } from './supplier-orders'
import { readReconstructedOrderId } from './supplier-order-queries'
import {
  initializeSupplierOrderCatalogueCases,
  SupplierOrderCatalogueCases
} from './supplier-order-catalogue-cases'
import {
  initializeSupplierInvoiceAnalysisSchema,
  readStoredSupplierInvoice,
  supplierInvoiceAnalysisStore
} from './supplier-invoice-analysis-store'
import { SupplierInvoiceCorrections } from './supplier-invoice-correction'
import { supplierInvoiceVersionReader } from './supplier-invoice-versions'
import { supplierInvoiceRelationStore } from './supplier-invoice-relation-store'
import {
  readHistoricalSupplierIdentities,
  readSupplierId,
  readSupplierInvoices,
  readSupplierSnapshot
} from './supplier-snapshot'
import { readSupplierRecords } from './supplier-records'
import type { PegolottiSupplierRecordsScope } from '../../shared/pegolotti-supplier-records'
import {
  readSupplierMobileInvoicePdf,
  readSupplierMobileOverview
} from './supplier-mobile-overview'
import { readSupplierCatalogue } from './supplier-catalogue'
import { SupplierPriceHistory } from './supplier-price-history'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { SupplierPromotionStorage } from './supplier-promotion-storage'
import { attachRestaurantOrderArticles } from './restaurant-order-articles'
import { initializeRestaurantStoreSchema, RestaurantStore } from './restaurant-store'
import { initializeRestaurantMenu, RestaurantMenuStore } from './restaurant-menu-store'
import { initializeSupplierDiscovery, SupplierDiscovery } from './supplier-discovery'
import { supplierManualInvoiceStorage } from './manual-supplier-invoices'
import {
  DeclaredCommercialConditions,
  initializeDeclaredCommercialConditions
} from './declared-commercial-conditions'

export class SupplierStorage {
  private readonly runs = supplierRunTransactions(this.withDatabase.bind(this))
  readonly beginRun = this.runs.begin
  readonly failRun = this.runs.fail
  readonly documentRecovery = this.runs.documentRecovery
  readonly basketDraft = new PegolottiBasketDraft(this.withDatabase.bind(this))
  readonly restaurantMenu = new RestaurantMenuStore(this.withDatabase.bind(this))
  readonly commercialModules = new PegolottiCommercialModulesStore(this.withDatabase.bind(this))
  readonly declaredCommercialConditions: DeclaredCommercialConditions
  readonly restaurantStore = new RestaurantStore(this.withDatabase.bind(this), () =>
    this.suppliers.flatMap(({ id, connectorArchived }) =>
      !connectorArchived && isPegolottiLiveSupplierId(id) ? [id] : []
    )
  )
  readonly supplierDiscovery = new SupplierDiscovery(
    this.withDatabase.bind(this),
    this.restaurantStore
  )
  readonly invoiceCorrections = new SupplierInvoiceCorrections(this.withDatabase.bind(this))
  readonly invoiceDelegations = supplierInvoiceDelegationAssignments(this.withDatabase.bind(this))
  readonly invoiceVersions = supplierInvoiceVersionReader(this.withDatabase.bind(this), (id) =>
    this.ids.includes(id)
  )
  readonly invoiceRelations = supplierInvoiceRelationStore(this.withDatabase.bind(this), (id) =>
    this.ids.includes(id)
  )
  readonly orderCatalogueCases = new SupplierOrderCatalogueCases(
    this.withDatabase.bind(this),
    (id) => this.ids.includes(id)
  )
  readonly catalogueProducts = new SupplierCatalogueProducts(this.withDatabase.bind(this), (id) =>
    this.reconcileRestaurantPurchases(id, 'catalogue')
  )
  readonly promotions = new SupplierPromotionStorage(this.withDatabase.bind(this))
  readonly invoiceDownloads = new SupplierInvoiceDownloads(this.withDatabase.bind(this))
  readonly metroInvoiceBackfill = new MetroInvoiceBackfillStore(this.withDatabase.bind(this))
  readonly prices: SupplierPriceHistory
  private readonly dbPath: string
  private readonly ids: PegolottiSupplierId[]
  private readonly suppliers: SupplierIdentity[]
  readonly historicalSuppliers: readonly SupplierIdentity[]

  constructor(
    root: string,
    suppliers: readonly SupplierIdentity[],
    private readonly report?: PegolottiLogReporter,
    onSupplierChange?: (supplierId: PegolottiSupplierId) => void
  ) {
    this.suppliers = [...suppliers]
    this.ids = suppliers.map(({ id }) => id)
    this.declaredCommercialConditions = new DeclaredCommercialConditions(
      this.withDatabase.bind(this),
      onSupplierChange
    )
    this.prices = new SupplierPriceHistory(this.withDatabase.bind(this), this.ids)
    if (new Set(this.ids).size !== suppliers.length) {
      throw new Error('Identifiant fournisseur en double.')
    }
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.dbPath = join(root, 'suppliers.sqlite3')
    this.historicalSuppliers = this.withDatabase((db) => {
      initializeSupplierSchema(db)
      initializeSupplierOrderSchema(db)
      const historical = readHistoricalSupplierIdentities(db, suppliers)
      this.suppliers.push(...historical)
      this.ids.push(...historical.map(({ id }) => id))
      initializeSupplierInvoiceAnalysisSchema(db, suppliers)
      this.invoiceDelegations.initialize(db)
      initializeRestaurantStoreSchema(db)
      initializeRestaurantMenu(db)
      initializeSupplierDiscovery(db)
      initializeDeclaredCommercialConditions(db)
      initializeSupplierOrderCatalogueCases(db)
      const seed = db.prepare('INSERT OR IGNORE INTO suppliers (id) VALUES (?)')
      for (const { id } of suppliers) {
        seed.run(id)
      }
      return historical
    })
  }

  setSupplierIdentity(identity: SupplierIdentity): void {
    const index = this.ids.indexOf(identity.id)
    if (index !== -1) {
      this.suppliers[index] = identity
      return
    }
    this.withDatabase((db) =>
      db.prepare('INSERT OR IGNORE INTO suppliers (id) VALUES (?)').run(identity.id)
    )
    this.ids.push(identity.id)
    this.suppliers.push(identity)
  }

  snapshot(): PegolottiSnapshot {
    this.restaurantStore.reconcilePurchases()
    return this.withDatabase((db) => ({
      ...readSupplierSnapshot(db, this.suppliers, this.ids, this.ids.map(() => '?').join(', ')),
      orders: attachRestaurantOrderArticles(db, readConfiguredSupplierOrders(db, this.suppliers))
    }))
  }

  supplierRecords(view: PegolottiSupplierRecordsScope) {
    if (view === 'orders') {
      this.restaurantStore.reconcilePurchases()
    }
    return this.withDatabase((db) => readSupplierRecords(db, this.suppliers, view))
  }

  invoiceRecord(supplierId: PegolottiLiveSupplierId, invoiceId: string) {
    if (!this.ids.includes(supplierId)) {
      return null
    }
    return this.withDatabase(
      (db) => readSupplierInvoices(db, [supplierId], '?', invoiceId)[0] ?? null
    )
  }

  reconstructedOrderId(supplierId: PegolottiLiveSupplierId, invoiceId: string): string | null {
    const supplier = this.suppliers.find(({ id }) => id === supplierId)
    if (
      !supplier ||
      (supplier.orderSource ? supplier.orderSource !== 'invoice' : !supplier.orderHistory)
    ) {
      return null
    }
    return this.withDatabase((db) => readReconstructedOrderId(db, supplierId, invoiceId))
  }

  mobileOrders(supplierId: PegolottiLiveSupplierId | undefined, offset: number, limit: number) {
    this.restaurantStore.reconcilePurchases()
    return this.withDatabase((db) =>
      attachRestaurantOrderArticles(
        db,
        readConfiguredSupplierOrders(db, this.suppliers, { supplierId, offset, limit })
      )
    )
  }

  supplierMobileOverview(
    supplierId: PegolottiLiveSupplierId,
    offsets: { priceOffset: number; invoiceOffset: number }
  ): Omit<PegolottiSupplierOverview, 'connectionStatus'> {
    return this.withDatabase((db) => readSupplierMobileOverview(db, supplierId, offsets))
  }

  supplierMobileInvoicePdf(
    supplierId: PegolottiLiveSupplierId,
    invoiceId: string,
    offset: number
  ): PegolottiMobileInvoicePdfChunk {
    return this.withDatabase((db) =>
      readSupplierMobileInvoicePdf(db, supplierId, invoiceId, offset)
    )
  }

  searchCatalogue(supplierId: PegolottiSupplierId, query: string, limit: number) {
    return this.withDatabase((db) => readSupplierCatalogue(db, this.ids, supplierId, query, limit))
  }

  runHistory(supplierId: PegolottiSupplierId, limit: number): PegolottiSupplierRun[] {
    return this.withDatabase((db) => listSupplierRuns(db, supplierId, limit))
  }

  run(supplierId: PegolottiSupplierId, runId: string): PegolottiSupplierRun | null {
    return this.withDatabase((db) => readSupplierRun(db, supplierId, runId))
  }

  readSupplierAutomation(identity: SupplierIdentity, limit: number): PegolottiSupplierAutomation {
    return this.withDatabase((db) => readSupplierAutomationState(db, identity, limit))
  }

  readonly invoice = (id: string, supplierId?: PegolottiSupplierId, includeTitle = false) =>
    this.withDatabase((db) => readStoredSupplierInvoice(db, id, this.ids, supplierId, includeTitle))

  private readonly manualInvoices = supplierManualInvoiceStorage(
    this.withDatabase.bind(this),
    (id) => this.suppliers.find((supplier) => supplier.id === id)
  )
  readonly importManualInvoices = this.manualInvoices.write
  readonly invoiceImportAccountKey = this.manualInvoices.accountKey

  private readonly invoiceAnalyses = supplierInvoiceAnalysisStore(
    this.withDatabase.bind(this),
    (id) => this.suppliers.find((supplier) => supplier.id === id),
    () => this.restaurantStore.invalidatePurchases()
  )
  readonly pendingInvoiceIds = this.invoiceAnalyses.pending
  readonly invoiceAnalysis = this.invoiceAnalyses.read
  readonly invoiceAnalysisReference = this.invoiceAnalyses.reference
  readonly invoiceAnalysisProgress = this.invoiceAnalyses.progress
  readonly invoiceAnalysisBacklog = this.invoiceAnalyses.backlog
  readonly parkInvoiceAnalysis = this.invoiceAnalyses.park
  readonly saveInvoiceAnalysis = this.invoiceAnalyses.save

  setMonitoring(id: PegolottiSupplierId, enabled: boolean, nextRunAt: string): void {
    const monitoring = enabled ? 1 : 0
    this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE suppliers SET monitoring = ?, nextRunAt =
        CASE WHEN ? THEN COALESCE(nextRunAt, ?) ELSE NULL END WHERE id = ?
    `)
        .run(monitoring, monitoring, nextRunAt, id)
    )
  }

  usesNativeScheduler(id: PegolottiSupplierId): boolean {
    const query = 'SELECT 1 FROM supplierSchedulerMigrations WHERE supplierId = ?'
    return this.withDatabase((db) => Boolean(db.prepare(query).get(id)))
  }

  usesDailyScheduleCadence(id: PegolottiSupplierId): boolean {
    const query =
      'SELECT 1 FROM supplierSchedulerMigrations WHERE supplierId = ? AND dailyCadence = 1'
    return this.withDatabase((db) => Boolean(db.prepare(query).get(id)))
  }

  markNativeScheduler(id: PegolottiSupplierId): void {
    this.withDatabase((db) =>
      db
        .prepare(`
        INSERT INTO supplierSchedulerMigrations (supplierId, dailyCadence) VALUES (?, 1)
        ON CONFLICT(supplierId) DO UPDATE SET dailyCadence = 1
      `)
        .run(id)
    )
  }

  readonly boundAccount = (id: PegolottiSupplierId) =>
    this.withDatabase((db) => readBoundSupplierAccount(db, id))

  readonly hasBoundAccount = (id: PegolottiSupplierId): boolean =>
    this.boundAccount(id) !== undefined

  bindAccount(id: PegolottiSupplierId, accountKey: string, alreadyBound = false): void {
    this.withDatabase((db) => bindSupplierAccount(db, id, accountKey, alreadyBound))
  }

  readonly collectionReferences = (supplier: SupplierIdentity) =>
    this.withDatabase((db) => readSupplierCollectionReferences(db, supplier))

  resumeMonitoring(id: PegolottiSupplierId, nextRunAt: string): void {
    this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE suppliers SET nextRunAt = ? WHERE id = ? AND monitoring = 1 AND nextRunAt IS NULL
    `)
        .run(nextRunAt, id)
    )
  }

  completeRun(
    id: PegolottiSupplierId,
    runId: string,
    revision: number,
    data: SupplierCollection,
    nextRunAt: string,
    recovery?: { wait: SupplierDocumentRecoveryWait | null },
    invoiceAccountKey?: string | null
  ): void {
    this.withDatabase((db) =>
      writeSupplierCollection(db, {
        id,
        runId,
        revision,
        data,
        nextRunAt,
        recovery,
        invoiceAccountKey
      })
    )
    this.restaurantStore.invalidatePurchases()
    if (data.orders?.length) {
      this.reconcileRestaurantPurchases(id, 'collection')
    }
  }

  reconcileRestaurantPurchases(
    supplierId: PegolottiSupplierId,
    operation: PegolottiLogEvent['operation']
  ): void {
    try {
      this.restaurantStore.reconcilePurchases()
    } catch {
      this.report?.({ code: 'operation-failed', operation, supplierId })
    }
  }

  readonly recoverInterrupted = (active: ReadonlySet<PegolottiSupplierId>): void =>
    this.withDatabase((db) => recoverInterruptedSupplierRuns(db, this.ids, active))

  scheduled(): { id: PegolottiSupplierId; nextRunAt: string }[] {
    return this.withDatabase((db) =>
      db
        .prepare(`
      SELECT id, nextRunAt FROM suppliers WHERE monitoring = 1 AND status <> 'running'
        AND nextRunAt IS NOT NULL AND id IN (${this.ids.map(() => '?').join(', ')}) ORDER BY nextRunAt
    `)
        .all(...this.ids)
        .map(({ id, nextRunAt }) => ({
          id: readSupplierId(id, this.ids),
          nextRunAt: String(nextRunAt)
        }))
    )
  }

  private withDatabase<T>(operation: (db: Database) => T): T {
    const db = new Database(this.dbPath, { timeout: 3000 })
    try {
      return operation(db)
    } finally {
      db.close()
    }
  }
}
