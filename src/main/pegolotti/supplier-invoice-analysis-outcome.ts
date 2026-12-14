import type { PegolottiInvoice, PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import type { SupplierIdentity } from './supplier-adapter'

/** The log code of an analysed invoice; only the connector's own documents report layout drift. */
export function supplierInvoiceAnalysisIssue({
  layoutDrift,
  analysis,
  source,
  invoiceImport,
  storedResult
}: {
  layoutDrift: boolean
  analysis: PegolottiInvoiceAnalysis
  source: PegolottiInvoice['source']
  invoiceImport: SupplierIdentity['invoiceImport']
  storedResult?: string
}): 'incompatible-response' | 'invoice-unreadable' | 'unchanged' | null {
  if (!layoutDrift && analysis.status === 'complete') {
    return null
  }
  // A re-read reaching the stored outcome again was already reported under an earlier build.
  if (storedResult !== undefined && sameOutcome(JSON.parse(storedResult), analysis)) {
    return 'unchanged'
  }
  // A hand upload to a portal connector may come from anywhere: the user fixes it, not a repair.
  return layoutDrift && !(source === 'manual' && invoiceImport === 'portal')
    ? 'incompatible-response'
    : 'invoice-unreadable'
}

const sameOutcome = (
  stored: Partial<PegolottiInvoiceAnalysis>,
  { status, documentType, number }: PegolottiInvoiceAnalysis
) =>
  stored.status === status &&
  (stored.documentType ?? null) === documentType &&
  (stored.number ?? null) === number
