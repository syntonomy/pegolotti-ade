import type {
  PegolottiInvoiceAnalysis,
  PegolottiLiveSupplierId,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { recordInvoiceReconstructionProof } from './supplier-invoice-reconstruction-proof'
import { writeSupplierOrders } from './supplier-orders'

type SourceInvoice = { number?: unknown; issuedOn?: unknown; fileName?: unknown }

function writeReconstructedSupplierOrder(
  db: Database,
  supplierId: PegolottiSupplierId,
  invoiceId: string,
  invoice: SourceInvoice,
  analysis: PegolottiInvoiceAnalysis
): (number | null)[] {
  const id = `invoice-${invoiceId}`
  if (analysis.documentType !== 'invoice') {
    db.prepare(
      `DELETE FROM supplierOrders WHERE supplierId = ? AND id = ? AND source = 'invoice'`
    ).run(supplierId, id)
    return []
  }

  const lines = analysis.lines.filter(({ quantity }) => quantity === null || quantity >= 0)
  const number = analysis.number ?? (typeof invoice.number === 'string' ? invoice.number : null)
  writeSupplierOrders(db, supplierId, [
    {
      id,
      reference: number ? `Facture ${number}` : String(invoice.fileName ?? 'Facture PDF'),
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
export function isMissingFromPortalHistory(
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
      SELECT invoice.id, invoice.number, invoice.issuedOn, invoice.fileName, analysis.result
      FROM invoices AS invoice
      JOIN supplierInvoiceAnalyses AS analysis
        ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
      LEFT JOIN supplierOrders AS reconstructed
        ON reconstructed.supplierId = invoice.supplierId AND reconstructed.id = 'invoice-' || invoice.id
      WHERE invoice.supplierId = ? AND reconstructed.id IS NULL
        AND json_extract(analysis.result, '$.documentType') = 'invoice'
    `)
      .all(supplierId)
    for (const invoice of missing) {
      writeReconstructedSupplierOrder(
        db,
        supplierId,
        String(invoice.id),
        invoice,
        JSON.parse(String(invoice.result)) as PegolottiInvoiceAnalysis
      )
    }
  }
}

export function reconstructNewInvoiceSource(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  invoice: SourceInvoice & { source?: unknown },
  analysis: PegolottiInvoiceAnalysis,
  analysisJson: string,
  sourceHash?: string
): void {
  const previous =
    sourceHash === undefined
      ? null
      : db
          .prepare(`
    SELECT source, detailsStatus FROM supplierOrders WHERE supplierId = ? AND id = ?
  `)
          .get(supplierId, `invoice-${invoiceId}`)
  const pages = writeReconstructedSupplierOrder(db, supplierId, invoiceId, invoice, analysis)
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
