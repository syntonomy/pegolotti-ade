import { PEGOLOTTI_LOG_CATEGORIES, type PegolottiLog } from '../../shared/pegolotti-logs'
import { pegolottiConnectorReviewProvenanceSchema } from '../../shared/pegolotti-connector-review'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { validateMetroInvoiceShape } from './metro-invoice-shape'

export function readPegolottiLog(row: SqliteRow): PegolottiLog {
  const code = row.code as PegolottiLog['code']
  const lastInvoiceId =
    typeof row.lastInvoiceId === 'string' && row.lastInvoiceId.length > 0
      ? row.lastInvoiceId
      : undefined
  let metroInvoiceShape: PegolottiLog['metroInvoiceShape']
  let connectorReview: PegolottiLog['connectorReview']
  if (typeof row.connectorReview === 'string' && row.connectorReview.length <= 48_000) {
    try {
      connectorReview = pegolottiConnectorReviewProvenanceSchema.safeParse(
        JSON.parse(row.connectorReview)
      ).data
    } catch {
      // Older or damaged feedback cannot become a connector instruction.
    }
  }
  if (
    row.supplierId === 'metro' &&
    row.operation === 'invoice-list' &&
    code === 'incompatible-response' &&
    typeof row.metroInvoiceShape === 'string' &&
    row.metroInvoiceShape.length <= 8192
  ) {
    try {
      metroInvoiceShape = validateMetroInvoiceShape(JSON.parse(row.metroInvoiceShape))
    } catch {
      // A damaged diagnostic must not make the incident unreadable.
    }
  }
  return {
    id: String(row.id),
    code,
    operation: row.operation as PegolottiLog['operation'],
    supplierId: (row.supplierId || null) as PegolottiLog['supplierId'],
    category: PEGOLOTTI_LOG_CATEGORIES[code],
    build: String(row.build),
    firstAt: String(row.firstAt),
    lastAt: String(row.lastAt),
    occurrences: Number(row.occurrences),
    runId: typeof row.runId === 'string' ? row.runId : null,
    httpStatus: typeof row.httpStatus === 'number' && row.httpStatus > 0 ? row.httpStatus : null,
    retryAt: typeof row.retryAt === 'string' ? row.retryAt : null,
    ...(typeof row.resolvedAt === 'string' && { resolvedAt: row.resolvedAt }),
    ...(lastInvoiceId && { lastInvoiceId }),
    ...(metroInvoiceShape && { metroInvoiceShape }),
    ...(connectorReview && { connectorReview })
  }
}
