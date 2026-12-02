import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSnapshot,
  type PegolottiSupplier,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiSupplierPortalBusy } from '../../shared/pegolotti-supplier-collection-activity'
import type { PegolottiPortalSupplierId } from '../../shared/pegolotti-portal-preview'
import type { PegolottiInvoiceAnalysisActivity } from '../../shared/pegolotti-invoice-analysis-activity'
import type { PegolottiCommercialRecordModuleId } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiSupplierRecordsScope } from '../../shared/pegolotti-supplier-records'
import { encodeSupplierPdf, publishSupplierInvoice } from './supplier-invoice-file'
import { supplierAdapterDirectory, type SupplierAdapter } from './supplier-adapter'
import { supplierAdapterLifecycle } from './supplier-adapter-lifecycle'
import { SupplierConnections } from './supplier-connection'
import { SupplierOnboarding } from './supplier-onboarding'
import { SupplierStorage } from './supplier-storage'
import { SupplierMonitor } from './supplier-monitor'
import { nextSupplierRun, SupplierCollectionLifecycle } from './supplier-collection-lifecycle'
import { supplierInvoiceWorkflow } from './supplier-invoice-review'
import { SupplierCommerce } from './supplier-commerce'
import type { PegolottiLogReporter } from './pegolotti-logs'

type SupplierDeadline = Pick<PegolottiSupplier, 'monitoring' | 'nextRunAt'>

export class PegolottiService {
  private stopped = false
  private readonly storage: SupplierStorage
  private readonly suppliers: SupplierAdapter[]
  private readonly collections: SupplierCollectionLifecycle
  private readonly connections: SupplierConnections
  private readonly onboarding: SupplierOnboarding
  readonly commerce: SupplierCommerce
  readonly restaurantStore: SupplierStorage['restaurantStore']
  readonly supplierDiscovery: SupplierStorage['supplierDiscovery']
  readonly orderCatalogueCases: SupplierStorage['orderCatalogueCases']
  readonly basketDraft: SupplierStorage['basketDraft']
  readonly restaurantMenu: SupplierStorage['restaurantMenu']
  readonly commercialModules: SupplierStorage['commercialModules']
  readonly declaredCommercialConditions: SupplierStorage['declaredCommercialConditions']
  readonly prices: SupplierStorage['prices']
  readonly invoiceDownloads: SupplierStorage['invoiceDownloads']
  readonly invoiceVersions: SupplierStorage['invoiceVersions']
  readonly invoiceDelegations: SupplierStorage['invoiceDelegations']
  readonly mobileOrders: SupplierStorage['mobileOrders']
  readonly supplierMobileInvoicePdf: SupplierStorage['supplierMobileInvoicePdf']
  readonly invoiceWorkflow: ReturnType<typeof supplierInvoiceWorkflow>
  readonly importManualInvoices: SupplierStorage['importManualInvoices']
  readonly metroInvoiceBackfill: SupplierCollectionLifecycle['metroInvoiceBackfill']
  readonly runSupplierCollection: SupplierCollectionLifecycle['run']
  readonly resumeSupplierDocuments: SupplierCollectionLifecycle['resumeDocuments']
  private readonly monitor = new SupplierMonitor(
    () => this.storage.recoverInterrupted(this.collections.activeIds()),
    () =>
      this.storage
        .scheduled()
        .filter(
          ({ id }) =>
            this.suppliers.some((supplier) => supplier.id === id && !supplier.connectorArchived) &&
            !this.migratedSchedules.has(id) &&
            !this.nativeSchedules.has(id) &&
            !this.connections.isPending(id)
        ),
    (id) => this.collections.sync(id, 'scheduled')
  )
  private readonly nativeSchedules = new Map<PegolottiSupplierId, () => SupplierDeadline>()
  private readonly migratedSchedules: Set<PegolottiSupplierId>

