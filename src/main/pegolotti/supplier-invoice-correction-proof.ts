import { createHash } from 'node:crypto'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import {
  PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT,
  pegolottiInvoiceReviewLineSchema
} from '../../shared/pegolotti-invoice-review'

export type SupplierInvoiceCorrectionCandidate = {
  analysis: PegolottiInvoiceAnalysis
  pages: number
  parserVersion: number
  parserProfile: string | null
}

export function invoiceCorrectionDigest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function supplierInvoiceCorrectionCandidateHash(
  candidate: SupplierInvoiceCorrectionCandidate
) {
  const { analysis, pages, parserVersion, parserProfile } = candidate
  return invoiceCorrectionDigest(JSON.stringify({ analysis, pages, parserVersion, parserProfile }))
}

export function supplierInvoiceProofLines(
  { analysis, pages }: SupplierInvoiceCorrectionCandidate,
  recorded?: PegolottiInvoiceAnalysis
) {
  const occurrences = new Map<string, number>()
  for (const line of recorded?.lines ?? []) {
    const key = JSON.stringify(line)
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1)
  }
  return analysis.lines
    .map((line, index) => ({ candidateLine: index + 1, line }))
    .filter(
      ({ line }) =>
        Boolean(line.name.trim()) &&
        Number.isSafeInteger(line.page) &&
        line.page > 0 &&
        line.page <= pages &&
        pegolottiInvoiceReviewLineSchema.safeParse(line).success
    )
    .filter(({ line }) => {
      const key = JSON.stringify(line)
      const count = occurrences.get(key) ?? 0
      if (count === 0) {
        return true
      }
      occurrences.set(key, count - 1)
      return false
    })
    .slice(0, PEGOLOTTI_INVOICE_REVIEW_LINE_LIMIT)
}
