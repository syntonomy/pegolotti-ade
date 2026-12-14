import { expect, it } from 'vitest'
import { supplierInvoiceAnalysisIssue } from './supplier-invoice-analysis-outcome'

it('keeps a hand upload to a portal connector out of the layout repair', () => {
  const drift = { layoutDrift: true, status: 'unavailable' } as const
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
