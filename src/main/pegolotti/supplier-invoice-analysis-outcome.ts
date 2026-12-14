import type { PegolottiInvoice, PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import type { SupplierIdentity } from './supplier-adapter'

/** The log code of an analysed invoice; only the connector's own documents report layout drift. */
export function supplierInvoiceAnalysisIssue({
  layoutDrift,
  status,
  source,
  invoiceImport
}: {
  layoutDrift: boolean
  status: PegolottiInvoiceAnalysis['status']
  source: PegolottiInvoice['source']
  invoiceImport: SupplierIdentity['invoiceImport']
}): 'incompatible-response' | 'invoice-unreadable' | null {
  // A hand upload to a portal connector may come from anywhere: the user fixes it, not a repair.
  if (layoutDrift && !(source === 'manual' && invoiceImport === 'portal')) {
    return 'incompatible-response'
  }
  return layoutDrift || status !== 'complete' ? 'invoice-unreadable' : null
}
