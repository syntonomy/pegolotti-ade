import { z } from 'zod'
import type {
  PegolottiLiveSupplierId,
  PegolottiOrder,
  PegolottiOrderLine,
  PegolottiOrderSource,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { configuredOrderSources, orderFilters, type OrderPage } from './supplier-order-queries'
import { readOrderInvoiceProof } from './order-invoice-proof'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  SupplierLoginRequired,
  type SupplierIdentity,
  type SupplierOrder
} from './supplier-adapter'
import { readBoundSupplierAccount } from './supplier-account-binding'
import {
  initializeSupplierOrderCatalogueIndex,
  readOrderCatalogueMatches
} from './supplier-order-catalogue'

import { supplierOrderLineSchema, supplierOrderPriceEvidenceRevision } from './supplier-order-lines'
import { initializeSupplierOrderCoverage } from './supplier-order-coverage'
export { supplierOrderLineSchema } from './supplier-order-lines'

const linesSchema = z.array(supplierOrderLineSchema)
const invoiceEvidenceSchema = z.array(
  supplierOrderLineSchema.extend({
    quantity: z.number().nullable(),
    page: z.number().int().positive().optional()
  })
)

function readReconstructionPages(lines: PegolottiOrderLine[], evidence: unknown): number[] {
  if (typeof evidence !== 'string' || !lines.length) {
    return []
  }
  const proof = invoiceEvidenceSchema.safeParse(JSON.parse(evidence))
  if (!proof.success) {
    return []
  }
  const reconstructed = proof.data.filter(({ quantity }) => quantity === null || quantity >= 0)
  if (reconstructed.length !== lines.length) {
    return []
  }
  // Why: an older reconstruction may have survived a more recent incomplete reading.
  return reconstructed.map(({ page, ...line }, index) =>
    page && JSON.stringify(line) === JSON.stringify(lines[index]) ? page : 0
  )
}

