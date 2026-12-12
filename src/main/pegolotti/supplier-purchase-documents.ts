import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readHalalOrderInvoiceProof } from './halal-order-invoice-proof'
import { foldCatalogueText } from './supplier-catalogue'
import { invoiceDate } from './supplier-invoice-text'

type PurchaseDocument = {
  id: string
  label: string
  date: string | null
  supplierId: PegolottiLiveSupplierId
  lines: unknown[]
  complete: boolean
}

export type SupplierPurchaseOrderDocument = PurchaseDocument & {
  source: 'order'
  provenance: 'portal' | 'reconstructed'
  reference: string | null
  sourceInvoiceId: string | null
}

type SupplierPurchaseInvoiceDocument = PurchaseDocument & { source: 'invoice' }

export type SupplierPurchaseDocument =
  | SupplierPurchaseOrderDocument
  | SupplierPurchaseInvoiceDocument

type SupplierPurchase = {
  id: string
  order: SupplierPurchaseOrderDocument
  invoices: SupplierPurchaseInvoiceDocument[]
}

type InvoiceReading = {
  document: SupplierPurchaseInvoiceDocument
  orderReference: string | null
  order?: SupplierPurchase
}

type InvoiceOriginal = {
  reading: InvoiceReading
  orderReferences: Set<string>
  dates: Set<string>
  order?: SupplierPurchase
  reconstructed?: { purchase: SupplierPurchase; document: SupplierPurchaseInvoiceDocument }
}

function dateOf(value: unknown): string | null {
  return typeof value === 'string' ? invoiceDate(value) : null
}

function normalizedNumber(value: string): string {
  return value.trim().toUpperCase()
}

function supplierReferenceKey(supplierId: PegolottiLiveSupplierId, reference: string) {
  return JSON.stringify([supplierId, normalizedNumber(reference)])
}

function linesOf(value: unknown): unknown[] {
  if (typeof value !== 'string') {
    return []
  }
  const lines: unknown = JSON.parse(value)
  return Array.isArray(lines) ? lines : []
}

function readOrders(db: Database, supplierIds: ReadonlySet<PegolottiLiveSupplierId> | undefined) {
  const orders = db
    .prepare(`
    SELECT id, supplierId, reference, orderedOn, status, detailsStatus, source,
      sourceInvoiceId, sourceInvoiceIssuedOn, reconstructionStatus,
      CASE WHEN json_valid(linesJson) THEN linesJson END AS lines
    FROM supplierOrders
  `)
    .all()
  const purchases = new Map<string, SupplierPurchase>()
  const reconstructedByInvoice = new Map<string, SupplierPurchase | null>()
  const portalByReference = new Map<string, SupplierPurchase | null>()
  const mergedOrders: (string | null)[] = []
  for (const row of orders) {
    if (
      !isPegolottiLiveSupplierId(row.supplierId) ||
      (supplierIds && !supplierIds.has(row.supplierId)) ||
      typeof row.id !== 'string' ||
      typeof row.reference !== 'string'
    ) {
      continue
    }
    const reconstructed = row.source === 'invoice'
    const referenceKey =
      !reconstructed && row.reference.trim()
        ? supplierReferenceKey(row.supplierId, row.reference)
        : null
    const status = typeof row.status === 'string' ? foldCatalogueText(row.status) : ''
    // Merged monthly orders restate orders already listed.
    const merged = /\b(?:fusionn|merged)\w*/.test(status)
    if (merged || /\b(?:annul|cancel|refus|rembours)\w*/.test(status)) {
      if (referenceKey) {
        portalByReference.set(referenceKey, null)
      }
      if (merged) {
        mergedOrders.push(dateOf(row.orderedOn))
      }
      continue
    }
    const id = JSON.stringify([row.supplierId, 'order', row.id])
    const available = row.detailsStatus === 'available'
    const lines = available ? linesOf(row.lines) : []
    const sourceInvoiceId =
      reconstructed && typeof row.sourceInvoiceId === 'string' ? row.sourceInvoiceId : null
    const purchase: SupplierPurchase = {
      id,
      order: {
        id: row.id,
        label: reconstructed ? 'Commande reconstituée' : `Commande ${row.reference}`,
        date: dateOf(reconstructed ? row.sourceInvoiceIssuedOn : row.orderedOn),
        supplierId: row.supplierId,
        lines,
        source: 'order',
        provenance: reconstructed ? 'reconstructed' : 'portal',
        reference: reconstructed ? null : row.reference,
        sourceInvoiceId,
        complete: available && (!reconstructed || row.reconstructionStatus === 'complete')
      },
      invoices: []
    }
    if (!reconstructed) {
      purchases.set(id, purchase)
      if (referenceKey) {
        portalByReference.set(referenceKey, portalByReference.has(referenceKey) ? null : purchase)
      }
    } else if (sourceInvoiceId && lines.length) {
      const invoiceKey = JSON.stringify([row.supplierId, sourceInvoiceId])
      reconstructedByInvoice.set(
        invoiceKey,
        reconstructedByInvoice.has(invoiceKey) ? null : purchase
      )
    }
  }
  return { purchases, reconstructedByInvoice, portalByReference, mergedOrders }
}

