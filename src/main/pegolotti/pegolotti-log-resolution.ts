import {
  PEGOLOTTI_LOG_OPERATIONS,
  type PegolottiLog,
  type PegolottiLogSuccess
} from '../../shared/pegolotti-logs'
import type Database from '../sqlite/sync-database'
import { readPegolottiLog } from './pegolotti-log-row'
import type { ConnectorCatalogueImportDelivery } from './connector-catalogue-import-delivery'

/** Closes the episodes a later success proves over; owner requests stay until their own proof. */
export function resolvePegolottiLogEpisodes(
  db: Database,
  { succeeded, supplierId = '', startedAt, invoiceId, retired, codes }: PegolottiLogSuccess,
  connectorDelivery?: ConnectorCatalogueImportDelivery
): PegolottiLog[] {
  const operations = succeeded.filter((operation) => PEGOLOTTI_LOG_OPERATIONS.includes(operation))
  if ((!operations.length && !retired) || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(startedAt)) {
    return []
  }
  // A verified session also ends the sign-in requests a collection or document read raised.
  const signedIn = operations.includes('connection') ? 1 : 0
  // A connector review's proof: a complete catalogue import read by a delivery activated after it.
  const superseding = operations.includes('catalogue') ? connectorDelivery : undefined
  return db
    .prepare(`
      UPDATE pegolottiLogs SET resolvedAt = ?
      WHERE resolvedAt IS NULL AND supplierId = ? AND lastAt < ?
        AND (? IS NULL OR code IN (SELECT value FROM json_each(?))) AND (? OR (
        connectorReview IS NULL AND code <> 'product-unavailable' AND (
          (operation IN (${operations.map(() => '?').join(', ') || 'NULL'})
            AND (code <> 'invoice-unreadable' OR lastInvoiceId = ?))
          OR (? AND code IN ('login-required', 'portal-access-denied')
            AND operation <> 'invoice-download')
        )
      ) OR (
        ? IS NOT NULL AND connectorReview IS NOT NULL AND operation = 'catalogue'
          AND json_extract(connectorReview, '$.replacesDispatchId') <> ? AND lastAt < ?
      ))
      RETURNING *
    `)
    .all(
      new Date().toISOString(),
      supplierId,
      startedAt,
      codes ? JSON.stringify(codes) : null,
      codes ? JSON.stringify(codes) : null,
      retired ? 1 : 0,
      ...operations,
      invoiceId ?? null,
      signedIn,
      superseding?.dispatchId ?? null,
      superseding?.dispatchId ?? null,
      superseding?.activatedAt ?? null
    )
    .map(readPegolottiLog)
}
