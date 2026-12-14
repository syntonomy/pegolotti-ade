import type {
  PegolottiInvoiceAnalysis,
  PegolottiLiveSupplierId,
  PegolottiOrderSource,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { recordInvoiceReconstructionProof } from './supplier-invoice-reconstruction-proof'
import { writeSupplierOrders } from './supplier-orders'
import {
  parkSupplierInvoiceAnalysis,
  type SupplierInvoiceAnalysisFailure
} from './supplier-invoice-analysis-backlog'

type SourceInvoice = { number?: unknown; issuedOn?: unknown; fileName?: unknown; source?: unknown }

const invoiceReference = (number: unknown, fileName: unknown): string =>
  typeof number === 'string' && number ? `Facture ${number}` : String(fileName ?? 'Facture PDF')

/** An unreadable invoice still stands for one order: its portal row gives number, date and total. */
function writePlaceholderSupplierOrder(
  db: Database,
  supplierId: PegolottiSupplierId,
  invoiceId: string,
  number: string | null = null
): void {
  const id = `invoice-${invoiceId}`
  const invoice = db
    .prepare(
      'SELECT number, issuedOn, fileName, totalCents FROM invoices WHERE supplierId = ? AND id = ?'
    )
    .get(supplierId, invoiceId)
  // Why: lines from an earlier reading are no longer backed by the current analysis.
  db.prepare(
    `DELETE FROM supplierOrders WHERE supplierId = ? AND id = ? AND source = 'invoice'`
  ).run(supplierId, id)
  if (!invoice) {
    return
  }
  writeSupplierOrders(db, supplierId, [
    {
      id,
      reference: invoiceReference(invoice.number ?? number, invoice.fileName),
      orderedOn: null,
      status: null,
      totalCents: typeof invoice.totalCents === 'number' ? invoice.totalCents : null,
      currency: 'EUR',
      detailsStatus: 'unavailable',
      lines: [],
      source: 'invoice',
      sourceInvoiceId: invoiceId,
      sourceInvoiceIssuedOn: typeof invoice.issuedOn === 'string' ? invoice.issuedOn : null,
      reconstructionStatus: 'partial'
    }
  ])
}

function writeReconstructedSupplierOrder(
  db: Database,
  supplierId: PegolottiSupplierId,
  invoiceId: string,
  invoice: SourceInvoice,
  analysis: PegolottiInvoiceAnalysis,
  orderSource?: PegolottiOrderSource
): (number | null)[] {
  const id = `invoice-${invoiceId}`
  // Only a portal document or a read number proves the PDF is one of this supplier's invoices.
  if (
    analysis.documentType === null &&
    orderSource === 'invoice' &&
    (invoice.source === 'portal' || analysis.number)
  ) {
    writePlaceholderSupplierOrder(db, supplierId, invoiceId, analysis.number)
    return []
  }
  if (analysis.documentType !== 'invoice') {
    db.prepare(
      `DELETE FROM supplierOrders WHERE supplierId = ? AND id = ? AND source = 'invoice'`
    ).run(supplierId, id)
    return []
  }

  const lines = analysis.lines.filter(({ quantity }) => quantity === null || quantity >= 0)
  writeSupplierOrders(db, supplierId, [
    {
      id,
      reference: invoiceReference(analysis.number ?? invoice.number, invoice.fileName),
      orderedOn: null,
      status: null,
      totalCents: analysis.totalTtcCents,
      currency: 'EUR',
      detailsStatus: lines.length ? 'available' : 'unavailable',
      lines: lines.map(({ page: _page, ...line }) => line),
      source: 'invoice',
      sourceInvoiceId: invoiceId,
      sourceInvoiceIssuedOn:
        analysis.issuedOn ?? (typeof invoice.issuedOn === 'string' ? invoice.issuedOn : null),
      reconstructionStatus:
        analysis.status === 'complete' && lines.length > 0 && lines.length === analysis.lines.length
          ? 'complete'
          : 'partial'
    }
  ])
  return lines.map(({ page }) =>
    typeof page === 'number' && Number.isSafeInteger(page) && page > 0 ? page : null
  )
}

/** An invoice naming an order the portal history does not hold rebuilds that order from its lines. */
function isMissingFromPortalHistory(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  analysis: PegolottiInvoiceAnalysis
): boolean {
  const reference = analysis.orderReference?.trim()
  return (
    !!reference &&
    !db
      .prepare(`
    SELECT 1 FROM supplierOrders
    WHERE supplierId = ? AND source = 'portal' AND upper(trim(reference)) = upper(?)
  `)
      .get(supplierId, reference)
  )
}

/** Once the portal history lists an order rebuilt from its invoice, the portal row replaces it. */
export function retireReconstructedOrdersListedOnPortal(
  db: Database,
  supplierId: PegolottiSupplierId
): void {
  db.prepare(`
    DELETE FROM supplierOrders AS reconstructed
    WHERE reconstructed.supplierId = ? AND reconstructed.source = 'invoice'
      AND EXISTS (
        SELECT 1 FROM supplierInvoiceAnalyses AS analysis
        JOIN supplierOrders AS portal
          ON portal.supplierId = analysis.supplierId AND portal.source = 'portal'
            AND upper(trim(portal.reference))
              = upper(trim(json_extract(analysis.result, '$.orderReference')))
        WHERE analysis.supplierId = reconstructed.supplierId
          AND analysis.invoiceId = reconstructed.sourceInvoiceId
      )
  `).run(supplierId)
}

export function restoreMissingSupplierInvoiceOrders(
  db: Database,
  supplierIds: readonly PegolottiSupplierId[]
): void {
  for (const supplierId of supplierIds) {
    const missing = db
      .prepare(`
      SELECT invoice.id, invoice.number, invoice.issuedOn, invoice.fileName, invoice.source,
        analysis.result
      FROM invoices AS invoice
      LEFT JOIN supplierInvoiceAnalyses AS analysis
        ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
      LEFT JOIN supplierOrders AS reconstructed
        ON reconstructed.supplierId = invoice.supplierId AND reconstructed.id = 'invoice-' || invoice.id
      WHERE invoice.supplierId = ? AND reconstructed.id IS NULL AND (
        json_extract(analysis.result, '$.documentType') = 'invoice'
        OR (analysis.invoiceId IS NOT NULL AND json_extract(analysis.result, '$.documentType') IS NULL
          AND (invoice.source = 'portal' OR json_extract(analysis.result, '$.number') IS NOT NULL))
        OR (analysis.invoiceId IS NULL AND invoice.source = 'portal' AND EXISTS (
          SELECT 1 FROM supplierInvoiceAnalysisFailures AS failure
          WHERE failure.supplierId = invoice.supplierId AND failure.invoiceId = invoice.id
        ))
      )
    `)
      .all(supplierId)
    for (const invoice of missing) {
      if (typeof invoice.result !== 'string') {
        writePlaceholderSupplierOrder(db, supplierId, String(invoice.id))
        continue
      }
      writeReconstructedSupplierOrder(
        db,
        supplierId,
        String(invoice.id),
        invoice,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this column is only written from a validated analysis.
        JSON.parse(invoice.result) as PegolottiInvoiceAnalysis,
        'invoice'
      )
    }
  }
}

export function parkUnreadSupplierInvoice(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  failure: SupplierInvoiceAnalysisFailure,
  orderSource?: PegolottiOrderSource
): boolean {
  const parked = parkSupplierInvoiceAnalysis(db, supplierId, failure)
  if (parked && orderSource === 'invoice') {
    restoreMissingSupplierInvoiceOrders(db, [supplierId])
  }
  return parked
}

export function reconstructNewInvoiceSource(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  invoice: SourceInvoice & { source?: unknown },
  analysis: PegolottiInvoiceAnalysis,
  analysisJson: string,
  sourceHash?: string,
  orderSource?: PegolottiOrderSource
): void {
  if (
    orderSource !== 'invoice' &&
    (orderSource !== 'portal' || !isMissingFromPortalHistory(db, supplierId, analysis))
  ) {
    return
  }
  const previous =
    sourceHash === undefined
      ? null
      : db
          .prepare(`
    SELECT source, detailsStatus FROM supplierOrders WHERE supplierId = ? AND id = ?
  `)
          .get(supplierId, `invoice-${invoiceId}`)
  const pages = writeReconstructedSupplierOrder(
    db,
    supplierId,
    invoiceId,
    invoice,
    analysis,
    orderSource
  )
  if (
    sourceHash !== undefined &&
    (!previous || previous.source === 'invoice') &&
    (invoice.source === 'manual' || invoice.source === 'portal')
  ) {
    recordInvoiceReconstructionProof(db, {
      supplierId,
      invoiceId,
      source: invoice.source,
      sourceHash,
      analysisJson,
      pages,
      previouslyReconstructed: previous?.detailsStatus === 'available'
    })
  }
}
