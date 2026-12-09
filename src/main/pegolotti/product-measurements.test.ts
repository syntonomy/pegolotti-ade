import { expect, it } from 'vitest'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'
import { pegolottiCatalogueFormat } from '../../shared/pegolotti-product-measurements'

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

it('retains published weight and volume as structured facts without declaring them net or a sale pack', () => {
  const product = readPegolottiCatalogueProduct(
    JSON.stringify({
      supplierId: 'connector-1234567890abcdef',
      format: null,
      attributes: [
        { name: 'Poids publié', value: '130g' },
        { name: 'Poids net', value: '120 g' },
        { name: 'Poids brut', value: '0,15 kg' },
        { name: 'Volume publié', value: '33 cl' }
      ]
    })
  )
  expect(product.measurements).toMatchObject([
    { key: 'netWeight', unit: 'g', value: 120, status: 'observed' },
    { key: 'grossWeight', unit: 'g', value: 150, status: 'observed' },
    { key: 'publishedWeight', unit: 'g', value: 130, status: 'observed' },
    { key: 'publishedVolume', unit: 'ml', value: 330, status: 'observed' }
  ])
  expect(product.format).toBeNull()
  expect(catalogueStorePackQuantity(product, 'piece')).toBeNull()
  expect(catalogueStorePackQuantity(product, 'kg')).toBeNull()
})

it('keeps contradictory, approximate and unqualified measures out of the format fallback', () => {
  const contradictory = readPegolottiCatalogueProduct(
    JSON.stringify({
      attributes: [
        { name: 'Poids', value: '130 g' },
        { name: 'Poids publié', value: '140 g' }
      ]
    })
  )
  expect(contradictory.measurements).toMatchObject([
    { key: 'publishedWeight', unit: 'g', value: null, status: 'conflict' }
  ])
  expect(pegolottiCatalogueFormat(contradictory)).toBeNull()
  const ambiguous = readPegolottiCatalogueProduct(
    JSON.stringify({
      attributes: [
        { name: 'Poids publié', value: '130 g' },
        { name: 'Poids', value: 'variable' },
        { name: 'Volume publié', value: '12' }
      ]
    })
  )
  expect(ambiguous.measurements).toMatchObject([
    { key: 'publishedWeight', unit: 'g', value: null, status: 'unknown' },
    { key: 'publishedVolume', unit: 'ml', value: null, status: 'unknown' }
  ])
  expect(pegolottiCatalogueFormat(ambiguous)).toBeNull()
  const approximate = readPegolottiCatalogueProduct(
    JSON.stringify({ attributes: [{ name: 'Poids publié', value: 'environ 130 g' }] })
  )
  expect(approximate.measurements).toMatchObject([
    { key: 'publishedWeight', unit: 'g', value: null, status: 'unknown' }
  ])
})
