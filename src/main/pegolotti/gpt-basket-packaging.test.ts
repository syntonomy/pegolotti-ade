import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type {
  PegolottiStoreOfferLink,
  PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import Database from '../sqlite/sync-database'
import { pegolottiBasketSuppliers } from './basket-calculation'
import { initializePegolottiBasketDraft, PegolottiBasketDraft } from './basket-draft'
import { planPegolottiBasketFromCurrentEvidence } from './gpt-basket-current'
import { checkedBasketNeed } from './basket-draft-validation'
import { dispatchCatalogueProducts } from './gpt-dispatch-offers'

const day = '2026-11-20'
const now = new Date(`${day}T12:00:00Z`)
const productId = '9fe2f496-5329-4c45-886b-05f9a150d35b'

function link(
  supplierId: PegolottiLiveSupplierId,
  reference: string,
  quantityPerPack: number,
  amountCents: number
): PegolottiStoreOfferLink {
  const offer: PegolottiCatalogueProduct = {
    supplierId,
    id: reference,
    name: reference,
    reference,
    amountCents,
    taxBasis: 'HT',
    observedAt: now.toISOString(),
    availability: 'available'
  }
  return {
    id: reference,
    supplierId,
    supplierProductId: offer.id,
    kind: 'exact',
    quantityPerPack,
    linkedAt: now.toISOString(),
    endedAt: null,
    provenance: 'manual',
    packagingChanged: false,
    offer,
    offerWhenLinked: offer
  }
}

it('persists a package size and compares suppliers within that size', async () => {
  const db = new Database(':memory:')
  try {
    initializePegolottiBasketDraft(db)
    const basketDraft = new PegolottiBasketDraft((work) => work(db))
    const links = [
      link('bullays', 'Format 500 g', 0.5, 99),
      link('metro', 'Format 1 kg METRO', 1, 480),
      link('halal-food-service', 'Format 1 kg HFS', 1, 410)
    ]
    const details: PegolottiStoreProductDetails = {
      product: { id: productId, name: 'Bacon de dinde', unit: 'kg', createdAt: now.toISOString() },
      offers: links,
      history: []
    }
    const restaurantStore = { product: (id: string) => (id === productId ? details : null) }
    const initialNeed = { productId, quantity: 2, maximumQuantity: 2 }
    basketDraft.save({ needs: [initialNeed], terms: [] })
    const flexible = { draft: basketDraft.read() }
    expect(flexible.draft.needs).toStrictEqual([initialNeed])
    expect(await pegolottiBasketSuppliers(flexible.draft, restaurantStore)).toEqual([
      'bullays',
      'metro',
      'halal-food-service'
    ])

    const preferred = { ...initialNeed, packQuantity: 1 }
    await checkedBasketNeed(preferred, restaurantStore)
    basketDraft.save({ ...flexible.draft, needs: [preferred] })
    const saved = { draft: basketDraft.read() }
    expect(saved.draft.needs).toStrictEqual([preferred])
    expect(
      (await dispatchCatalogueProducts(saved.draft, restaurantStore)).map(
        ({ supplierId }) => supplierId
      )
    ).toEqual(['metro', 'halal-food-service'])

    const offers = links.map(({ offerWhenLinked }) => ({
      product: offerWhenLinked,
      availableOn: day,
      deliveryOn: day,
      validThrough: day,
      vatRate: 10,
      stockPacks: 8
    }))
    const plan = (packQuantity: number, quantity = 2, maximumQuantity = 2) =>
      planPegolottiBasketFromCurrentEvidence(
        { needs: [{ productId, packQuantity, quantity, maximumQuantity }], terms: [] },
        restaurantStore,
        {
          commercial(data) {
            if (packQuantity === 1 && quantity === 2) {
              expect(data.scenario.offers.map(({ supplierId }) => supplierId)).toEqual([
                'metro',
                'halal-food-service'
              ])
              expect(data.scenario.items[0]?.lockedOffer).toBeUndefined()
            }
            return { data, settings: {}, blockers: ['Conditions commerciales non renseignées'] }
          },
          offers
        },
        now
      )

    await plan(1)
    for (const missing of await Promise.all([plan(0.75), plan(1, 1.8, 1.9)])) {
      expect(missing).toMatchObject({
        status: 'incomplete',
        productIds: [productId],
        engine: {
          issues: expect.arrayContaining([
            {
              productId,
              productName: 'Bacon de dinde',
              kind: 'constraints',
              message: expect.any(String)
            }
          ])
        }
      })
    }
  } finally {
    db.close()
  }
})
