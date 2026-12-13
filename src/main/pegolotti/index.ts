import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSnapshot,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiPortalSupplierId } from '../../shared/pegolotti-portal-preview'
import type { PegolottiInvoiceAnalysisActivity } from '../../shared/pegolotti-invoice-analysis-activity'
import type { PegolottiCommercialRecordModuleId } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiSupplierRecordsScope } from '../../shared/pegolotti-supplier-records'
import { supplierAdapterDirectory, type SupplierAdapter } from './supplier-adapter'
import type { SupplierConnections, SupplierReconnection } from './supplier-connection'
import type { SupplierOnboarding } from './supplier-onboarding'
import { SupplierStorage } from './database-worker/supplier-storage-client'
import type { SupplierCollectionLifecycle } from './supplier-collection-lifecycle'
import { supplierInvoiceWorkflow } from './supplier-invoice-review'
import type { SupplierCommerce } from './supplier-commerce'
import type { PegolottiLogReporter } from './pegolotti-logs'

import {
  createSupplierServiceRuntime,
  type SupplierServiceRuntime,
  type SupplierDeadline
} from './supplier-service-runtime'
import { SupplierBusinessRecords } from './supplier-business-records'
import { SupplierServiceLifecycle } from './supplier-service-lifecycle'
import { projectSupplierConnection, readSupplierPortalBusy } from './supplier-record-projection'

export class PegolottiService extends SupplierBusinessRecords {
  private readonly lifecycle: SupplierServiceLifecycle
  get ready(): Promise<void> {
    return this.lifecycle.ready
  }
  private readonly suppliers: SupplierAdapter[]
  private readonly collections: SupplierCollectionLifecycle
  private readonly connections: SupplierConnections
  private readonly onboarding: SupplierOnboarding
  readonly commerce: SupplierCommerce
  readonly invoiceWorkflow: ReturnType<typeof supplierInvoiceWorkflow>
  readonly importManualInvoices: SupplierStorage['importManualInvoices']
  readonly metroInvoiceBackfill: SupplierCollectionLifecycle['metroInvoiceBackfill']
  readonly runSupplierCollection: SupplierCollectionLifecycle['run']
  readonly resumeSupplierDocuments: SupplierCollectionLifecycle['resumeDocuments']
  readonly supplierReconnection: SupplierReconnection
  private readonly runtime: SupplierServiceRuntime

