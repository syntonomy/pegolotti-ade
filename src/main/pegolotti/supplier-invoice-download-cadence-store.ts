import type {
  PegolottiInvoiceCadenceSettings,
  PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import {
  beginSupplierPortalPass,
  deferredSupplierPassesDue,
  endSupplierPortalPass,
  readSupplierInvoiceCadence,
  readSupplierPortalWait,
  recordSupplierPortalWait,
  setSupplierInvoiceCadence,
  type SupplierPassOperation
} from './supplier-invoice-download-cadence'
import { policyFor } from './supplier-invoice-download-policy'

const unavailableFileRetryMs = 7 * 24 * 60 * 60 * 1_000

export class SupplierInvoiceDownloadCadenceStore {
  constructor(private readonly withDatabase: <T>(operation: (db: Database) => T) => T) {}

  read(supplierId: PegolottiLiveSupplierId) {
    const policy = policyFor(supplierId)
    return policy && this.withDatabase((db) => readSupplierInvoiceCadence(db, supplierId, policy))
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

  beginPass(supplierId: PegolottiLiveSupplierId, operation: SupplierPassOperation): string | null {
    return this.withDatabase((db) => beginSupplierPortalPass(db, supplierId, operation))
  }

  endPass(supplierId: PegolottiLiveSupplierId, retryAt: string | null): void {
    this.withDatabase((db) => endSupplierPortalPass(db, supplierId, retryAt))
  }

  deferredPasses() {
    return this.withDatabase(deferredSupplierPassesDue)
  }

  portalWait(supplierId: PegolottiLiveSupplierId, background: boolean): number | null {
    return this.withDatabase((db) => readSupplierPortalWait(db, supplierId, background))
  }

  recordPortalWait(supplierId: PegolottiLiveSupplierId, until: number): void {
    this.withDatabase((db) => recordSupplierPortalWait(db, supplierId, until))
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
