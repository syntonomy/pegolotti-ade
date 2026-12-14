import { expect, it } from 'vitest'
import { pegolottiInvoiceLayoutSchema } from '../../shared/pegolotti-connector-invoice-layout'
import { connectorManifestIssues } from './connector-manifest-issue-report'

it('names invoice layout fields and constraints without echoing the input', () => {
  const parsed = pegolottiInvoiceLayoutSchema.safeParse({
    revision: 1,
    issuer: 'Maison Fictive',
    headings: { invoice: ['Facture'] },
    dateLabel: ['Date'],
    totals: { ht: ['Total HT'], ttc: ['Total TTC'] },
    lines: {
      header: ['Désignation secrète'],
      columns: ['name', 'quantity', 'total'],
      rowShape: 'single-line',
      end: [],
      taxBasis: 'HT'
    }
  })
  expect(parsed.success).toBe(false)
  const issues = connectorManifestIssues(parsed.error?.issues ?? [])
  expect(issues).toEqual([
    { path: ['lines', 'header'], code: 'too_small', message: 'too_small min 2' }
  ])
})