  constructor(
    private readonly root: string,
    suppliers: readonly SupplierAdapter[] = [],
    onSupplierChange?: (supplierId: PegolottiSupplierId) => void,
    report?: PegolottiLogReporter,
    onSupplierConnected?: (supplierId: PegolottiSupplierId) => Promise<void>,
    onInvoiceAnalysisActivity?: (activity: PegolottiInvoiceAnalysisActivity | null) => void,
    readonly prepareCommercialAccess?: (
      id: PegolottiCommercialRecordModuleId
    ) => Promise<() => boolean>
  ) {
    this.storage = new SupplierStorage(root, suppliers, report, onSupplierChange)
    this.suppliers = [...suppliers, ...this.storage.historicalSuppliers]
    this.invoiceWorkflow = supplierInvoiceWorkflow(
      this.storage,
      (id) => (this.stopped ? undefined : this.supplier(id)),
      { onSupplierChange, report, onInvoiceAnalysisActivity }
    )
    this.importManualInvoices = this.invoiceWorkflow.analysis.importManualInvoices.bind(
      this.invoiceWorkflow.analysis
    )
    this.restaurantStore = this.storage.restaurantStore
    this.supplierDiscovery = this.storage.supplierDiscovery
    this.orderCatalogueCases = this.storage.orderCatalogueCases
    this.basketDraft = this.storage.basketDraft
    this.restaurantMenu = this.storage.restaurantMenu
    this.commercialModules = this.storage.commercialModules
    this.declaredCommercialConditions = this.storage.declaredCommercialConditions
    this.prices = this.storage.prices
    this.invoiceDownloads = this.storage.invoiceDownloads
    this.invoiceVersions = this.storage.invoiceVersions
    this.invoiceDelegations = this.storage.invoiceDelegations
    this.mobileOrders = this.storage.mobileOrders.bind(this.storage)
    this.supplierMobileInvoicePdf = this.storage.supplierMobileInvoicePdf.bind(this.storage)
    this.connections = new SupplierConnections(
      this.storage,
      nextSupplierRun,
      onSupplierChange,
      report,
      onSupplierConnected
    )
    this.commerce = new SupplierCommerce(
      this.storage.catalogueProducts,
      (id) => this.supplier(id),
      (supplier) => this.connections.verifyAttachedAccount(supplier),
      onSupplierChange,
      report,
      this.storage.promotions,
      (id) => this.collections.active(id) !== undefined,
      this.storage.boundAccount
    )
    this.collections = new SupplierCollectionLifecycle({
      supplier: (id) => this.supplier(id),
      storage: this.storage,
      connections: this.connections,
      snapshot: () => this.snapshot(),
      queueInvoiceAnalysis: (id) => this.invoiceWorkflow.analysis.enqueue(id),
      refreshStock: (supplier, accountKey) => {
        if (!this.stopped) {
          this.commerce.refreshStock(supplier, accountKey)
        }
      },
      promotionsRunning: (id) => this.commerce.promotions?.isRunning(id),
      canResumeDocuments: (id) => this.canReplaceSupplier(id),
      monitor: this.monitor,
      onSupplierChange,
      report
    })
    this.runSupplierCollection = this.collections.run
    this.resumeSupplierDocuments = this.collections.resumeDocuments
    this.metroInvoiceBackfill = this.collections.metroInvoiceBackfill
    this.onboarding = new SupplierOnboarding(
      this.connections,
      this.collections,
      this.commerce,
      () => this.snapshot(),
      (supplier) => !this.stopped && this.suppliers.includes(supplier)
    )
    this.migratedSchedules = new Set(
      suppliers.filter(({ id }) => this.storage.usesNativeScheduler(id)).map(({ id }) => id)
    )
  }

  readonly liveSupplierIds = () => this.supplierDirectory().map(({ id }) => id)

  readonly supportsSupplierCollection = (id: PegolottiLiveSupplierId): boolean =>
    this.suppliers.some((supplier) => supplier.id === id && typeof supplier.collect === 'function')

  readonly supplierDirectory = (previewOnly = false) =>
    supplierAdapterDirectory(this.suppliers, previewOnly)

  readonly supplierName = (id: PegolottiSupplierId): string => this.supplier(id).name
  readonly activeSupplierCollection = (id: PegolottiSupplierId) => this.collections.activeWork(id)

  readonly supportsSupplierOrderPortal = (id: PegolottiLiveSupplierId): boolean =>
    this.suppliers.some(
      (supplier) =>
        supplier.id === id && !supplier.connectorArchived && Boolean(supplier.openOrderPortal)
    )

  openSupplierOrderPortal(id: PegolottiLiveSupplierId, assertActiveProfile: () => void) {
    assertActiveProfile()
    const supplier = this.supplier(id)
    return this.connections.openOrderPortal(supplier, () => {
      assertActiveProfile()
      if (this.stopped || this.supplier(id) !== supplier || supplier.connectorArchived) {
        throw new Error('Le connecteur a changé. Rouvre le portail fournisseur.')
      }
    })
  }

