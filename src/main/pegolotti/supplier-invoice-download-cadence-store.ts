import type {
  PegolottiInvoiceCadenceSettings,
  PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'
import type Database from '../sqlite/sync-database'
import {
  finishSupplierInvoiceDownload,
  readSupplierInvoiceBackfillCadence,
  readSupplierInvoiceCadence,
  reserveSupplierInvoiceDownload,
  setSupplierInvoiceCadence,
  type SupplierInvoiceCadencePolicy,
  type SupplierInvoiceDownloadOutcome
} from './supplier-invoice-download-cadence'
import { policyFor, metroBackfillCadence } from './supplier-invoice-download-policy'

const unavailableFileRetryMs = 7 * 24 * 60 * 60 * 1_000

export class SupplierInvoiceDownloadCadenceStore {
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

  reserve(supplierId: PegolottiLiveSupplierId, policy: SupplierInvoiceCadencePolicy) {
    return this.withDatabase((db) => reserveSupplierInvoiceDownload(db, supplierId, policy))
  }

  finish(
    supplierId: PegolottiLiveSupplierId,
    policy: SupplierInvoiceCadencePolicy,
    token: string,
    outcome: SupplierInvoiceDownloadOutcome
  ): void {
    this.withDatabase((db) => finishSupplierInvoiceDownload(db, supplierId, policy, token, outcome))
  }

  recordUnavailable(supplierId: PegolottiLiveSupplierId, documentId: string): void {
    this.withDatabase((db) =>
      db
        .prepare(`
      INSERT INTO supplierInvoiceUnavailableFiles(supplierId, documentId, retryAt)
      VALUES (?, ?, ?) ON CONFLICT(supplierId, documentId) DO UPDATE SET retryAt = excluded.retryAt
    `)
        .run(supplierId, documentId, Date.now() + unavailableFileRetryMs)
    )
  }
}
