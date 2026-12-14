import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'

/** The invoiceLayout fields a read did not establish, named as the contract names them. */
export function invoiceLayoutReadGaps(analysis: PegolottiInvoiceAnalysis): string[] {
  if (analysis.status === 'complete') {
    return []
  }
  if (!analysis.documentType || !analysis.number) {
    return ['issuer', 'headings', 'numberLabel']
  }
  const gaps = [
    !analysis.issuedOn && 'dateLabel',
    analysis.totalHtCents === null && 'totals.ht',
    analysis.totalTtcCents === null && 'totals.ttc',
    !analysis.lines.length && 'lines.header'
  ].filter((gap): gap is string => Boolean(gap))
  // Every field was found, so the rows did not add up to the declared subtotal.
  return gaps.length ? gaps : ['lines']
}
