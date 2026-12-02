import { setTimeout as delay } from 'node:timers/promises'
import {
  isPegolottiConnectorId,
  isPegolottiLiveSupplierId,
  type PegolottiInvoiceCadenceSettings,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'
import type Database from '../sqlite/sync-database'
import type { PegolottiLogReporter } from './pegolotti-logs'
import {
  finishSupplierInvoiceDownload,
  readSupplierInvoiceBackfillCadence,
  readSupplierInvoiceCadence,
  reserveSupplierInvoiceDownload,
  setSupplierInvoiceCadence,
  type SupplierInvoiceCadencePolicy
} from './supplier-invoice-download-cadence'

const declarativeCadence = {
  intervalSeconds: 120,
  minimumIntervalSeconds: 60,
  maxPerHour: 4,
  maximumPerHour: 4
}

const metroBackfillHourlyLimits: Record<MetroBackfillInterval, number> = {
  18: 200,
  12: 300,
  8: 450,
  6: 600
}

function metroBackfillCadence(intervalSeconds: MetroBackfillInterval) {
  const maxPerHour = metroBackfillHourlyLimits[intervalSeconds]
  if (!maxPerHour) {
    throw new Error('Cadence de rattrapage METRO inconnue.')
  }
  return {
    intervalSeconds,
    minimumIntervalSeconds: intervalSeconds,
    maxPerHour,
    maximumPerHour: maxPerHour,
    temporaryBackfill: true
  } as const
}

function policyFor(id: PegolottiLiveSupplierId) {
  return isPegolottiConnectorId(id) ? declarativeCadence : null
}

export type SupplierPdfDownload = (
  request: () => Promise<Response>,
  documentId?: string
) => Promise<Response | null>

const unavailableFileRetryMs = 7 * 24 * 60 * 60 * 1_000

export class SupplierInvoiceDownloads {
  constructor(private readonly withDatabase: <T>(operation: (db: Database) => T) => T) {}

  read(supplierId: PegolottiLiveSupplierId) {
    const policy = policyFor(supplierId)
    return policy && this.withDatabase((db) => readSupplierInvoiceCadence(db, supplierId, policy))
  }

  readMetroBackfill(intervalSeconds: MetroBackfillInterval = 18) {
    const policy = metroBackfillCadence(intervalSeconds)
    return this.withDatabase((db) => readSupplierInvoiceBackfillCadence(db, policy))
  }

  set(supplierId: PegolottiLiveSupplierId, settings: PegolottiInvoiceCadenceSettings) {
    const policy = policyFor(supplierId)
    if (!policy) {
      throw new Error('Ce fournisseur utilise l’import manuel des factures.')
    }
    return this.withDatabase((db) => setSupplierInvoiceCadence(db, supplierId, policy, settings))
  }

  deferredFiles(supplierId: PegolottiLiveSupplierId): ReadonlySet<string> {
    return this.withDatabase(
      (db) =>
        new Set(
          db
            .prepare(
              'SELECT documentId FROM supplierInvoiceUnavailableFiles WHERE supplierId = ? AND retryAt > ?'
            )
            .all(supplierId, Date.now())
            .map(({ documentId }) => String(documentId))
        )
    )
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
    const reserve = () =>
      this.withDatabase((db) => reserveSupplierInvoiceDownload(db, supplierId, policy))
    let permit = reserve()
    if (!permit.granted) {
      const wait = Date.parse(permit.retryAt) - Date.now()
      if (wait <= 4_000) {
        await delay(Math.max(0, wait))
        permit = reserve()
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
    try {
      response = await request()
      if (documentId && (response.status === 204 || response.status === 404)) {
        this.withDatabase((db) =>
          db
            .prepare(`
          INSERT INTO supplierInvoiceUnavailableFiles(supplierId, documentId, retryAt)
          VALUES (?, ?, ?) ON CONFLICT(supplierId, documentId) DO UPDATE SET retryAt = excluded.retryAt
        `)
            .run(supplierId, documentId, Date.now() + unavailableFileRetryMs)
        )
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
      this.withDatabase((db) =>
        finishSupplierInvoiceDownload(db, supplierId, policy, token, {
          status: response?.status,
          retryAfter: response?.headers.get('retry-after')
        })
      )
    }
  }
}
