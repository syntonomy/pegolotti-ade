import { setTimeout as delay } from 'node:timers/promises'
import {
  isPegolottiLiveSupplierId,
  type PegolottiSupplierId,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type { PegolottiLogReporter } from './pegolotti-logs'
import type { SupplierInvoiceCadencePolicy } from './supplier-invoice-download-cadence'
import { supplierInvoiceInlineWaitMs } from './supplier-invoice-download-policy'
import type { SupplierInvoiceDownloadCadenceStore } from './supplier-invoice-download-cadence-store'
import type {
  AsyncDatabaseMethods,
  AwaitableDatabaseMethods
} from './database-worker/pegolotti-database-protocol'
import { policyFor } from './supplier-invoice-download-policy'

export type SupplierPdfDownload = (
  request: () => Promise<Response>,
  documentId?: string
) => Promise<Response | null>

export class SupplierInvoiceDownloads {
  readonly read: CadenceStore['read']
  readonly set: CadenceStore['set']
  readonly deferredFiles: CadenceStore['deferredFiles']
  readonly deferredDueAt: CadenceStore['deferredDueAt']

  constructor(private readonly cadence: CadenceStore) {
    this.read = cadence.read.bind(cadence)
    this.set = cadence.set.bind(cadence)
    this.deferredFiles = cadence.deferredFiles.bind(cadence)
    this.deferredDueAt = cadence.deferredDueAt.bind(cadence)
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
      if (wait <= supplierInvoiceInlineWaitMs) {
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
      if (response.status === 429 || response.status === 503) {
        report?.({
          code: 'temporary-unavailable',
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
