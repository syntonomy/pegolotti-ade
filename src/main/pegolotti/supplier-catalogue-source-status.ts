import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

import {
  supplierCatalogueSourceUrl,
  type SupplierCatalogueSourceStatus
} from './supplier-catalogue-source-evidence'

const day = 24 * 60 * 60 * 1000

export function initializeSupplierCatalogueSourceStatus(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierCatalogueUnavailableSources (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      accountKey TEXT NOT NULL,
      sourceUrl TEXT NOT NULL,
      status INTEGER NOT NULL CHECK (status IN (404, 410)),
      observedAt INTEGER NOT NULL,
      checkAfter INTEGER NOT NULL,
      proofVersion INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (supplierId, accountKey, sourceUrl)
    );
  `)
  const columns = db.prepare('PRAGMA table_info(supplierCatalogueUnavailableSources)').all()
  if (!columns.some(({ name }) => name === 'proofVersion')) {
    db.exec(
      'ALTER TABLE supplierCatalogueUnavailableSources ADD COLUMN proofVersion INTEGER NOT NULL DEFAULT 0'
    )
  }
}

export function supplierCatalogueSourceStatus(
  withDatabase: <T>(work: (db: Database) => T) => T,
  supplierId: PegolottiSupplierId,
  accountKey: string
): SupplierCatalogueSourceStatus {
  return {
    check(value) {
      const url = supplierCatalogueSourceUrl(value)
      if (!url || url !== value) {
        return 'first'
      }
      return withDatabase((db) => {
        const row = db
          .prepare(`
            SELECT checkAfter, proofVersion FROM supplierCatalogueUnavailableSources
            WHERE supplierId = ? AND accountKey = ? AND sourceUrl = ?
          `)
          .get(supplierId, accountKey, url)
        return !row
          ? 'first'
          : row.proofVersion !== 1 || Number(row.checkAfter) <= Date.now()
            ? 'retry'
            : 'wait'
      })
    },
    unavailable(proof) {
      const { sourceUrl, status } = proof
      const url = supplierCatalogueSourceUrl(sourceUrl)
      if (!url || url !== sourceUrl || proof.accountKey !== accountKey) {
        return
      }
      const now = Date.now()
      withDatabase((db) => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const saved = db
            .prepare(`
            INSERT INTO supplierCatalogueUnavailableSources
              (supplierId, accountKey, sourceUrl, status, observedAt, checkAfter, proofVersion)
            SELECT ?, ?, ?, ?, ?, ?, 1
            WHERE EXISTS (SELECT 1 FROM supplierAccounts WHERE supplierId = ? AND accountKey = ?)
            ON CONFLICT(supplierId, accountKey, sourceUrl) DO UPDATE SET
              status = excluded.status, observedAt = excluded.observedAt,
              checkAfter = excluded.checkAfter, proofVersion = excluded.proofVersion
          `)
            .run(
              supplierId,
              accountKey,
              url,
              status,
              now,
              now + (status === 410 ? 7 : 1) * day,
              supplierId,
              accountKey
            )
          if (Number(saved.changes) > 0) {
            db.prepare(`
              UPDATE supplierCatalogueProducts SET document = json_set(document, '$.availability', 'unavailable')
              WHERE supplierId = ? AND json_extract(document, '$.sourceUrl') = ?
            `).run(supplierId, url)
          }
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      })
    },
    available(value) {
      const url = supplierCatalogueSourceUrl(value)
      if (!url || url !== value) {
        return
      }
      withDatabase((db) =>
        db
          .prepare(`
            DELETE FROM supplierCatalogueUnavailableSources
            WHERE supplierId = ? AND accountKey = ? AND sourceUrl = ?
          `)
          .run(supplierId, accountKey, url)
      )
    }
  }
}

export {
  supplierCatalogueSourceUrl,
  readVerifiedCatalogueSourceAbsence
} from './supplier-catalogue-source-evidence'
export type {
  SupplierCatalogueSourceStatus,
  VerifiedCatalogueSourceAbsence
} from './supplier-catalogue-source-evidence'