  private readonly adapters = supplierAdapterLifecycle({
    adapters: () => this.suppliers,
    persist: (adapter) => this.storage.setSupplierIdentity(adapter),
    busy: (id) =>
      this.stopped ||
      this.connections.isPending(id) ||
      Boolean(this.collections.active(id)) ||
      this.commerce.isBusy(id),
    analyzing: (id) => this.invoiceWorkflow.analysis.isBusy(id),
    afterReplacement: (id, archived, options) => {
      this.connections.resetAdapter(id)
      this.commerce.onConnectorReplaced(id, options)
      if (!archived) {
        this.invoiceWorkflow.analysis.enqueue(id)
      }
    },
    afterReactivation: (adapter) => this.invoiceWorkflow.analysis.enqueue(adapter.id),
    reschedule: () => this.monitor.reschedule()
  })
  readonly registerSupplier = this.adapters.registerSupplier
  readonly canReplaceSupplier = this.adapters.canReplaceSupplier
  readonly canArchiveSupplier = this.adapters.canArchiveSupplier
  readonly archiveSupplier = this.adapters.archiveSupplier
  readonly replaceSupplier = this.adapters.replaceSupplier

  start(): void {
    this.stopped = false
    this.collections.start()
    this.invoiceWorkflow.analysis.start(
      this.suppliers.filter(({ connectorArchived }) => !connectorArchived).map(({ id }) => id)
    )
  }

  useNativeSupplierScheduling(id: PegolottiSupplierId, readSchedule: () => SupplierDeadline): void {
    this.nativeSchedules.set(id, readSchedule)
    this.monitor.schedule()
  }

  readonly recoverInterruptedCollections = (): void => this.monitor.recover()

  readonly hasMigratedSupplierScheduler = (id: PegolottiSupplierId) =>
    this.migratedSchedules.has(id)

  readonly hasMigratedSupplierScheduleCadence = (id: PegolottiSupplierId) =>
    this.storage.usesDailyScheduleCadence(id)

  markSupplierSchedulerMigrated(supplierId: PegolottiSupplierId): void {
    this.storage.markNativeScheduler(supplierId)
    this.migratedSchedules.add(supplierId)
  }

  stop(): void {
    this.stopped = true
    this.connections.stop()
    this.collections.stop()
    this.invoiceWorkflow.analysis.stop()
    this.commerce.pause()
  }

  async snapshot(): Promise<PegolottiSnapshot> {
    const { suppliers, ...snapshot } = this.storage.snapshot()
    return { ...snapshot, suppliers: suppliers.map((supplier) => this.withConnection(supplier)) }
  }

  supplierRecords(view: PegolottiSupplierRecordsScope) {
    const records = this.storage.supplierRecords(view)
    return {
      ...records,
      suppliers: records.suppliers.map((supplier) => this.withConnection(supplier))
    }
  }

  readonly reconstructedOrderId = (supplierId: PegolottiLiveSupplierId, invoiceId: string) =>
    this.storage.reconstructedOrderId(supplierId, invoiceId)

  readonly invoiceRecord = (supplierId: PegolottiLiveSupplierId, invoiceId: string) =>
    this.storage.invoiceRecord(supplierId, invoiceId)

  async restoreSupplierConnection(
    supplierId: PegolottiSupplierId,
    { refresh = false }: { refresh?: boolean } = {}
  ): Promise<void> {
    const supplier = this.suppliers.find(({ id }) => id === supplierId)
    if (supplier) {
      await this.onboarding.initialize(supplier, true, refresh)
    }
  }

  async openSupplierCataloguePreview(id: PegolottiPortalSupplierId, signal: AbortSignal) {
    return this.onboarding.openPreview(this.supplier(id), signal)
  }

  async verifyConnectorPortalAccount(id: PegolottiLiveSupplierId): Promise<void> {
    await this.connections.verifyAttachedAccount(this.supplier(id))
  }

  hasConnectedSupplierAccount(id: PegolottiLiveSupplierId): boolean {
    return this.connections.read(id).connectionStatus === 'connected'
  }

  hasMaintenanceConflict(): boolean {
    return this.liveSupplierIds().some(
      (id) =>
        this.connections.isPending(id) ||
        Boolean(this.collections.active(id)) ||
        this.commerce.isBusy(id) ||
        this.invoiceWorkflow.analysis.isBusy(id)
    )
  }

  async connect(id: PegolottiSupplierId): Promise<PegolottiSnapshot> {
    const supplier = this.supplier(id)
    if (!supplier.connect || !supplier.verifyAccount) {
      throw new Error('La connexion est indisponible pour ce fournisseur.')
    }
    if (this.portalBusy(id)) {
      return this.snapshot()
    }
    const opening = this.connections.open(supplier, () => {
      void this.checkConnection(id).catch(() => {
        this.connections.set(id, 'failed', 'La vérification est indisponible. Réessayez.')
      })
    })
    this.monitor.schedule()
    await opening
    this.monitor.schedule()
    return this.snapshot()
  }

