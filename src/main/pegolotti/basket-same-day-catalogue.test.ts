import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import { planPegolottiBasketFromCurrentEvidence } from './gpt-basket-current'
import { basketCatalogueOfferScope, collectDispatchOffers } from './gpt-dispatch-offers'
import { portalObservedDispatchCondition } from './portal-observed-dispatch-conditions'

const day = '2026-12-14'
const now = new Date(`${day}T09:00:00Z`)
const productId = '4b1f0c51-6e1a-4a43-9d0e-3c1d2b6f8a10'

function link(
  supplierId: PegolottiLiveSupplierId,
  amountCents: number,
  observedAt: string,
  prices?: PegolottiCatalogueProduct['prices']
): PegolottiStoreOfferLink {
  const offer: PegolottiCatalogueProduct = {
    prices,
    supplierId,
    id: `${supplierId}-fraisier`,
    name: 'Fraisier',
    reference: `${supplierId}-22`,
    amountCents,
    taxBasis: 'HT',
    vatRate: 5.5,
    observedAt,
    availability: 'available'
  }
  return {
    id: `${supplierId}-link`,
    supplierId,
    supplierProductId: offer.id,
    kind: 'exact',
    quantityPerPack: 1,
    linkedAt: observedAt,
    endedAt: null,
    provenance: 'manual',
    packagingChanged: false,
    offer,
    offerWhenLinked: offer
  }
}

async function prepare(
  links: PegolottiStoreOfferLink[],
  sameDay: boolean
): ReturnType<typeof planPegolottiBasketFromCurrentEvidence> {
  const details: PegolottiStoreProductDetails = {
    product: { id: productId, name: 'Fraisier', unit: 'piece', createdAt: day },
    offers: links,
    history: []
  }
  const offers = await collectDispatchOffers(
    links.flatMap(({ offer }) => (offer ? [offer] : [])),
    { readDispatchOffers: async () => [] },
    () => true,
    sameDay ? { asOf: day } : undefined
  )
  const declared = new Map(
    links.map(({ supplierId }) => [
      supplierId,
      portalObservedDispatchCondition(supplierId, null, new Date(0).toISOString())
    ])
  )
  return planPegolottiBasketFromCurrentEvidence(
    { needs: [{ productId, quantity: 4, maximumQuantity: 4 }], terms: [] },
    { product: (id: string) => (id === productId ? details : null) },
    {
      offers,
      commercial: (data, asOf, rules) =>
        withCommercialEvidence(data, asOf, declared, undefined, false, rules),
      allowCurrentPriceOnly: true,
      catalogueReadings: sameDay
    },
    now
  )
}

it('prepares a basket from the catalogue read today and marks its price for a cart check', async () => {
  const observedAt = `${day}T05:30:00Z`
  const result = await prepare(
    [link('mydolcedessert', 1450, observedAt), link('hfs', 1890, observedAt)],
    true
  )

  expect(result).toMatchObject({
    lines: [
      {
        supplierId: 'mydolcedessert',
        supplierProductId: 'mydolcedessert-fraisier',
        packs: 4,
        subtotalCents: 5800,
        priceToRecheck: true
      }
    ]
  })
})

it('stands a catalogue reading in for the day offer only when read today and allowed', async () => {
  const collect = (observedAt: string, scope?: { asOf: string }) =>
    collectDispatchOffers(
      [link('hfs', 1890, observedAt)].flatMap(({ offer }) => (offer ? [offer] : [])),
      { readDispatchOffers: async () => [] },
      () => true,
      scope
    )

  expect(await collect(`${day}T05:30:00Z`, { asOf: day })).toMatchObject([
    { product: { id: 'hfs-fraisier' }, availableOn: day, catalogueReading: true }
  ])
  expect(await collect('2026-12-13T05:30:00Z', { asOf: day })).toEqual([])
  expect(await collect(`${day}T05:30:00Z`)).toEqual([])
})

it('prices a product listed for delivery and pickup at the chosen basis, delivery by default', async () => {
  const hfs = link('hfs', 1890, `${day}T05:30:00Z`, [
    { fulfillment: 'delivery', amountCents: 1890, taxBasis: 'HT' },
    { fulfillment: 'pickup', amountCents: 1720, taxBasis: 'HT' }
  ])
  const offers = hfs.offer ? [hfs.offer] : []
  const details: PegolottiStoreProductDetails = {
    product: { id: productId, name: 'Fraisier', unit: 'piece', createdAt: hfs.linkedAt },
    offers: [hfs],
    history: []
  }
  const plan = async (order?: { hfs: 'pickup' }) =>
    planPegolottiBasketFromCurrentEvidence(
      { needs: [{ productId, quantity: 4, maximumQuantity: 4 }], terms: [] },
      { product: (id: string) => (id === productId ? details : null) },
      {
        offers: await collectDispatchOffers(
          offers,
          { readDispatchOffers: async () => [] },
          () => true,
          basketCatalogueOfferScope(
            { offerPrices: 'same-day-catalogue', fulfillments: {} },
            now,
            order
          )
        ),
        commercial: (data, asOf, rules) =>
          withCommercialEvidence(
            data,
            asOf,
            new Map([
              ['hfs', portalObservedDispatchCondition('hfs', null, new Date(0).toISOString())]
            ]),
            undefined,
            false,
            rules
          ),
        allowCurrentPriceOnly: true
      },
      now
    )

  expect(await plan()).toMatchObject({
    lines: [{ supplierId: 'hfs', subtotalCents: 7560, priceFulfillment: 'delivery' }]
  })
  expect(await plan({ hfs: 'pickup' })).toMatchObject({
    lines: [{ supplierId: 'hfs', subtotalCents: 6880, priceFulfillment: 'pickup' }]
  })
})

it('tells a supplier without a reading today apart from a pack size still unknown', async () => {
  const unread = link('mydolcedessert', 1450, '2026-12-12T05:30:00Z')
  const unknownPack = { ...link('hfs', 1890, `${day}T05:30:00Z`), quantityPerPack: null }

  expect((await prepare([unread, unknownPack], true)).engine?.issues).toEqual([
    expect.objectContaining({
      kind: 'offer',
      cause: 'no-reading',
      supplierId: 'mydolcedessert',
      supplierName: 'mydolcedessert',
      offerName: 'Fraisier',
      message:
        'Cette référence n’a pas été relevée aujourd’hui (dernier relevé le 12/12/2026) : actualisez le catalogue du fournisseur. Si elle n’y figure plus, choisissez-en une autre dans Mon magasin.'
    }),
    expect.objectContaining({
      kind: 'reference',
      cause: 'pack-unknown',
      supplierId: 'hfs',
      message: 'Conditionnement inconnu : indiquez la quantité par colis dans Mon magasin.'
    })
  ])
})

it('prices an HT catalogue line without a published VAT rate and marks the rate to confirm', async () => {
  const hfs = link('hfs', 1890, `${day}T05:30:00Z`)
  const result = await prepare([{ ...hfs, offer: { ...hfs.offer!, vatRate: null } }], true)

  expect(result).toMatchObject({
    lines: [{ supplierId: 'hfs', packs: 4, subtotalCents: 7560, vatToConfirm: true }]
  })
})
