import { expect, it } from 'vitest'
import { readInvoiceLayout } from './invoice-layout-reader'
import {
  discountNoteInvoice,
  doubledLabelInvoice
} from './invoice-layout-report-variants.test-fixture'
import { labelThenAmountsInvoice, odooStandardInvoice } from './invoice-layout-samples.test-fixture'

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

it('keeps reading every header edition of a layout copied from the stock one', () => {
  const english = odooStandardInvoice.text
    .replace('Facture', 'Invoice')
    .replace('Date de facturation', 'Invoice Date')
    .replace(
      'Description Quantité Prix unitaire Taxes Montant',
      'Description Quantity Unit Price Taxes Amount'
    )
    .replace('Montant hors taxes', 'Untaxed Amount')
  const copied = structuredClone(odooStandardInvoice.layout)
  expect(readInvoiceLayout(copied, english)).toMatchObject({
    status: 'complete',
    totalHtCents: 2490
  })
  expect(readInvoiceLayout(copied, odooStandardInvoice.text).lines).toHaveLength(1)
})

it('reads amount-like notes and doubled labels of older reports when rows reconcile', () => {
  const discount = readInvoiceLayout(discountNoteInvoice.layout, discountNoteInvoice.text)
  expect(discount).toMatchObject({ status: 'complete', totalHtCents: 7380, totalTtcCents: 7786 })
  expect(discount.lines.map(({ totalCents, taxBasis }) => [totalCents, taxBasis])).toEqual([
    [6380, 'HT'],
    [1000, 'HT']
  ])
  const doubled = readInvoiceLayout(doubledLabelInvoice.layout, doubledLabelInvoice.text)
  expect(doubled).toMatchObject({
    status: 'complete',
    number: 'FAC/2026/0007',
    issuedOn: '2026-01-03',
    totalHtCents: 1200,
    totalTtcCents: 1266
  })
  expect(doubled.lines).toHaveLength(2)
})

it('accepts one typo in a long issuer word, never in short words or a lone name', () => {
  const read = (issuer: string, printed: string) =>
    readInvoiceLayout(
      { ...doubledLabelInvoice.layout, issuer },
      doubledLabelInvoice.text.replace('DISTRIBUTION PRIMEUR FICTIF', printed)
    ).status
  expect(read('Primeur Fictif Distribution', 'DISTRIBITION PRIMEUR FICTIF')).toBe('complete')
  expect(read('Primeur Fictif Distribution', 'DISTRIBUTION PRIMEUR FICTIV')).toBe('unavailable')
  expect(read('Primeur Fictif Distribution', 'DISTRIBITION PRIMEUR FICTIV')).toBe('unavailable')
  expect(read('Distribution', 'DISTRIBITION')).toBe('unavailable')
})
