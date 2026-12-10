import { expect, it } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { contradictoryStoreMatchIdentity } from './restaurant-product-match-identity'

const reference: PegolottiCatalogueProduct = {
  supplierId: 'bullays',
  id: 'cheese',
  name: 'Bouchées fromage 1 kg',
  brand: 'Maison A',
  observedAt: '2026-12-10T00:00:00Z'
}

it('recognizes the published brand attribute when a supplier title abbreviates the brand', () => {
  expect(
    contradictoryStoreMatchIdentity(
      reference,
      {
        ...reference,
        brand: null,
        name: 'Bouchées fromage MA 1 kg',
        attributes: [{ name: 'Marque commerciale', value: 'Maison A' }]
      },
      'identique'
    )
  ).toBeNull()
  expect(
    contradictoryStoreMatchIdentity(reference, { ...reference, brand: 'Maison-A' }, 'identique')
  ).toBeNull()
})

it('keeps contradictory brands and unsupported abbreviations separate despite incidental mentions', () => {
  for (const offer of [
    { ...reference, brand: 'Maison B', description: 'Une alternative à Maison A.' },
    {
      ...reference,
      attributes: [{ name: 'Marque', value: 'Maison B' }]
    },
    { ...reference, brand: null, name: 'Bouchées MA 1 kg', description: 'Maison A' },
    { ...reference, brand: null, name: 'Maison Autre Bouchées fromage 1 kg' }
  ]) {
    expect(contradictoryStoreMatchIdentity(reference, offer, 'identique')).not.toBeNull()
  }
  expect(
    contradictoryStoreMatchIdentity(
      reference,
      { ...reference, brand: null, name: 'MAISON-A Bouchées fromage 1 kg' },
      'identique'
    )
  ).toBeNull()
})
