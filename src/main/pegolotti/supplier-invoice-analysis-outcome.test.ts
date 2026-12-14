import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import { supplierInvoiceAnalysisIssue } from './supplier-invoice-analysis-outcome'

const unavailable: PegolottiInvoiceAnalysis = {
  status: 'unavailable',
  documentType: null,
  number: null,
  issuedOn: null,
  totalHtCents: null,
  totalTtcCents: null,
  lines: []
}

it('keeps a hand upload to a portal connector out of the layout repair', () => {
  const drift = { layoutDrift: true, analysis: unavailable }
  expect(
    supplierInvoiceAnalysisIssue({ ...drift, source: 'manual', invoiceImport: 'portal' })
  ).toBe('invoice-unreadable')
  expect(
    supplierInvoiceAnalysisIssue({ ...drift, source: 'portal', invoiceImport: 'portal' })
  ).toBe('incompatible-response')
  expect(
    supplierInvoiceAnalysisIssue({ ...drift, source: 'manual', invoiceImport: 'manual' })
  ).toBe('incompatible-response')
})

it('reports a re-read only when its outcome differs from the stored analysis', () => {
  const read = { layoutDrift: true, analysis: unavailable, source: 'portal' } as const
  const stored = (number: string | null) => JSON.stringify({ ...unavailable, number })
  expect(
    supplierInvoiceAnalysisIssue({ ...read, invoiceImport: 'portal', storedResult: stored(null) })
  ).toBe('unchanged')
  expect(
    supplierInvoiceAnalysisIssue({ ...read, invoiceImport: 'portal', storedResult: stored('F-1') })
  ).toBe('incompatible-response')
})
