import { expect, it, vi } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import { compareCurrentStoreOffers, readStoreOfferComparison } from './store-offer-comparisons'
import type { SupplierDispatchOffer } from './supplier-adapter'

const product = { id: 'farine', name: 'Farine', unit: 'kg', createdAt: '2026-11-18' } as const
const current: PegolottiCatalogueProduct = {
  id: 'farine-a',
  supplierId: 'metro',
  reference: 'FARINE-2',
  name: 'Farine à pain',
  observedAt: '2026-11-19T12:00:00Z',
  packaging: '2 kg',
  amountCents: 1099,
  taxBasis: 'HT',
  availability: 'available'
}
const terms: SupplierDispatchOffer = {
  product: current,
  vatRate: 5.5,
  stockPacks: 4,
  availableOn: '2026-11-19',
  deliveryOn: '2026-11-20',
  validThrough: '2026-11-20'
}
const link: PegolottiStoreOfferLink = {
  id: 'approved',
  supplierId: current.supplierId,
  supplierProductId: current.id,
  kind: 'exact',
  quantityPerPack: 2,
  linkedAt: '2026-11-18',
  endedAt: null,
  provenance: 'manual',
  packagingChanged: false,
  offer: current,
  offerWhenLinked: current
}

it('transports a published measure separately from format without inferring sale-pack conversion', () => {
  const measured = {
    ...current,
    packaging: null,
    format: null,
    attributes: [{ name: 'Poids publié', value: '130g' }]
  }
  const measuredLink = {
    ...link,
    offer: measured,
    offerWhenLinked: measured,
    quantityPerPack: null
  }
  const result = readStoreOfferComparison(
    { product, offers: [measuredLink] },
    [{ ...terms, product: measured }],
    '2026-11-19'
  )
  expect(result.rows).toMatchObject([
    {
      format: null,
      measurements: [{ key: 'publishedWeight', unit: 'g', value: 130, status: 'observed' }],
      packQuantity: null,
      unitPrice: null
    }
  ])
})

it('compares the qualified pack without rounding and keeps a previous observation separate', () => {
  const historical = {
    ...current,
    supplierId: 'bullays',
    observedAt: '2026-11-15T12:00:00Z'
  } as const
  const other = {
    ...link,
    id: 'substitute',
    kind: 'alternative',
    supplierId: historical.supplierId,
    offer: historical,
    offerWhenLinked: historical
  } as const
  const result = readStoreOfferComparison(
    { product, offers: [link, other, { ...link, id: 'ended', endedAt: '2026-11-18' }] },
    [terms, { ...terms, product: historical }],
    '2026-11-19'
  )
  expect(result.rows).toMatchObject([
    {
      id: 'approved',
      observedAmountCents: 1099,
      unitPrice: 5.495,
      taxBasis: 'HT',
      availability: 'available',
      missing: []
    },
    {
      id: 'substitute',
      kind: 'alternative',
      observedAmountCents: 1099,
      availability: 'unknown',
      unitPrice: null,
      missing: ['confirmation du jour']
    }
  ])
})

it('keeps the catalogue price without treating a missing reference or stock proof as available', () => {
  const removed = {
    ...link,
    id: 'removed',
    offer: null,
    supplierProductId: 'removed-sku',
    offerWhenLinked: { ...current, id: 'removed-sku' }
  }
  const noPack = { ...link, id: 'no-pack', quantityPerPack: null }
  const rows = readStoreOfferComparison(
    { product, offers: [link, removed, noPack] },
    [{ ...terms, stockPacks: null }],
    '2026-11-19'
  ).rows
  expect(rows).toMatchObject([
    { observedAmountCents: 1099, availability: 'unknown', missing: ['stock en colis'] },
    { availability: 'unknown', missing: ['référence absente du catalogue'] },
    { availability: 'unknown', missing: ['quantité par colis à confirmer'] }
  ])
  expect(rows.some(({ selection }) => selection)).toBe(false)
})