export function readSupplierPurchases(
  db: Database,
  supplierIds?: ReadonlySet<PegolottiLiveSupplierId>
) {
  const { purchases, reconstructedByInvoice, portalByReference, mergedOrders } = readOrders(
    db,
    supplierIds
  )
  const { documents, references, ambiguousInvoices } = readHalalOrderInvoiceProof(db)
  const knownOrderByInvoice = new Map<string, SupplierPurchase>()
  for (const [orderId, invoices] of documents) {
    const purchase = purchases.get(JSON.stringify(['halal-food-service', 'order', orderId]))
    if (purchase) {
      for (const invoice of invoices) {
        knownOrderByInvoice.set(invoice.id, purchase)
      }
    }
  }
  const invoiceRows = db
    .prepare(`
    SELECT invoice.id, invoice.supplierId,
      coalesce(analysis.number, invoice.number) AS number, invoice.issuedOn AS portalDate,
      analysis.issuedOn, analysis.status, inactive.reason AS documentRelation,
      CASE WHEN json_valid(analysis.result) THEN json_extract(analysis.result, '$.documentType') END AS kind,
      CASE WHEN json_valid(analysis.result) THEN json_extract(analysis.result, '$.orderReference') END AS orderReference,
      CASE WHEN json_valid(analysis.result) THEN json_extract(analysis.result, '$.lines') END AS lines
    FROM invoices AS invoice LEFT JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceInactiveDocuments AS inactive
      ON inactive.supplierId = invoice.supplierId AND inactive.invoiceId = invoice.id
    WHERE invoice.currency = 'EUR'
    ORDER BY (analysis.status = 'complete') DESC, invoice.id
  `)
    .all()
  const credits: (string | null)[] = []
  const invoicesToReview: (string | null)[] = []
  const byDocumentNumber = new Map<string, InvoiceReading[]>()
  for (const row of invoiceRows) {
    if (
      !isPegolottiLiveSupplierId(row.supplierId) ||
      (supplierIds && !supplierIds.has(row.supplierId)) ||
      typeof row.id !== 'string'
    ) {
      continue
    }
    const portalDate = dateOf(row.portalDate)
    const pdfDate = dateOf(row.issuedOn)
    const date = pdfDate ?? portalDate
    if (row.documentRelation === 'replaced') {
      continue
    }
    if (row.documentRelation === 'document-changed') {
      invoicesToReview.push(date)
      continue
    }
    if (row.kind === 'credit-note') {
      credits.push(date)
      continue
    }
    if (
      row.kind !== 'invoice' ||
      typeof row.number !== 'string' ||
      !row.number.trim() ||
      ambiguousInvoices.has(row.id) ||
      (row.status !== 'complete' && row.status !== 'partial') ||
      (portalDate !== null && pdfDate !== null && portalDate !== pdfDate)
    ) {
      invoicesToReview.push(date)
      continue
    }
    const id = JSON.stringify([row.supplierId, 'invoice', normalizedNumber(row.number)])
    const halal = row.supplierId === 'halal-food-service'
    const parsedReference =
      typeof row.orderReference === 'string' ? normalizedNumber(row.orderReference) || null : null
    const orderReference = halal ? (references.get(row.id) ?? parsedReference) : parsedReference
    const order = halal
      ? knownOrderByInvoice.get(row.id)
      : orderReference
        ? (portalByReference.get(supplierReferenceKey(row.supplierId, orderReference)) ?? undefined)
        : undefined
    const readings = byDocumentNumber.get(id) ?? []
    readings.push({
      document: {
        id: row.id,
        label: `Facture ${row.number}`,
        date,
        supplierId: row.supplierId,
        lines: linesOf(row.lines),
        source: 'invoice',
        complete: row.status === 'complete'
      },
      orderReference,
      order
    })
    byDocumentNumber.set(id, readings)
  }

  // The profile's supplier account is bound. Number collisions still require comparing the originals.
  const samePdf = db.prepare(`
    SELECT compared.pdf = original.pdf AS identical FROM invoices AS compared
    JOIN invoices AS original ON original.supplierId = compared.supplierId AND original.id = ?
    WHERE compared.supplierId = ? AND compared.id = ?
  `)
  for (const readings of byDocumentNumber.values()) {
    const originals: InvoiceOriginal[] = []
    for (const reading of readings) {
      const { document, orderReference, order } = reading
      const known = originals.find(
        (original) =>
          samePdf.get(original.reading.document.id, document.supplierId, document.id)?.identical ===
          1
      )
      // SQL orders complete readings first. Keep that reading while collecting proof from aliases of its bytes.
      const original: InvoiceOriginal = known ?? {
        reading,
        orderReferences: new Set(),
        dates: new Set()
      }
      if (!known) {
        originals.push(original)
      }
      if (orderReference) {
        original.orderReferences.add(orderReference)
      }
      if (document.date) {
        original.dates.add(document.date)
      }
      original.order ??= order
      const reconstruction = reconstructedByInvoice.get(
        JSON.stringify([document.supplierId, document.id])
      )
      if (
        reconstruction &&
        (!original.reconstructed ||
          (!original.reconstructed.purchase.order.complete && reconstruction.order.complete))
      ) {
        original.reconstructed = { purchase: reconstruction, document }
      }
    }
    const linked = originals.filter(({ order }) => order)
    const selected = originals.length === 1 ? originals[0] : linked.length === 1 ? linked[0] : null
    for (const original of originals) {
      const { reading, order, orderReferences, dates } = original
      const orderReference = orderReferences.values().next().value
      const chosen = order
        ? { purchase: order, document: reading.document }
        : original.reconstructed
      if (
        original !== selected ||
        !chosen ||
        orderReferences.size > 1 ||
        dates.size > 1 ||
        (!order &&
          orderReference &&
          portalByReference.has(supplierReferenceKey(reading.document.supplierId, orderReference)))
      ) {
        invoicesToReview.push(reading.document.date)
        continue
      }
      const { purchase, document } = chosen
      if (purchase.order.provenance === 'reconstructed') {
        purchase.order.date ??= document.date
      }
      purchase.invoices.push(document)
      purchases.set(purchase.id, purchase)
    }
  }
  return { purchases: [...purchases.values()], credits, invoicesToReview, mergedOrders }
}
