import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import type {
  PegolottiStoreProduct,
  PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import {
  readOrderLineProductLookup,
  type ApprovedOrderLineProduct
} from './restaurant-order-product-lookup'
import { packIdentity, restaurantPurchasePacks } from './restaurant-purchase-packaging'
import { packagingEvidence } from './supplier-document-prices'
import {
  merchandiseLinePositions,
  reconcileSupplierInvoiceLines,
  supplierLineFingerprint
} from './supplier-purchase-lineage'
import type { readSupplierPurchases } from './supplier-purchase-documents'
import { supplierOrderLineSchema } from './supplier-orders'

export function initializeRestaurantOrderLineLinks(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantOrderLineLinks (
      supplierId TEXT NOT NULL, orderId TEXT NOT NULL, lineNumber INTEGER NOT NULL,
      fingerprint TEXT NOT NULL, productId TEXT REFERENCES restaurantProducts(id),
      offerLinkId TEXT REFERENCES restaurantProductOffers(id) ON DELETE SET NULL,
      storeQuantity REAL,
      PRIMARY KEY(supplierId, orderId, lineNumber),
      FOREIGN KEY(supplierId, orderId) REFERENCES supplierOrders(supplierId, id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS restaurantOrderLineLinksProduct
      ON restaurantOrderLineLinks(productId) WHERE productId IS NOT NULL;
    CREATE TABLE IF NOT EXISTS restaurantOrderInvoiceLineLinks (
      supplierId TEXT NOT NULL, invoiceId TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      invoiceLineNumber INTEGER NOT NULL, invoiceFingerprint TEXT NOT NULL,
      orderId TEXT NOT NULL, orderLineNumber INTEGER NOT NULL,
      PRIMARY KEY(supplierId, invoiceId, invoiceLineNumber),
      FOREIGN KEY(supplierId, orderId, orderLineNumber)
        REFERENCES restaurantOrderLineLinks(supplierId, orderId, lineNumber) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS restaurantOrderInvoiceLineLinksOrder
      ON restaurantOrderInvoiceLineLinks(supplierId, orderId, orderLineNumber);
  `)
}

function normalizedOrderQuantity(line: PegolottiOrderLine, link: ApprovedOrderLineProduct | null) {
  if (!link?.quantityPerPack || line.quantity === null) {
    return null
  }
  const packs =
    link.detailedOffer && link.provenance === 'purchase'
      ? restaurantPurchasePacks(line, link.detailedOffer)
      : { document: packagingEvidence(line.name), catalogue: link.pack }
  const quantity = line.quantity * link.quantityPerPack
  return packs.catalogue &&
    packIdentity(packs.catalogue) === packIdentity(packs.document) &&
    Number.isFinite(quantity)
    ? quantity
    : null
}

export function projectRestaurantOrderLineLinks(
  db: Database,
  purchases: ReturnType<typeof readSupplierPurchases>['purchases']
): void {
  const lookup = readOrderLineProductLookup(db)
  const key = (supplier: unknown, id: unknown, line: unknown) =>
    JSON.stringify([supplier, id, line])
  const existingOrders = new Map(
    db
      .prepare(`
        SELECT line.supplierId, line.orderId, line.lineNumber, line.fingerprint,
          date(former.endedAt, 'localtime') AS replacedOn
        FROM restaurantOrderLineLinks AS line
        LEFT JOIN restaurantProductOffers AS former ON former.id = line.offerLinkId
          AND former.productId = line.productId AND former.supplierId = line.supplierId
          AND former.kind = 'exact' AND former.endedAt IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM restaurantProductOffers AS replacement
            WHERE replacement.productId = former.productId
              AND replacement.supplierId = former.supplierId
              AND replacement.supplierProductId = former.supplierProductId
              AND replacement.kind = 'alternative' AND replacement.linkedAt = former.endedAt
          )
          AND NOT EXISTS (
            SELECT 1 FROM restaurantProductOffers AS reassigned
            WHERE reassigned.supplierId = former.supplierId
              AND reassigned.supplierProductId = former.supplierProductId
              AND reassigned.productId <> former.productId AND reassigned.kind = 'exact'
              AND reassigned.endedAt IS NULL AND reassigned.provenance = 'manual'
          )
      `)
      .all()
      .map((row) => [key(row.supplierId, row.orderId, row.lineNumber), row])
  )
  const existingInvoices = new Map(
    db
      .prepare(
        `SELECT supplierId, invoiceId, invoiceLineNumber FROM restaurantOrderInvoiceLineLinks`
      )
      .all()
      .map((row) => [key(row.supplierId, row.invoiceId, row.invoiceLineNumber), row])
  )
  const saveOrder = db.prepare(`
    INSERT INTO restaurantOrderLineLinks VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, orderId, lineNumber) DO UPDATE SET fingerprint = excluded.fingerprint,
      productId = excluded.productId, offerLinkId = excluded.offerLinkId, storeQuantity = excluded.storeQuantity
    WHERE fingerprint IS NOT excluded.fingerprint OR productId IS NOT excluded.productId
      OR offerLinkId IS NOT excluded.offerLinkId OR storeQuantity IS NOT excluded.storeQuantity
  `)
  const saveInvoice = db.prepare(`
    INSERT INTO restaurantOrderInvoiceLineLinks VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, invoiceId, invoiceLineNumber) DO UPDATE SET invoiceFingerprint = excluded.invoiceFingerprint,
      orderId = excluded.orderId, orderLineNumber = excluded.orderLineNumber
    WHERE invoiceFingerprint IS NOT excluded.invoiceFingerprint OR orderId IS NOT excluded.orderId
      OR orderLineNumber IS NOT excluded.orderLineNumber
  `)
  for (const { order, invoices } of purchases) {
    const { supplierId, id } = order
    const ordered = merchandiseLinePositions(order)
    for (const { position, fingerprint, line } of ordered) {
      const orderKey = key(supplierId, id, position)
      const previous = existingOrders.get(orderKey)
      existingOrders.delete(orderKey)
      if (
        previous?.fingerprint === fingerprint &&
        typeof previous.replacedOn === 'string' &&
        (!order.date || order.date <= previous.replacedOn)
      ) {
        continue
      }
      const link = lookup(supplierId, line, order.date)
      saveOrder.run(
        supplierId,
        id,
        position,
        fingerprint,
        link?.product.id ?? null,
        link?.offerLinkId ?? null,
        normalizedOrderQuantity(line, link)
      )
    }
    for (const invoice of invoices) {
      for (const { invoiceLine, orderLine } of reconcileSupplierInvoiceLines(
        order,
        ordered,
        invoice
      )) {
        saveInvoice.run(
          supplierId,
          invoice.id,
          invoiceLine.position,
          invoiceLine.fingerprint,
          id,
          orderLine.position
        )
        existingInvoices.delete(key(supplierId, invoice.id, invoiceLine.position))
      }
    }
  }
  const removeInvoice = db.prepare(
    `DELETE FROM restaurantOrderInvoiceLineLinks WHERE supplierId = ? AND invoiceId = ? AND invoiceLineNumber = ?`
  )
  for (const { supplierId, invoiceId, invoiceLineNumber } of existingInvoices.values()) {
    removeInvoice.run(supplierId!, invoiceId!, invoiceLineNumber!)
  }
  const removeOrder = db.prepare(
    `DELETE FROM restaurantOrderLineLinks WHERE supplierId = ? AND orderId = ? AND lineNumber = ?`
  )
  for (const { supplierId, orderId, lineNumber } of existingOrders.values()) {
    removeOrder.run(supplierId!, orderId!, lineNumber!)
  }
}

export function readRestaurantOrderLineLinks(db: Database) {
  const find = db.prepare(`SELECT link.fingerprint, link.storeQuantity, link.offerLinkId,
      product.id, product.name, product.unit, product.createdAt
    FROM restaurantOrderLineLinks AS link JOIN restaurantProducts AS linked ON linked.id = link.productId
    JOIN restaurantProducts AS product ON product.id = COALESCE(linked.mergedInto, linked.id)
    WHERE link.supplierId = ? AND link.orderId = ? AND link.lineNumber = ?`)
  return (
    supplierId: PegolottiLiveSupplierId,
    orderId: string,
    position: number,
    raw: PegolottiOrderLine
  ) => {
    const parsed = supplierOrderLineSchema.safeParse(raw)
    if (!parsed.success) {
      return null
    }
    const row = find.get(supplierId, orderId, position)
    if (!row || row.fingerprint !== supplierLineFingerprint(parsed.data)) {
      return null
    }
    const product: PegolottiStoreProduct = {
      id: String(row.id),
      name: String(row.name),
      unit: row.unit as PegolottiStoreUnit,
      createdAt: String(row.createdAt)
    }
    return {
      product,
      quantity: typeof row.storeQuantity === 'number' ? row.storeQuantity : null,
      offerLinkId: typeof row.offerLinkId === 'string' ? row.offerLinkId : null
    }
  }
}

export function readRestaurantOrderInvoiceLines(db: Database) {
  const links = db.prepare(`SELECT invoiceId, invoiceLineNumber, invoiceFingerprint, orderLineNumber
    FROM restaurantOrderInvoiceLineLinks WHERE supplierId = ? AND orderId = ?`)
  return ({ order, invoices }: ReturnType<typeof readSupplierPurchases>['purchases'][number]) => {
    const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]))
    const byOrderLine = new Map<number, PegolottiOrderLine[]>()
    for (const { invoiceId, invoiceLineNumber, invoiceFingerprint, orderLineNumber } of links.all(
      order.supplierId,
      order.id
    )) {
      const invoice = invoiceById.get(String(invoiceId))
      const parsed = supplierOrderLineSchema.safeParse(
        invoice?.lines[Number(invoiceLineNumber) - 1]
      )
      if (!parsed.success || invoiceFingerprint !== supplierLineFingerprint(parsed.data)) {
        continue
      }
      const position = Number(orderLineNumber)
      const collected = byOrderLine.get(position) ?? []
      collected.push(parsed.data)
      byOrderLine.set(position, collected)
    }
    return byOrderLine
  }
}