it('withholds a unit price for a changed or ambiguous pack', () => {
  const changed = readStoreOfferComparison(
    { product, offers: [link] },
    [{ ...terms, product: { ...current, packaging: '3 kg' } }],
    '2026-11-19'
  )
  expect(changed.rows).toMatchObject([
    { unitPrice: null, packQuantity: null, missing: ['conditionnement à confirmer'] }
  ])
  const duplicates = readStoreOfferComparison(
    { product, offers: [link] },
    [terms, { ...terms, product: { ...current, amountCents: 1199 } }],
    '2026-11-19'
  )
  expect(duplicates.rows).toMatchObject([
    { unitPrice: null, missing: ['confirmation fournisseur'] }
  ])
  const soldOut = readStoreOfferComparison(
    { product, offers: [link] },
    [{ ...terms, stockPacks: 0 }],
    '2026-11-19'
  )
  expect(soldOut.rows).toMatchObject([
    { unitPrice: null, availability: 'unavailable', missing: ['disponibilité'] }
  ])
})

it('does not normalize a conflicted measurement even when the previous approved label is unchanged', () => {
  const conflicted: PegolottiCatalogueProduct = {
    ...current,
    measurements: [
      {
        key: 'netWeight',
        unit: 'g',
        value: null,
        status: 'conflict',
        sources: [
          { name: 'Poids net', value: '2 kg' },
          { name: 'Poids net produit', value: '3 kg' }
        ]
      }
    ]
  }
  const comparison = readStoreOfferComparison(
    { product, offers: [{ ...link, offer: conflicted, offerWhenLinked: conflicted }] },
    [{ ...terms, product: conflicted }],
    '2026-11-19'
  )
  expect(comparison.rows[0]).toMatchObject({ unitPrice: null, packQuantity: null })
})

it('can prepare a proven Bullay’s pack while the delivery date remains unknown', () => {
  const item = { ...current, supplierId: 'bullays' as const }
  const store = { ...product, id: '2a8a3567-7f47-43d8-a950-a61b351e2071' }
  const approved = {
    ...link,
    id: '50f40dd7-12a8-43cf-9b8e-b729cd406ec1',
    supplierId: item.supplierId,
    offer: item,
    offerWhenLinked: item
  }
  const fact = { ...terms, product: item, deliveryOn: null }
  expect(
    readStoreOfferComparison({ product: store, offers: [approved] }, [fact], '2026-11-19').rows
  ).toMatchObject([
    {
      unitPrice: null,
      missing: ['date de réception'],
      selection: {
        kind: 'basket-draft-reference',
        reference: {
          supplierId: 'bullays',
          supplierProductId: 'farine-a',
          unit: 'kg',
          quantityPerPack: 2
        }
      }
    }
  ])
  const uncertain = { ...fact, stockPacks: null }
  expect(
    readStoreOfferComparison({ product: store, offers: [approved] }, [uncertain], '2026-11-19')
      .rows[0]?.selection
  ).toBeUndefined()
})

it('discards a supplier reply delivered after switching profiles', async () => {
  let active = true
  const store = { product: vi.fn(() => ({ product, offers: [link], history: [] })) }
  const commerce = {
    readDispatchOffers: vi.fn(async () => {
      active = false
      return [terms]
    })
  }
  await expect(
    compareCurrentStoreOffers(product.id, store, commerce, () => active)
  ).rejects.toThrow('L’article ou le profil a changé.')
  expect(commerce.readDispatchOffers).toHaveBeenCalledExactlyOnceWith(
    'metro',
    [current],
    expect.any(Function)
  )
})

it('checks only the accepted receipt’s exact catalogue reference in the current store article', async () => {
  const store = {
    product: vi.fn(() => ({
      product,
      offers: [
        link,
        {
          ...link,
          id: 'other',
          supplierId: 'bullays' as const,
          supplierProductId: 'other-sku',
          offer: { ...current, id: 'other-sku', supplierId: 'bullays' as const }
        }
      ],
      history: []
    }))
  }
  const commerce = { readDispatchOffers: vi.fn(async () => [terms]) }
  const result = await compareCurrentStoreOffers(product.id, store, commerce, () => true, {
    supplierId: 'metro',
    supplierProductId: 'farine-a'
  })
  expect(commerce.readDispatchOffers).toHaveBeenCalledExactlyOnceWith(
    'metro',
    [current],
    expect.any(Function)
  )
  expect(result.rows.map(({ id }) => id)).toEqual(['approved'])
})
