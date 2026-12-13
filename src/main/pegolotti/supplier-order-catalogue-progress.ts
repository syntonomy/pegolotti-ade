import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  ProductOrderCaseListEntry,
  ProductOrderCaseListPage,
  ProductOrderCaseOrderScope
} from '../../shared/pegolotti-product-order-case-list'
import type { PegolottiProductOrderCaseProgress } from '../../shared/pegolotti-product-review-activity'
import type Database from '../sqlite/sync-database'
import { readReadySupplierOrderCatalogueChanges } from './supplier-order-catalogue-changes'

const caseProgressJoins = `
    FROM supplierOrderCatalogueCases AS entry
    LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = entry.supplierId
      AND result.caseId = entry.caseId AND result.evidenceRevision = entry.evidenceRevision
    LEFT JOIN supplierOrderCatalogueCaseDeliveries AS reserved ON reserved.supplierId = entry.supplierId
      AND reserved.caseId = entry.caseId AND reserved.evidenceRevision = entry.evidenceRevision
      AND reserved.botId = ?
    LEFT JOIN supplierOrderCatalogueIncompleteReviews AS incomplete ON incomplete.operationId = reserved.operationId
    LEFT JOIN supplierOrderCatalogueCaseRetries AS retry ON retry.previousOperationId = reserved.operationId`

const incompleteReason = `CASE WHEN retry.operationId IS NULL THEN incomplete.reason ELSE retry.incompleteReason END`
const incompleteCase = `result.caseId IS NULL AND (${incompleteReason}) IS NOT NULL`
const incompleteSince = `CASE WHEN retry.operationId IS NULL THEN incomplete.recordedAt ELSE retry.incompleteAt END`
// Past this, a case left without a conclusion is shown as waiting rather than in progress.
const ORDER_CATALOGUE_CASE_WAIT_MS = 24 * 60 * 60 * 1000

function caseCandidates(value: unknown): NonNullable<ProductOrderCaseListEntry['candidates']> {
  if (typeof value !== 'string') {
    return []
  }
  const list: unknown = JSON.parse(value)
  return Array.isArray(list)
    ? list.flatMap(({ productId, name, reference }) =>
        typeof productId === 'string'
          ? [
              {
                productId,
                name: typeof name === 'string' ? name : null,
                reference: typeof reference === 'string' ? reference : null
              }
            ]
          : []
      )
    : []
}

export function supplierOrderCatalogueReviewReader(
  readSnapshot: <T>(read: (db: Database) => T) => T,
  acceptsSupplier: (id: PegolottiLiveSupplierId) => boolean
) {
  const scope = (suppliers: readonly PegolottiLiveSupplierId[]) => [
    ...new Set(suppliers.filter(acceptsSupplier))
  ]
  return {
    progress: (botId: string, suppliers: readonly PegolottiLiveSupplierId[]) =>
      readSnapshot((db) => readSupplierOrderCatalogueProgress(db, scope(suppliers), botId)),
    incomplete: (
      botId: string,
      suppliers: readonly PegolottiLiveSupplierId[],
      after?: string,
      order?: ProductOrderCaseOrderScope
    ) =>
      readSnapshot((db) =>
        readIncompleteSupplierOrderCatalogueCases(db, scope(suppliers), botId, after, order)
      )
  }
}

function readSupplierOrderCatalogueProgress(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  botId: string
): PegolottiProductOrderCaseProgress {
  const parameters = suppliers.map(() => '?').join(', ')
  const orders = db
    .prepare(`SELECT count(*) AS waiting,
    count(*) FILTER (WHERE catalogue.status IN ('complete', 'partial')) AS ready
    FROM supplierOrderCatalogueChanges AS pending
    JOIN supplierOrders AS orders ON orders.supplierId = pending.supplierId AND orders.id = pending.orderId
    LEFT JOIN supplierCatalogueImports AS catalogue ON catalogue.supplierId = pending.supplierId
    WHERE orders.detailsStatus = 'available' AND pending.supplierId IN (${parameters})`)
    .get(...suppliers)
  const checked = db
    .prepare(`SELECT count(*) AS total FROM supplierOrders AS orders
    WHERE orders.detailsStatus = 'available' AND orders.supplierId IN (${parameters})
    AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueChanges AS pending
      WHERE pending.supplierId = orders.supplierId AND pending.orderId = orders.id)`)
    .get(...suppliers)
  const cases = db
    .prepare(`SELECT count(*) AS discovered,
    count(*) FILTER (WHERE result.caseId IS NOT NULL) AS concluded,
    count(*) FILTER (WHERE result.caseId IS NULL
      AND coalesce(json_array_length(entry.evidenceJson, '$.storeCandidates'), 0) > 0
      AND NOT EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys purchase
        WHERE purchase.identity = json_extract(entry.evidenceJson, '$.purchaseIdentity')
          AND purchase.supplierId = entry.supplierId)) AS storeProductsToResolve,
    count(*) FILTER (WHERE ${incompleteCase}) AS incomplete,
    count(*) FILTER (WHERE ${incompleteCase} AND (${incompleteSince}) < ?) AS waitingOverADay,
    count(*) FILTER (WHERE result.caseId IS NULL AND reserved.operationId IS NOT NULL AND
      CASE WHEN retry.operationId IS NULL THEN incomplete.operationId IS NULL ELSE retry.incompleteReason IS NULL END) AS assigned,
    count(*) FILTER (WHERE result.caseId IS NULL AND retry.operationId IS NOT NULL AND retry.incompleteReason IS NULL) AS retrying
    ${caseProgressJoins}
    WHERE entry.current = 1 AND entry.supplierId IN (${parameters})`)
    .get(new Date(Date.now() - ORDER_CATALOGUE_CASE_WAIT_MS).toISOString(), botId, ...suppliers)
  const availableOrder = db.prepare(
    "SELECT 1 FROM supplierOrders WHERE supplierId = ? AND id = ? AND detailsStatus = 'available'"
  )
  const ready = readReadySupplierOrderCatalogueChanges(
    db,
    suppliers,
    Number.MAX_SAFE_INTEGER
  ).filter(({ supplierId, orderId }) => availableOrder.get(supplierId, orderId)).length
  const retrying = Number(cases?.retrying ?? 0)
  const waitingOverADay = Number(cases?.waitingOverADay ?? 0)
  return {
    botId,
    ordersExamined: Number(checked?.total ?? 0),
    ordersToCheck: ready,
    ordersWaitingForCatalogue: Number(orders?.waiting ?? 0) - ready,
    discovered: Number(cases?.discovered ?? 0),
    assigned: Number(cases?.assigned ?? 0),
    ...(retrying > 0 && { retrying }),
    concluded: Number(cases?.concluded ?? 0),
    incomplete: Number(cases?.incomplete ?? 0),
    ...(waitingOverADay > 0 && { waitingOverADay }),
    storeProductsToResolve: Number(cases?.storeProductsToResolve ?? 0)
  }
}

