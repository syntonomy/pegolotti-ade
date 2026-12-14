import { expect, it } from 'vitest'
import { readInvoiceLayout } from './invoice-layout-reader'
import { labelThenAmountsInvoice } from './invoice-layout-samples.test-fixture'

it('reads label-then-amounts rows with their billing unit, order reference and HT basis', () => {
  expect(readInvoiceLayout(labelThenAmountsInvoice.layout, labelThenAmountsInvoice.text)).toEqual({
    status: 'complete',
    documentType: 'invoice',
    number: 'FAC/0042',
    orderReference: 'COMMANDE42',
    issuedOn: '2026-10-25',
    totalHtCents: 2490,
    totalTtcCents: 2627,
    lines: [
      {
        page: 1,
        reference: 'RIZ42',
        name: 'Riz basmati 5 kg',
        billingUnit: 'sac',
        quantity: 2,
        unitPriceCents: 1245,
        totalCents: 2490,
        taxBasis: 'HT'
      }
    ]
  })
})
