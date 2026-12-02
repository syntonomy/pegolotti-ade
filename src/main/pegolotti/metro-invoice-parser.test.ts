import { expect, it } from 'vitest'
import { parseSupplierInvoice } from './supplier-invoice-parser'

const metroInvoice = `--- page 1 ---
FACTURE 1/2(001)0001/0000001
METRO France METRO NANTERRE Page : 1/2
Date facture : 03-09-2026 14:45
Code EAN Numéro Désignation Prix Qté Montant TVA Promo
article de l'article unitaire Colisage
3017620422003 0012345 SAUCE TOMATE CARTON 2KG 3,000 6 2 6,00 B
Nombre de colis : 2 Poids total : 4,000 KG Total H.T. : 6,00
Montant H.T. Taux T.V.A. Montant TVA Montant TTC
6,00 B 5,50% 0,33 6,33
-------------------------
6,00 0,33 6,33
Total à payer 5,33
EUR 5,33
--- page 2 ---
FACTURE 1/2(001)0001/0000001
METRO France METRO NANTERRE Page : 2/2
Date facture : 03-09-2026 14:45
Conditions de vente`

it('keeps the METRO article number and EAN and reads Qty separately from package size', () => {
  expect(parseSupplierInvoice('metro', metroInvoice)).toEqual({
    status: 'complete',
    documentType: 'invoice',
    number: '1/2(001)0001/0000001',
    issuedOn: '2026-09-03',
    totalHtCents: 600,
    totalTtcCents: 633,
    lines: [
      {
        page: 1,
        name: 'SAUCE TOMATE CARTON 2KG',
        reference: '0012345',
        gtin: '03017620422003',
        quantity: 2,
        printedPackQuantity: '6',
        unitPriceCents: 300,
        totalCents: 600,
        taxBasis: 'HT',
        promotion: false
      }
    ]
  })
})

it('keeps the METRO line when the fiscal totals disagree, without inferring its basis or TTC total', () => {
  const mismatched = metroInvoice.replace('6,00 0,33 6,33', '6,00 0,33 6,34')
  expect(parseSupplierInvoice('metro', mismatched)).toMatchObject({
    status: 'partial',
    totalHtCents: 600,
    totalTtcCents: null,
    lines: [{ reference: '0012345', totalCents: 600, taxBasis: null }]
  })
})

it('reads the billed weight and price when the METRO package column is empty', () => {
  const weighted = metroInvoice
    .replace('Désignation Prix', 'Désignation Poids ou⑩ Prix')
    .replace("de l'article unitaire", "de l'article VE unit.L. unitaire")
    .replace('SAUCE TOMATE CARTON 2KG 3,000 6 2 6,00 B', 'TOMME 1,2KGENV 1,050 20,330 1 21,35 B')
    .replace('Total H.T. : 6,00', 'Total H.T. : 21,35')
    .replace('6,00 B 5,50% 0,33 6,33', '21,35 B 5,50% 1,17 22,52')
    .replace('6,00 0,33 6,33', '21,35 1,17 22,52')
  expect(parseSupplierInvoice('metro', weighted)).toMatchObject({
    status: 'complete',
    lines: [
      {
        reference: '0012345',
        name: 'TOMME 1,2KGENV',
        quantity: 1.05,
        billingUnit: 'kg',
        unitPriceCents: 2033,
        totalCents: 2135,
        taxBasis: 'HT',
        promotion: false
      }
    ]
  })
  expect(parseSupplierInvoice('metro', weighted).lines[0]?.printedPackQuantity).toBeUndefined()
})

it('keeps the printed HT basis and promotion on a readable line of a partial invoice', () => {
  const partial = metroInvoice
    .replace('6,00 B\nNombre', '6,00 B P\n3017620422003 0012346 LIGNE ILLISIBLE\nNombre')
    .replace('Total H.T. : 6,00', 'Total H.T. : 7,00')
    .replace('6,00 B 5,50% 0,33 6,33', '7,00 B = 5,50% 0,39 7,39')
    .replace('6,00 0,33 6,33', '7,00 0,39 7,39')
  expect(parseSupplierInvoice('metro', partial)).toMatchObject({
    status: 'partial',
    totalHtCents: 700,
    totalTtcCents: 739,
    lines: [{ reference: '0012345', quantity: 2, totalCents: 600, taxBasis: 'HT', promotion: true }]
  })
})

it('does not give a line an HT basis if the VAT breakdown contradicts the totals', () => {
  const inconsistent = metroInvoice.replace('6,00 B 5,50% 0,33 6,33', '6,00 B = 5,50% 0,34 6,34')
  expect(parseSupplierInvoice('metro', inconsistent)).toMatchObject({
    status: 'partial',
    lines: [{ reference: '0012345', taxBasis: null, promotion: false }]
  })
})
