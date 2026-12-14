import {
  isPegolottiConnectorId,
  type PegolottiInvoiceAnalysis,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'
import { readInvoiceLayout } from './invoice-layout-reader'
import { connectorInvoiceReading } from './odoo-invoice-layout'
import { unavailable } from './supplier-invoice-text'

export function readOdooSupplierInvoice(
  invoiceIssuer: string,
  text: string,
  override?: PegolottiInvoiceLayout
): PegolottiInvoiceAnalysis {
  const reading = connectorInvoiceReading({ version: 2, invoiceIssuer, invoiceLayout: override })
  return reading ? readInvoiceLayout(reading.layout, text, reading.aliases) : unavailable()
}

/** Reads only with the supplier's declared layout; a supplier never borrows another's. */
export function parseSupplierInvoice(
  _supplierId: PegolottiLiveSupplierId,
  text: string,
  headers: readonly string[] = [],
  layout?: PegolottiInvoiceLayout
): PegolottiInvoiceAnalysis {
  return layout ? readInvoiceLayout(layout, text, headers) : unavailable()
}

/** A connector's invoice that its layout cannot read, or reads without any line. */
export function hasUnknownInvoiceColumns(
  supplierId: PegolottiLiveSupplierId,
  text: string,
  analysis: PegolottiInvoiceAnalysis
): boolean {
  return (
    isPegolottiConnectorId(supplierId) &&
    /\S/u.test(text) &&
    (analysis.status === 'unavailable' ||
      (analysis.documentType === 'invoice' &&
        analysis.number !== null &&
        analysis.totalHtCents !== null &&
        !analysis.lines.length))
  )
}
