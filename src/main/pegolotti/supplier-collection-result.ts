import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type {
  SupplierCollection,
  SupplierCollectionContext,
  SupplierIdentity
} from './supplier-adapter'
import { writeSupplierOrders } from './supplier-orders'
import { withoutCancelledDrafts } from './supplier-cancelled-drafts'
import { settledPortalOrderDetails } from './supplier-order-price-evidence-refresh'
import { writeSupplierOrderCoverage } from './supplier-order-coverage'
import { retireReconstructedOrdersListedOnPortal } from './supplier-invoice-reconstruction'
import {
  saveSupplierDocumentRecoveryWait,
  type SupplierDocumentRecoveryWait
} from './supplier-document-recovery-state'
import {
  readKnownSupplierInvoiceVersionSources,
  writeSupplierPortalInvoices
} from './supplier-invoice-versions'

export function readSupplierCollectionReferences(
  db: Database,
  { id, orderHistory, orderSource }: SupplierIdentity
): Pick<SupplierCollectionContext, 'knownInvoices' | 'knownOrderDetails'> {
  const invoices = db.prepare('SELECT id FROM invoices WHERE supplierId = ?').all(id)
  return {
    knownInvoices: new Set([
      ...invoices.map((row) => String(row.id)),
      ...readKnownSupplierInvoiceVersionSources(db, id)
    ]),
    knownOrderDetails:
      orderSource === 'portal' || orderHistory ? settledPortalOrderDetails(db, id) : undefined
  }
}

type SupplierCollectionWrite = {
  id: PegolottiSupplierId
  runId: string
  revision: number
  data: SupplierCollection
  nextRunAt: string
  recovery?: { wait: SupplierDocumentRecoveryWait | null }
  invoiceAccountKey?: string | null
  cancelledDrafts?: ReadonlyMap<string, number>
}

export function writeSupplierCollection(db: Database, input: SupplierCollectionWrite): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    writeSupplierCollectionInTransaction(db, input)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function writeSupplierCollectionInTransaction(
  db: Database,
  {
    id,
    runId,
    revision,
    data,
    nextRunAt,
    recovery,
    invoiceAccountKey,
    cancelledDrafts
  }: SupplierCollectionWrite
): void {
  const observedAt = new Date().toISOString()
  const invoiceCount = writeSupplierPortalInvoices(
    db,
    { supplierId: id, accountKey: invoiceAccountKey, runId, observedAt },
    data.invoices
  )
  const savePrice = db.prepare(`
    INSERT INTO prices (supplierId, reference, name, unit, amountCents, observedAt, taxBasis, sourceUrl,
      variant, packaging, promotion, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, reference) DO UPDATE SET
      name = excluded.name, unit = excluded.unit, amountCents = excluded.amountCents,
      previousAmountCents = CASE WHEN prices.unit = excluded.unit AND prices.taxBasis IS excluded.taxBasis
        AND prices.variant IS excluded.variant AND prices.packaging IS excluded.packaging
        THEN prices.amountCents ELSE NULL END, observedAt = excluded.observedAt,
      taxBasis = excluded.taxBasis, sourceUrl = excluded.sourceUrl, variant = excluded.variant,
      packaging = excluded.packaging, promotion = excluded.promotion, category = excluded.category
    RETURNING previousAmountCents
  `)
  const saveObservation = db.prepare(`
    INSERT INTO priceObservations (supplierId, reference, revision, name, unit,
      amountCents, currency, observedAt, taxBasis, sourceUrl, variant, packaging, promotion, category)
    SELECT price.supplierId, price.reference, ?1, price.name, price.unit,
      price.amountCents, 'EUR', price.observedAt, price.taxBasis, price.sourceUrl,
      price.variant, price.packaging, price.promotion, price.category
    FROM prices AS price
    WHERE price.supplierId = ?2 AND price.reference = ?3
      AND price.amountCents IS NOT (
        SELECT previous.amountCents FROM priceObservations AS previous
        WHERE previous.supplierId = price.supplierId AND previous.reference = price.reference
          AND previous.revision < ?1 AND previous.observedAt <= price.observedAt
          AND previous.unit = price.unit AND previous.currency = 'EUR'
          AND previous.taxBasis IS price.taxBasis AND previous.variant IS price.variant
          AND previous.packaging IS price.packaging
          AND (previous.promotion IS 'active') = (price.promotion IS 'active')
        ORDER BY previous.revision DESC LIMIT 1
      )
  `)
  let priceChanges = 0
  for (const price of data.prices) {
    const { reference, name, unit, amountCents } = price
    const catalogue = [
      price.taxBasis ?? null,
      price.sourceUrl ?? null,
      price.variant ?? null,
      price.packaging ?? null,
      price.promotion ?? null,
      price.category ?? null
    ]
    const saved = savePrice.get(id, reference, name, unit, amountCents, observedAt, ...catalogue)
    if (
      typeof saved?.previousAmountCents === 'number' &&
      saved.previousAmountCents !== amountCents
    ) {
      priceChanges += 1
    }
    saveObservation.run(revision, id, reference)
  }
  if (data.orders?.length) {
    const run = db.prepare('SELECT startedAt FROM supplierRuns WHERE id = ?').get(runId)
    const startedAt = Date.parse(String(run?.startedAt))
    writeSupplierOrders(db, id, withoutCancelledDrafts(data.orders, cancelledDrafts, startedAt))
    retireReconstructedOrdersListedOnPortal(db, id)
  }
  if (data.orderCoverage) {
    writeSupplierOrderCoverage(db, id, data.orderCoverage, observedAt)
  }
  const status = data.notice || recovery?.wait ? 'partial' : 'done'
  db.prepare(`
    UPDATE suppliers SET revision = ?, status = ?, error = ?, lastSyncedAt = ?,
      nextRunAt = CASE WHEN ? = 1 THEN nextRunAt WHEN monitoring = 1 THEN ? ELSE NULL END WHERE id = ?
  `).run(
    revision,
    status,
    data.notice ?? null,
    observedAt,
    Number(Boolean(recovery)),
    nextRunAt,
    id
  )
  db.prepare(`
    UPDATE supplierRuns SET status = ?, finishedAt = ?, priceCount = ?, priceChanges = ?,
      invoiceCount = CASE WHEN ? = 1 THEN COALESCE(invoiceCount, 0) ELSE 0 END + ?, message = ?
      WHERE id = ? AND supplierId = ? AND status = 'running'
  `).run(
    status,
    observedAt,
    data.prices.length,
    priceChanges,
    Number(Boolean(recovery)),
    invoiceCount,
    data.notice ?? null,
    runId,
    id
  )
  if (recovery) {
    saveSupplierDocumentRecoveryWait(db, id, runId, recovery.wait)
  }
}
