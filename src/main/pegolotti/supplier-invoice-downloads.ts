import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiLogReporter } from './pegolotti-logs'
import type { SupplierInvoiceDownloadCadenceStore } from './supplier-invoice-download-cadence-store'
import type {
  AsyncDatabaseMethods,
  AwaitableDatabaseMethods
} from './database-worker/pegolotti-database-protocol'
import {
  withSupplierPortalDocumentRead,
  type SupplierPortalWaitStore
} from './supplier-portal-pass'

// Null only when a bounded proof deliberately leaves the remaining PDFs unread.
export type SupplierPdfDownload = (
  request: () => Promise<Response>,
  documentId?: string
) => Promise<Response | null>

export class SupplierInvoiceDownloads {
  readonly read: CadenceStore['read']
  readonly set: CadenceStore['set']
  readonly deferredFiles: CadenceStore['deferredFiles']
  readonly beginPass: CadenceStore['beginPass']
  readonly endPass: CadenceStore['endPass']

  constructor(private readonly cadence: CadenceStore) {
    this.read = cadence.read.bind(cadence)
    this.set = cadence.set.bind(cadence)
    this.deferredFiles = cadence.deferredFiles.bind(cadence)
    this.beginPass = cadence.beginPass.bind(cadence)
    this.endPass = cadence.endPass.bind(cadence)
  }

  // Background reads also wait for a paused pass's resume date; owner actions only for the portal's own wait.
  readonly portalWaits = (
    supplierId: PegolottiLiveSupplierId,
    background: boolean
  ): SupplierPortalWaitStore => ({
    read: () => this.cadence.portalWait(supplierId, background),
    record: (until) => this.cadence.recordPortalWait(supplierId, until)
  })

  // Null when the markers are unreadable, so the other deadlines still run and this read is retried.
  async deferredPasses(): Promise<Awaited<ReturnType<CadenceStore['deferredPasses']>> | null> {
    try {
      return await this.cadence.deferredPasses()
    } catch (error) {
      console.warn('[Pegolotti] Supplier resume markers unavailable', error)
      return null
    }
  }

  // Every PDF of the pass is read now, spaced by the owner's delay and slowed by portal pushback.
  async download(
    supplierId: PegolottiSupplierId,
    request: () => Promise<Response>,
    report?: PegolottiLogReporter,
    documentId?: string
  ): Promise<Response> {
    if (!isPegolottiLiveSupplierId(supplierId)) {
      throw new Error('Ce fournisseur ne télécharge pas de factures.')
    }
    const cadence = await this.cadence.read(supplierId)
    if (!cadence) {
      throw new Error('La cadence de téléchargement du fournisseur reste à configurer.')
    }
    const startedAt = new Date().toISOString()
    const response = await withSupplierPortalDocumentRead(cadence.intervalSeconds * 1_000, request)
    if (response.ok) {
      report?.({ succeeded: ['invoice-download'], supplierId, startedAt })
    }
    if (documentId && (response.status === 204 || response.status === 404)) {
      await this.cadence.recordUnavailable(supplierId, documentId)
    }
    if (response.status === 429 || response.status === 503) {
      report?.({
        code: 'temporary-unavailable',
        operation: 'invoice-download',
        supplierId,
        httpStatus: response.status
      })
    }
    return response
  }
}

type CadenceStore = AwaitableDatabaseMethods<
  AsyncDatabaseMethods<
    SupplierInvoiceDownloadCadenceStore,
    keyof SupplierInvoiceDownloadCadenceStore
  >
>