  async checkConnection(id: PegolottiSupplierId): Promise<PegolottiSnapshot> {
    const supplier = this.supplier(id)
    if (!supplier.verifyAccount) {
      throw new Error('Ce fournisseur ne nécessite aucune connexion.')
    }
    const running = this.collections.active(id)
    if (running) {
      return running
    }
    try {
      return await this.onboarding.initialize(supplier)
    } finally {
      this.monitor.schedule()
    }
  }

  async sync(supplierId: PegolottiSupplierId): Promise<PegolottiSnapshot> {
    this.connections.assertPortalClosed(supplierId)
    if (isPegolottiLiveSupplierId(supplierId) && this.commerce.promotions?.isRunning(supplierId)) {
      throw new Error('Le relevé des promotions de ce fournisseur est déjà en cours.')
    }
    return this.collections.sync(supplierId, 'manual')
  }

  async readSupplierAutomation(supplierId: PegolottiSupplierId) {
    const { supplier, runs } = this.storage.readSupplierAutomation(this.supplier(supplierId), 20)
    return { supplier: this.withConnection(supplier), runs }
  }

  readonly readSupplierRunHistory = async (id: PegolottiSupplierId, limit = 20) =>
    this.storage.runHistory(this.supplier(id).id, limit)
  readonly readSupplierRun = async (id: PegolottiSupplierId, runId: string) =>
    this.storage.run(this.supplier(id).id, runId)

  readonly priceHistory = async (supplierId: PegolottiSupplierId, reference: string) =>
    this.prices.history(this.supplier(supplierId).id, reference)

  readonly searchCatalogue = async (id: PegolottiSupplierId, query: string, limit = 10) =>
    this.storage.searchCatalogue(id, query, limit)

  async setMonitoring(id: PegolottiSupplierId, enabled: boolean): Promise<PegolottiSnapshot> {
    this.connections.setLegacyMonitoring(
      this.supplier(id),
      enabled,
      this.migratedSchedules.has(id) || this.nativeSchedules.has(id)
    )
    this.monitor.reschedule()
    return this.snapshot()
  }

  readonly invoicePath = async (id: string): Promise<string> =>
    publishSupplierInvoice(this.root, this.storage.invoice(id))

  readonly readInvoicePdf = (id: string): string => encodeSupplierPdf(this.storage.invoice(id).pdf)

  readonly supplierInvoiceDocument = (supplierId: PegolottiSupplierId, id: string): Uint8Array =>
    this.storage.invoice(id, supplierId).pdf

  readonly supplierInvoiceAnalysis = (supplierId: PegolottiLiveSupplierId, id: string) =>
    this.storage.invoiceAnalysis(supplierId, id)

  readonly supplierInvoiceAnalysisProgress = (supplierId: PegolottiLiveSupplierId) =>
    this.storage.invoiceAnalysisProgress(supplierId)

  readonly invoiceAnalysisActivity = () => this.invoiceWorkflow.analysis.readActivity()

  readonly supplierMobileOverview = (
    supplierId: PegolottiLiveSupplierId,
    offsets: { priceOffset: number; invoiceOffset: number }
  ) => ({
    ...this.storage.supplierMobileOverview(supplierId, offsets),
    connectionStatus: this.connections.read(supplierId).connectionStatus
  })

  private supplier(id: PegolottiSupplierId): SupplierAdapter {
    const supplier = this.suppliers.find((candidate) => candidate.id === id)
    if (!supplier) {
      throw new Error('Fournisseur introuvable.')
    }
    return supplier
  }

  private withConnection(supplier: PegolottiSupplier): PegolottiSupplier {
    const schedule = this.nativeSchedules.get(supplier.id)?.()
    const connected = this.connections.withState(supplier, this.supplier(supplier.id), schedule)
    const portalBusy = this.portalBusy(supplier.id)
    return portalBusy ? { ...connected, portalBusy } : connected
  }

  private portalBusy(id: PegolottiSupplierId): PegolottiSupplierPortalBusy | undefined {
    const collection = this.collections.activeWork(id)
    if (collection) {
      return { kind: collection.kind }
    }
    if (isPegolottiLiveSupplierId(id) && this.commerce.isBusy(id)) {
      if (this.commerce.catalogueRunning(id)) {
        const { inspectedCount, expectedCount, progressUnit } =
          this.commerce.catalogueImportActivity(id)
        return {
          kind: 'catalogue',
          progress: { count: inspectedCount, total: expectedCount, unit: progressUnit }
        }
      }
      return { kind: this.commerce.promotions?.isRunning(id) ? 'promotions' : 'cart' }
    }
    return this.connections.isChecking(id) ? { kind: 'connection' } : undefined
  }
}
