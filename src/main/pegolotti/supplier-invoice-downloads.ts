import { setTimeout as delay } from 'node:timers/promises'
import {
  isPegolottiLiveSupplierId,
  type PegolottiSupplierId,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'
import type { PegolottiLogReporter } from './pegolotti-logs'
import type { SupplierInvoiceCadencePolicy } from './supplier-invoice-download-cadence'
import type { SupplierInvoiceDownloadCadenceStore } from './supplier-invoice-download-cadence-store'
import type {
  AsyncDatabaseMethods,
  AwaitableDatabaseMethods
} from './database-worker/pegolotti-database-protocol'
import { policyFor, metroBackfillCadence } from './supplier-invoice-download-policy'

export type SupplierPdfDownload = (
  request: () => Promise<Response>,
  documentId?: string
) => Promise<Response | null>

export class SupplierInvoiceDownloads {
  readonly read: CadenceStore['read']
  readonly readMetroBackfill: CadenceStore['readMetroBackfill']
  readonly set: CadenceStore['set']
  readonly deferredFiles: CadenceStore['deferredFiles']

  constructor(private readonly cadence: CadenceStore) {
    this.read = cadence.read.bind(cadence)
    this.readMetroBackfill = cadence.readMetroBackfill.bind(cadence)
    this.set = cadence.set.bind(cadence)
    this.deferredFiles = cadence.deferredFiles.bind(cadence)
  }

  async download(
    supplierId: PegolottiSupplierId,
    request: () => Promise<Response>,
    report?: PegolottiLogReporter,
    documentId?: string
  ): Promise<Response | null> {
    if (!isPegolottiLiveSupplierId(supplierId)) {
      throw new Error('Ce fournisseur ne télécharge pas de factures.')
    }
    const policy = policyFor(supplierId)
    if (!policy) {
      throw new Error('La cadence de téléchargement du fournisseur reste à configurer.')
    }
    return this.downloadWithPolicy(supplierId, policy, request, report, documentId)
  }

  downloadMetroBackfill(
    request: () => Promise<Response>,
    report?: PegolottiLogReporter,
    documentId?: string,
    intervalSeconds: MetroBackfillInterval = 18
  ): Promise<Response | null> {
    return this.downloadWithPolicy(
      'metro',
      metroBackfillCadence(intervalSeconds),
      request,
      report,
      documentId
    )
  }

  private async downloadWithPolicy(
    supplierId: PegolottiLiveSupplierId,
    policy: SupplierInvoiceCadencePolicy,
    request: () => Promise<Response>,
    report?: PegolottiLogReporter,
    documentId?: string
  ): Promise<Response | null> {
    const reserve = () => this.cadence.reserve(supplierId, policy)
    let permit = await reserve()
    if (!permit.granted) {
      const wait = Date.parse(permit.retryAt) - Date.now()
      if (wait <= 4_000) {
        await delay(Math.max(0, wait))
        permit = await reserve()
      }
    }
    if (!permit.granted) {
      report?.({
        code: 'download-deferred',
        operation: 'invoice-download',
        supplierId,
        retryAt: permit.retryAt
      })
      return null
    }
    const token = permit.token
    let response: Response | undefined
    const startedAt = new Date().toISOString()
    try {
      response = await request()
      if (response.ok) {
        report?.({ succeeded: ['invoice-download'], supplierId, startedAt })
      }
      if (documentId && (response.status === 204 || response.status === 404)) {
        await this.cadence.recordUnavailable(supplierId, documentId)
      }
      const backfillRefused = policy.temporaryBackfill && response.status === 403
      if (backfillRefused || response.status === 429 || response.status === 503) {
        report?.({
          code: backfillRefused ? 'portal-access-denied' : 'temporary-unavailable',
          operation: 'invoice-download',
          supplierId,
          httpStatus: response.status
        })
      }
      return response
    } finally {
      await this.cadence.finish(supplierId, policy, token, {
        status: response?.status,
        retryAfter: response?.headers.get('retry-after')
      })
    }
  }
}

type CadenceStore = AwaitableDatabaseMethods<
  AsyncDatabaseMethods<
    SupplierInvoiceDownloadCadenceStore,
    keyof SupplierInvoiceDownloadCadenceStore
  >
>