export function initializeSupplierOrderSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrders (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      id TEXT NOT NULL,
      reference TEXT NOT NULL,
      orderedOn TEXT,
      status TEXT,
      totalCents INTEGER,
      detailsStatus TEXT NOT NULL CHECK (detailsStatus IN ('available', 'unavailable')),
      linesJson TEXT NOT NULL,
      sourceUrl TEXT,
      source TEXT NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'invoice')),
      sourceInvoiceId TEXT,
      sourceInvoiceIssuedOn TEXT,
      reconstructionStatus TEXT,
      priceEvidenceRevision INTEGER,
      PRIMARY KEY (supplierId, id)
    );
    CREATE INDEX IF NOT EXISTS supplierOrdersByDate
      ON supplierOrders (supplierId, orderedOn DESC, id);
  `)
  db.exec('BEGIN IMMEDIATE')
  const columns = db.prepare('PRAGMA table_info(supplierOrders)').all()
  if (!columns.some(({ name }) => name === 'source')) {
    db.exec(`
      ALTER TABLE supplierOrders ADD COLUMN source TEXT NOT NULL DEFAULT 'portal'
        CHECK (source IN ('portal', 'invoice'));
      ALTER TABLE supplierOrders ADD COLUMN sourceInvoiceId TEXT;
      ALTER TABLE supplierOrders ADD COLUMN sourceInvoiceIssuedOn TEXT;
      ALTER TABLE supplierOrders ADD COLUMN reconstructionStatus TEXT;
    `)
  }
  if (!columns.some(({ name }) => name === 'priceEvidenceRevision')) {
    db.exec('ALTER TABLE supplierOrders ADD COLUMN priceEvidenceRevision INTEGER')
  }
  db.exec('COMMIT')
  initializeSupplierOrderCoverage(db)
  initializeSupplierOrderCatalogueIndex(db)
}

export function writeSupplierOrders(
  db: Database,
  supplierId: PegolottiSupplierId,
  orders: readonly SupplierOrder[]
): void {
  const save = db.prepare(`
    INSERT INTO supplierOrders
      (supplierId, id, reference, orderedOn, status, totalCents, detailsStatus, linesJson, sourceUrl,
        source, sourceInvoiceId, sourceInvoiceIssuedOn, reconstructionStatus, priceEvidenceRevision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, id) DO UPDATE SET
      reference = excluded.reference,
      orderedOn = COALESCE(excluded.orderedOn, supplierOrders.orderedOn),
      status = COALESCE(excluded.status, supplierOrders.status),
      totalCents = COALESCE(excluded.totalCents, supplierOrders.totalCents),
      detailsStatus = CASE WHEN excluded.detailsStatus = 'available' THEN 'available'
        ELSE supplierOrders.detailsStatus END,
      linesJson = CASE WHEN excluded.detailsStatus = 'available' THEN excluded.linesJson
        ELSE supplierOrders.linesJson END,
      priceEvidenceRevision = CASE WHEN excluded.detailsStatus = 'available'
        THEN excluded.priceEvidenceRevision ELSE supplierOrders.priceEvidenceRevision END,
      sourceUrl = COALESCE(excluded.sourceUrl, supplierOrders.sourceUrl),
      sourceInvoiceIssuedOn = COALESCE(excluded.sourceInvoiceIssuedOn, supplierOrders.sourceInvoiceIssuedOn),
      reconstructionStatus = excluded.reconstructionStatus
    WHERE supplierOrders.source = excluded.source
  `)
  const forgetEmptyDraft = db.prepare(`DELETE FROM supplierOrders
    WHERE supplierId = ? AND id = ? AND source = 'portal' AND status = 'En attente'`)
  for (const order of orders) {
    // A pending portal cart whose lines all have no quantity (e.g. a restored cart probe) is no order.
    if (
      order.status === 'En attente' &&
      (order.source ?? 'portal') === 'portal' &&
      order.detailsStatus === 'available' &&
      order.lines.length > 0 &&
      order.lines.every(({ quantity }) => quantity === 0)
    ) {
      forgetEmptyDraft.run(supplierId, order.id)
      continue
    }
    save.run(
      supplierId,
      order.id,
      order.reference,
      order.orderedOn,
      order.status,
      order.totalCents,
      order.detailsStatus,
      JSON.stringify(order.lines),
      order.sourceUrl ?? null,
      order.source ?? 'portal',
      order.sourceInvoiceId ?? null,
      order.sourceInvoiceIssuedOn ?? null,
      order.reconstructionStatus ?? null,
      order.detailsStatus === 'available' ? supplierOrderPriceEvidenceRevision : null
    )
  }
}

export function forgetCancelledPortalOrder(
  db: Database,
  supplierId: PegolottiSupplierId,
  accountKey: string,
  orderId: string
): boolean {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!accountKey.trim() || readBoundSupplierAccount(db, supplierId) !== accountKey) {
      throw new SupplierLoginRequired('Le compte lié au fournisseur a changé.')
    }
    const removed = db
      .prepare(`DELETE FROM supplierOrders
        WHERE supplierId = ? AND id = ? AND source = 'portal' AND status = 'En attente'`)
      .run(supplierId, orderId)
    db.exec('COMMIT')
    return Number(removed.changes) > 0
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function readSupplierOrders(
  db: Database,
  supplierIds: readonly PegolottiSupplierId[]
): PegolottiOrder[] {
  return selectSupplierOrders(db, new Map(supplierIds.map((id) => [id, undefined])))
}

type OrderSelection = { page?: OrderPage; includeInvoiceEvidence?: boolean; orderId?: string }

function selectSupplierOrders(
  db: Database,
  sources: ReadonlyMap<PegolottiSupplierId, PegolottiOrderSource | undefined>,
  { page, includeInvoiceEvidence, orderId }: OrderSelection = {}
): PegolottiOrder[] {
  if (!sources.size) {
    return []
  }
  const filters = orderFilters(sources)
  const args: (string | number)[] = filters.args
  if (orderId !== undefined) {
    args.push(orderId)
  }
  if (page) {
    args.push(page.limit, page.offset)
  }
  const invoiceEvidence = includeInvoiceEvidence
    ? `, (SELECT json_extract(analysis.result, '$.lines')
      FROM supplierInvoiceAnalyses AS analysis
      WHERE supplierOrders.source = 'invoice'
        AND analysis.supplierId = supplierOrders.supplierId
        AND analysis.invoiceId = supplierOrders.sourceInvoiceId
        AND json_extract(analysis.result, '$.documentType') = 'invoice'
    ) AS invoiceEvidence`
    : ''
  const rows = db
    .prepare(`
    SELECT supplierId, id, reference, orderedOn, status, totalCents, detailsStatus, linesJson, sourceUrl,
      source, sourceInvoiceId, sourceInvoiceIssuedOn, reconstructionStatus ${invoiceEvidence}
    FROM supplierOrders WHERE ${filters.where}
    ${orderId === undefined ? '' : 'AND id = ?'}
    ORDER BY COALESCE(orderedOn, sourceInvoiceIssuedOn) DESC, id DESC, supplierId
    ${page ? 'LIMIT ? OFFSET ?' : ''}
  `)
    .all(...args)
  const matchProduct = readOrderCatalogueMatches(db)
  return rows.map((row) => {
    const supplierId = row.supplierId as PegolottiSupplierId
    const lines = linesSchema.parse(JSON.parse(String(row.linesJson)))
    const invoicePages = readReconstructionPages(lines, row.invoiceEvidence)
    return {
      supplierId,
      id: String(row.id),
      reference: String(row.reference),
      orderedOn: typeof row.orderedOn === 'string' ? row.orderedOn : null,
      status: typeof row.status === 'string' ? row.status : null,
      totalCents: typeof row.totalCents === 'number' ? row.totalCents : null,
      currency: 'EUR',
      detailsStatus: row.detailsStatus === 'available' ? 'available' : 'unavailable',
      lines: lines.map((line, index) => ({
        ...line,
        ...(invoicePages[index] ? { sourceInvoicePage: invoicePages[index] } : {}),
        catalogueMatch: matchProduct(supplierId, line)
      })),
      source: row.source === 'invoice' ? 'invoice' : 'portal',
      ...(typeof row.sourceInvoiceId === 'string' ? { sourceInvoiceId: row.sourceInvoiceId } : {}),
      ...(typeof row.sourceInvoiceIssuedOn === 'string'
        ? { sourceInvoiceIssuedOn: row.sourceInvoiceIssuedOn }
        : {}),
      ...(row.reconstructionStatus === 'complete' || row.reconstructionStatus === 'partial'
        ? { reconstructionStatus: row.reconstructionStatus }
        : {}),
      ...(typeof row.sourceUrl === 'string' ? { sourceUrl: row.sourceUrl } : {})
    }
  })
}

export function readSupplierOrder(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  orderId: string
): PegolottiOrder | null {
  return (
    selectSupplierOrders(db, new Map([[supplierId, undefined]]), {
      orderId,
      includeInvoiceEvidence: true
    })[0] ?? null
  )
}

export function readConfiguredSupplierOrders(
  db: Database,
  suppliers: readonly SupplierIdentity[],
  page?: OrderPage
): PegolottiOrder[] {
  const sources = configuredOrderSources(suppliers, page)
  const orders = selectSupplierOrders(db, sources, { page, includeInvoiceEvidence: !page })
  const portalSuppliers = suppliers.flatMap(({ id, orderSource }) =>
    orderSource === 'portal' && isPegolottiLiveSupplierId(id) ? [id] : []
  )
  const portalIds = new Set<string>(portalSuppliers)
  const portalOrders = orders.filter(
    ({ supplierId, source }) => source === 'portal' && portalIds.has(supplierId)
  )
  if (!portalOrders.length) {
    return orders
  }
  const { documents } = readOrderInvoiceProof(
    db,
    portalSuppliers,
    page ? portalOrders.map(({ id }) => id) : undefined
  )
  return orders.map((order) => {
    const linkedInvoices =
      order.source === 'portal'
        ? documents.get(JSON.stringify([order.supplierId, order.id]))
        : undefined
    return linkedInvoices ? { ...order, linkedInvoices } : order
  })
}
