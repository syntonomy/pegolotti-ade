import { expect, it } from 'vitest'
import { parseSupplierInvoice } from './supplier-invoice-parser'

const bullaysInvoice = `--- page 1 ---
Montant hors taxes 25,00 €
TVA 5,5% 1,38 €
Total 26,38 €
Facture FC/2026/314
Date de facturation
15/10/2026
Description Quantité Prix unitaire Taxes Montant
[SAUCE-52] Sauce tomate 2,00 Unité(s) 12,500000 5.5% 25,00 €
FRAIS DE TRANSPORT 1,00 Unité(s) 0,000000 20.0% 0,00 €
Conditions de règlement : Comptant
Bullays Distribution`

it('keeps the visible Bullay invoice lines and proves their HT basis against the subtotal', () => {
  expect(parseSupplierInvoice('bullays', bullaysInvoice)).toMatchObject({
    status: 'complete',
    documentType: 'invoice',
    number: 'FC/2026/314',
    issuedOn: '2026-10-15',
    totalHtCents: 2500,
    totalTtcCents: 2638,
    lines: [
      {
        page: 1,
        reference: 'SAUCE-52',
        name: 'Sauce tomate',
        quantity: 2,
        billingUnit: 'Unité(s)',
        unitPriceCents: 1250,
        totalCents: 2500,
        taxBasis: 'HT'
      },
      { page: 1, reference: null, name: 'FRAIS DE TRANSPORT', totalCents: 0, taxBasis: 'HT' }
    ]
  })
  const incomplete = bullaysInvoice.replace(
    'Conditions de règlement',
    'Réduction du prix de 1.20 € 1.20\nConditions de règlement'
  )
  expect(parseSupplierInvoice('bullays', incomplete)).toMatchObject({
    status: 'partial',
    lines: [
      { totalCents: 2500, taxBasis: null },
      { totalCents: 0, taxBasis: null }
    ]
  })
})

it('recognizes the duplicated labels and unitless rows from older Bullay PDFs', () => {
  const legacy = `--- page 1 ---
Facture FC/2026/215
Date de la facture :Date de la facture :
04/09/2026
DESCRIPTIONDESCRIPTION QUANTITÉQUANTITÉ PRIX UNITAIREPRIX UNITAIRE TAXESTAXES MONTANTMONTANT
Sauce tomate 5,00 6,4020 TVA 5,5% 32,01 €
Montant HTMontant HT 32,01 €
TVA 5.5% sur 32,01 € 1,76 €
TotalTotal 33,77 €
Bullays Distribution`
  expect(parseSupplierInvoice('bullays', legacy)).toMatchObject({
    status: 'complete',
    number: 'FC/2026/215',
    issuedOn: '2026-09-04',
    totalHtCents: 3201,
    totalTtcCents: 3377,
    lines: [
      {
        page: 1,
        reference: null,
        name: 'Sauce tomate',
        quantity: 5,
        unitPriceCents: null,
        unitPriceDecimal: '6.4020',
        totalCents: 3201,
        taxBasis: 'HT'
      }
    ]
  })
})

const halalCreditNote = `--- page 1 ---
AVOIR FOURNISSEUR
Fournisseur : HALAL FOOD SERVICE
Date : 16/10/2026
Numero : AV-26-310
Reference
fournisseur
Designation / Conditionnement Prix du colis HT Total HT
SAUCE52 Sauce tomate
Unite facturee : Carton
-2 12,50 EUR -25,00 EUR
MARCHANDISES HT : -25,00 EUR
TOTAL HT : -25,00 EUR
TVA 5,5 % : -1,38 EUR
TOTAL TTC : -26,38 EUR`

it('keeps explicitly labeled HT amounts and signed quantities on an HFS credit note', () => {
  expect(parseSupplierInvoice('halal-food-service', halalCreditNote)).toMatchObject({
    status: 'complete',
    documentType: 'credit-note',
    number: 'AV-26-310',
    issuedOn: '2026-10-16',
    totalHtCents: -2500,
    totalTtcCents: -2638,
    lines: [
      {
        page: 1,
        reference: 'SAUCE52',
        name: 'Sauce tomate',
        quantity: -2,
        billingUnit: 'Carton',
        unitPriceCents: 1250,
        totalCents: -2500,
        taxBasis: 'HT'
      }
    ]
  })
  const order = halalCreditNote.replace('AVOIR FOURNISSEUR', 'BON DE COMMANDE')
  expect(parseSupplierInvoice('halal-food-service', order)).toMatchObject({
    status: 'unavailable',
    documentType: null,
    lines: []
  })
})