function readIncompleteSupplierOrderCatalogueCases(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  botId: string,
  after = '',
  order?: ProductOrderCaseOrderScope
): ProductOrderCaseListPage {
  if (order) {
    suppliers = suppliers.filter((supplier) => supplier === order.supplierId)
  }
  if (suppliers.length === 0) {
    return { botId, entries: [], nextCursor: null }
  }
  const limit = 12
  const parameters = suppliers.map(() => '?').join(', ')
  const rows = db
    .prepare(`SELECT entry.supplierId, entry.caseId, entry.evidenceRevision, entry.orderId,
    json_extract(entry.evidenceJson, '$.orderReference') AS orderReference,
    json_extract(entry.evidenceJson, '$.lineNumber') AS lineNumber,
    json_extract(entry.evidenceJson, '$.line.name') AS name,
    json_extract(entry.evidenceJson, '$.line.reference') AS reference,
    json_extract(entry.evidenceJson, '$.reason') AS matchReason,
    json_extract(entry.evidenceJson, '$.source.invoiceId') AS invoiceId,
    json_extract(entry.evidenceJson, '$.source.page') AS invoicePage,
    json_extract(entry.evidenceJson, '$.candidates') AS candidates,
    (SELECT productId FROM restaurantPurchaseProductKeys
      WHERE identity = json_extract(entry.evidenceJson, '$.purchaseIdentity')
        AND supplierId = entry.supplierId) AS articleId,
    (${incompleteReason}) AS reason
    ${caseProgressJoins}
    WHERE entry.current = 1 AND entry.supplierId IN (${parameters})
      AND ${incompleteCase} AND entry.caseId > ?
      ${
        order
          ? `AND entry.orderId = ?
        AND EXISTS (SELECT 1 FROM supplierOrders AS original
          WHERE original.supplierId = entry.supplierId AND original.id = entry.orderId
            AND original.source = 'portal' AND original.detailsStatus = 'available')
        AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueChanges AS pending
          WHERE pending.supplierId = entry.supplierId AND pending.orderId = entry.orderId)`
          : ''
      }
    ORDER BY entry.caseId LIMIT ?`)
    .all(botId, ...suppliers, after, ...(order ? [order.orderId] : []), limit + 1)
  const entries = rows.slice(0, limit).flatMap((row): ProductOrderCaseListEntry[] => {
    const supplierId = suppliers.find((supplier) => supplier === row.supplierId)
    if (
      !supplierId ||
      typeof row.caseId !== 'string' ||
      typeof row.evidenceRevision !== 'string' ||
      typeof row.orderId !== 'string' ||
      typeof row.orderReference !== 'string' ||
      typeof row.lineNumber !== 'number' ||
      typeof row.name !== 'string' ||
      (row.reason !== 'native-rejected' && row.reason !== 'turn-without-result')
    ) {
      return []
    }
    return [
      {
        supplierId,
        caseId: row.caseId,
        evidenceRevision: row.evidenceRevision,
        orderId: row.orderId,
        orderReference: row.orderReference,
        lineNumber: row.lineNumber,
        name: row.name,
        reason: row.reason,
        ...(typeof row.reference === 'string' && { reference: row.reference }),
        ...(typeof row.articleId === 'string' && { articleId: row.articleId }),
        ...((row.matchReason === 'reference-or-gtin-conflict' ||
          row.matchReason === 'multiple-candidates' ||
          row.matchReason === 'label-candidates-to-review') && { matchReason: row.matchReason }),
        ...(typeof row.invoiceId === 'string' &&
          typeof row.invoicePage === 'number' &&
          Number.isSafeInteger(row.invoicePage) &&
          row.invoicePage > 0 && { invoice: { id: row.invoiceId, page: row.invoicePage } }),
        candidates: caseCandidates(row.candidates)
      }
    ]
  })
  const lastCaseId = rows[limit - 1]?.caseId
  return {
    botId,
    entries,
    nextCursor: rows.length > limit && typeof lastCaseId === 'string' ? lastCaseId : null
  }
}
