import { expect, it } from 'vitest'
import { readPegolottiCatalogueProduct } from './product-measurements'

it('keeps raw facts and recognizes aliases without mixing net, drained and bag weights', () => {
  const attributes = [
    { name: 'P. net', value: '1,2 kg' },
    { name: 'Poids net produit', value: '1200 g' },
    { name: 'P. égoutté', value: '700 g' },
    { name: 'Poids égoutté', value: '750 g' },
    { name: 'Poids du colis', value: '6 kg' },
    { name: 'Volume net', value: '12' }
  ]
  const product = readPegolottiCatalogueProduct(JSON.stringify({ attributes }))
  expect(product.attributes).toEqual(attributes)
  expect(product.measurements).toMatchObject([
    { key: 'netWeight', unit: 'g', value: 1200, status: 'observed' },
    { key: 'drainedWeight', unit: 'g', value: null, status: 'conflict' },
    { key: 'netVolume', unit: 'ml', value: null, status: 'unknown' }
  ])
})