  constructor(
    root: string,
    suppliers: readonly SupplierAdapter[] = [],
    onSupplierChange?: (supplierId: PegolottiSupplierId) => void,
    report?: PegolottiLogReporter,
    onSupplierConnected?: (supplierId: PegolottiSupplierId) => Promise<void>,
    onInvoiceAnalysisActivity?: (activity: PegolottiInvoiceAnalysisActivity | null) => void,
    readonly prepareCommercialAccess?: (
      id: PegolottiCommercialRecordModuleId
    ) => Promise<() => boolean>,
    assertStorageAuthority?: () => void
  ) {
    super(new SupplierStorage(root, suppliers, report, onSupplierChange, assertStorageAuthority))
    this.suppliers = [...suppliers]
    this.invoiceWorkflow = supplierInvoiceWorkflow(
      this.storage,
      (id) => (this.lifecycle.stopped ? undefined : this.supplier(id)),
      { onSupplierChange, report, onInvoiceAnalysisActivity }
    )
    this.importManualInvoices = this.invoiceWorkflow.analysis.importManualInvoices.bind(
      this.invoiceWorkflow.analysis
    )
    const runtime = createSupplierServiceRuntime({
      storage: this.storage,
      suppliers: this.suppliers,
      supplier: (id) => this.supplier(id),
      isStopped: () => this.lifecycle.stopped,
      snapshot: () => this.snapshot(),
      invoiceWorkflow: this.invoiceWorkflow,
      onSupplierChange,
      onSupplierConnected,
      report
    })
    this.connections = this.supplierReconnection = runtime.connections
    this.commerce = runtime.commerce
    this.collections = runtime.collections
    this.onboarding = runtime.onboarding
    this.runtime = runtime
    this.registerSupplier = runtime.adapters.registerSupplier
    this.canReplaceSupplier = runtime.adapters.canReplaceSupplier
    this.canArchiveSupplier = runtime.adapters.canArchiveSupplier
    this.archiveSupplier = runtime.adapters.archiveSupplier
    this.replaceSupplier = runtime.adapters.replaceSupplier
    this.lifecycle = new SupplierServiceLifecycle({
      runtime,
      suppliers: this.suppliers,
      analysis: this.invoiceWorkflow.analysis,
      dispose: () => this.storage.dispose()
    })
    this.runSupplierCollection = this.collections.run
    this.resumeSupplierDocuments = this.collections.resumeDocuments
    this.metroInvoiceBackfill = this.collections.metroInvoiceBackfill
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
      if (this.lifecycle.stopped || this.supplier(id) !== supplier || supplier.connectorArchived) {
        throw new Error('Le connecteur a changé. Rouvre le portail fournisseur.')
      }
    })
  }

  readonly registerSupplier: SupplierServiceRuntime['adapters']['registerSupplier']
  readonly canReplaceSupplier: SupplierServiceRuntime['adapters']['canReplaceSupplier']
  readonly canArchiveSupplier: SupplierServiceRuntime['adapters']['canArchiveSupplier']
  readonly archiveSupplier: SupplierServiceRuntime['adapters']['archiveSupplier']
  readonly replaceSupplier: SupplierServiceRuntime['adapters']['replaceSupplier']

  start(): Promise<void> {
    return this.lifecycle.start()
  }

  async useNativeSupplierScheduling(
    id: PegolottiSupplierId,
    readSchedule: () => SupplierDeadline
  ): Promise<void> {
    this.runtime.nativeSchedules.set(id, readSchedule)
    await this.runtime.monitor.schedule()
  }

  readonly recoverInterruptedCollections = () => this.runtime.monitor.recover()

  readonly hasMigratedSupplierScheduler = (id: PegolottiSupplierId) =>
    this.runtime.migratedSchedules.has(id)

  readonly hasMigratedSupplierScheduleCadence = (id: PegolottiSupplierId) =>
    this.storage.usesDailyScheduleCadence(id)

  async markSupplierSchedulerMigrated(supplierId: PegolottiSupplierId): Promise<void> {
    await this.storage.markNativeScheduler(supplierId)
    this.runtime.migratedSchedules.add(supplierId)
  }

  pause(): void {
    this.lifecycle.pause()
  }

  stop(): void {
    this.lifecycle.stop()
  }

  async snapshot(): Promise<PegolottiSnapshot> {
    await this.ready
    const { suppliers, ...snapshot } = await this.storage.snapshot()
    return {
      ...snapshot,
      suppliers: await Promise.all(
        suppliers.map((supplier) =>
          projectSupplierConnection(supplier, this.supplier(supplier.id), this.runtime)
        )
      )
    }
  }

  async supplierRecords(view: PegolottiSupplierRecordsScope) {
    await this.ready
    const records = await this.storage.supplierRecords(view)
    return {
      ...records,
      suppliers: await Promise.all(
        records.suppliers.map((supplier) =>
          projectSupplierConnection(supplier, this.supplier(supplier.id), this.runtime)
        )
      )
    }
  }

  readonly reconstructedOrderId = (supplierId: PegolottiLiveSupplierId, invoiceId: string) =>
    this.storage.reconstructedOrderId(supplierId, invoiceId)

  readonly invoiceRecord = (supplierId: PegolottiLiveSupplierId, invoiceId: string) =>
    this.storage.invoiceRecord(supplierId, invoiceId)

  async restoreSupplierConnection(
    supplierId: PegolottiSupplierId,
    { refresh = false, verifiedAccountKey }: { refresh?: boolean; verifiedAccountKey?: string } = {}
  ): Promise<void> {
    const supplier = this.suppliers.find(({ id }) => id === supplierId)
    if (supplier) {
      await this.onboarding.initialize(supplier, true, refresh, verifiedAccountKey)
    }
  }

  async openSupplierCataloguePreview(id: PegolottiPortalSupplierId, signal: AbortSignal) {
    return this.onboarding.openPreview(this.supplier(id), signal)
  }

  async verifyConnectorPortalAccount(id: PegolottiLiveSupplierId): Promise<void> {
    await this.connections.verifyAttachedAccount(this.supplier(id))
  }

  async hasConnectedSupplierAccount(id: PegolottiLiveSupplierId, expectedAccountKey?: string) {
    return (
      (await this.connections.read(id)).connectionStatus === 'connected' &&
      (expectedAccountKey === undefined ||
        (await this.storage.boundAccount(id)) === expectedAccountKey)
    )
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

  invalidateSupplierBrowser(): void {
    for (const id of this.liveSupplierIds()) {
      this.commerce.onConnectorReplaced(id)
      this.connections.invalidate(id)
    }
  }

  async connect(id: PegolottiSupplierId): Promise<PegolottiSnapshot> {
    const supplier = this.supplier(id)
    if (!supplier.connect || !supplier.verifyAccount) {
      throw new Error('La connexion est indisponible pour ce fournisseur.')
    }
    if (await readSupplierPortalBusy(id, this.runtime)) {
      return this.snapshot()
    }
    const opening = this.connections.open(supplier, () => {
      void this.checkConnection(id).catch(() => {
        this.connections.set(id, 'failed', 'La vérification est indisponible. Réessayez.')
      })
    })
    await this.runtime.monitor.schedule()
    await opening
    await this.runtime.monitor.schedule()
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
      await this.runtime.monitor.schedule()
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
    const { supplier, runs } = await this.storage.readSupplierAutomation(
      this.supplier(supplierId),
      20
    )
    return {
      supplier: await projectSupplierConnection(supplier, this.supplier(supplier.id), this.runtime),
      runs
    }
  }

  readonly readSupplierRunHistory = async (id: PegolottiSupplierId, limit = 20) => {
    await this.ready
    return this.storage.runHistory(this.supplier(id).id, limit)
  }
  readonly readSupplierRun = async (id: PegolottiSupplierId, runId: string) =>
    this.storage.run(this.supplier(id).id, runId)

  readonly priceHistory = async (supplierId: PegolottiSupplierId, reference: string) =>
    this.prices.history(this.supplier(supplierId).id, reference)

  readonly searchCatalogue = async (id: PegolottiSupplierId, query: string, limit = 10) =>
    this.storage.searchCatalogue(id, query, limit)

  async setMonitoring(id: PegolottiSupplierId, enabled: boolean): Promise<PegolottiSnapshot> {
    await this.ready
    await this.connections.setLegacyMonitoring(
      this.supplier(id),
      enabled,
      this.runtime.migratedSchedules.has(id) || this.runtime.nativeSchedules.has(id)
    )
    await this.runtime.monitor.reschedule()
    return this.snapshot()
  }

  readonly invoiceAnalysisActivity = () => this.invoiceWorkflow.analysis.readActivity()

  readonly supplierMobileOverview = async (
    supplierId: PegolottiLiveSupplierId,
    offsets: { priceOffset: number; invoiceOffset: number }
  ) => ({
    ...(await this.storage.supplierMobileOverview(supplierId, offsets)),
    connectionStatus: (await this.connections.read(supplierId)).connectionStatus
  })

  private supplier(id: PegolottiSupplierId): SupplierAdapter {
    const supplier = this.suppliers.find((candidate) => candidate.id === id)
    if (!supplier) {
      throw new Error('Fournisseur introuvable.')
    }
    return supplier
  }
}
