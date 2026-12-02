import { expect, it } from 'vitest'
import { readPegolottiCatalogueAttributes } from './pegolotti-product-attributes'

it('groups documented aliases and preserves the source fields', () => {
  const attributes = [
    { name: 'Brand name', value: 'Maison LE GOÛT' },
    { name: 'Pays d’origine', value: 'FR' },
    { name: 'Country of origin', value: 'France' },
    { name: 'Storage condition', value: 'chilled' },
    { name: 'Mode de conservation', value: 'Réfrigéré' },
    { name: 'Fabricant', value: 'Un autre nom' }
  ]
  const product = { brand: 'Maison Le Goût', attributes }
  expect(readPegolottiCatalogueAttributes(product)).toEqual([
    {
      key: 'brand',
      status: 'observed',
      value: 'Maison Le Goût',
      sources: [{ name: 'Marque de la fiche', value: 'Maison Le Goût' }, attributes[0]]
    },
    {
      key: 'origin',
      status: 'observed',
      value: 'France',
      sources: [attributes[1], attributes[2]]
    },
    {
      key: 'storage',
      status: 'observed',
      value: 'Réfrigéré',
      sources: [attributes[3], attributes[4]]
    }
  ])
  expect(product.attributes).toHaveLength(6)
  expect(product.attributes[1]).toEqual({ name: 'Pays d’origine', value: 'FR' })
})

it('does not pick an origin when sources disagree or infer a storage mode from temperature', () => {
  const evidence = readPegolottiCatalogueAttributes({
    attributes: [
      { name: 'Origine', value: 'France' },
      { name: 'Pays d’origine', value: 'Inde' },
      { name: 'Conservation', value: 'entre 2 et 8 °C' }
    ]
  })
  expect(evidence).toMatchObject([
    { key: 'origin', status: 'conflict', value: null },
    { key: 'storage', status: 'unknown', value: null }
  ])
})
