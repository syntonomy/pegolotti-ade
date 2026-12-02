import { expect, it } from 'vitest'
import {
  orderCataloguePurchaseLineMaterial,
  orderCatalogueReferenceMaterial
} from './supplier-order-catalogue-material-evidence'

it('keeps evidence needed to match a purchase stable across financial corrections or page moves', () => {
  const original = {
    name: 'LEVURE 500 g',
    reference: 'L-102',
    gtin: '4006381333931',
    quantity: 2,
    billingUnit: 'Colis',
    printedPackQuantity: '05,50',
    page: 2,
    unitPriceCents: 299,
    unitPriceDecimal: '2.990',
    totalCents: 598,
    taxBasis: 'TTC'
  }
  const corrected = {
    ...original,
    name: 'Levure   500 g',
    printedPackQuantity: '+5.500',
    page: 3,
    unitPriceCents: 277,
    unitPriceDecimal: '2.773',
    totalCents: 555,
    taxBasis: 'HT'
  }
  const expected = {
    name: 'levure 500 g',
    reference: 'L-102',
    gtin: '04006381333931',
    quantity: 2,
    billingUnit: 'colis',
    printedPackQuantity: '5.5'
  }
  expect(orderCataloguePurchaseLineMaterial(original)).toEqual(expected)
  expect(orderCataloguePurchaseLineMaterial(corrected)).toEqual(expected)
  expect(orderCataloguePurchaseLineMaterial({ ...corrected, printedPackQuantity: '10' })).toEqual({
    ...expected,
    printedPackQuantity: '10'
  })
})

it('keeps genuine changes of catalogue reference, variant and packaging distinct', () => {
  const first = {
    productId: 'offer-102',
    name: 'Levure',
    reference: 'l-102',
    brand: 'Maison Test',
    variant: 'Sèche',
    variantGroupId: 'catalogue-group-A',
    packaging: '2 sachets de 500 g',
    unit: 'Colis',
    gtins: ['4006381333931', '04006381333931'],
    observedAt: '2026-11-18T11:05:00Z',
    amountCents: 299
  }
  const refreshed = {
    ...first,
    name: 'LEVURE',
    observedAt: '2026-11-20T11:05:00Z',
    amountCents: 319,
    gtins: ['04006381333931']
  }
  const expected = {
    productId: 'offer-102',
    name: 'levure',
    reference: 'L-102',
    brand: 'maison test',
    variant: 'sèche',
    variantGroupId: 'catalogue-group-A',
    packaging: '2 sachets de 500 g',
    unit: 'colis',
    gtins: ['04006381333931']
  }
  expect(orderCatalogueReferenceMaterial(first)).toEqual(expected)
  expect(orderCatalogueReferenceMaterial(refreshed)).toEqual(expected)
  expect(
    orderCatalogueReferenceMaterial({
      ...refreshed,
      reference: 'L-900',
      variant: 'Fraîche',
      packaging: '1 boîte de 1 kg'
    })
  ).toEqual({
    ...expected,
    reference: 'L-900',
    variant: 'fraîche',
    packaging: '1 boîte de 1 kg'
  })
})
