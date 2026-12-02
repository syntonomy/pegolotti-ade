import type { ConnectorProjection } from '../../shared/pegolotti-connector-projection'
import { foreignPortalPromotionRecipe } from './connector-recipe-foreign-portal.test-support'

const get = (...path: string[]): ConnectorProjection => ({ kind: 'get', path })
const record = (fields: Record<string, ConnectorProjection>): ConnectorProjection => ({
  kind: 'record',
  fields
})

function offerReference(size: 5 | 10) {
  return {
    sku: `rice-${size}`,
    code: `RIZ-${size}`,
    title: 'Riz basmati',
    group: 'rice',
    size: `${size} kg`,
    pack: `Sac de ${size} kg`,
    unit: 'sac'
  }
}

export const foreignPortalDispatchRecipe = {
  ...foreignPortalPromotionRecipe,
  dispatchOffer: { path: '/product-availability', referenceParameter: 'sku' },
  responses: {
    ...foreignPortalPromotionRecipe.responses,
    offer: record({
      product: record({
        id: get('item', 'sku'),
        reference: get('item', 'code'),
        name: get('item', 'title'),
        variantGroupId: get('item', 'group'),
        variant: get('item', 'size'),
        packaging: get('item', 'pack'),
        unit: get('item', 'unit'),
        taxBasis: get('offer', 'tax'),
        amountCents: { kind: 'get', path: ['offer', 'price'], convert: 'euro-cents' },
        availability: get('offer', 'status')
      }),
      currency: get('currency'),
      priceBasis: get('basis'),
      vatRate: get('offer', 'vat'),
      stockPacks: get('offer', 'remaining'),
      availableOn: get('offer', 'ready'),
      deliveryOn: get('offer', 'arrival'),
      validThrough: get('offer', 'valid')
    })
  },
  recipe: {
    ...foreignPortalPromotionRecipe.recipe,
    dispatchOffers: [
      {
        item: offerReference(5),
        currency: 'EUR',
        basis: 'pack',
        offer: {
          price: '23,00',
          tax: 'HT',
          status: 'available',
          vat: 5.5,
          remaining: 6,
          ready: '2026-10-21',
          arrival: '2026-10-22',
          valid: '2026-10-23'
        }
      },
      { item: offerReference(10), currency: 'EUR', basis: 'pack' }
    ]
  }
} as const

const { 'set-variant': _variantWrite, ...threeCartWrites } = foreignPortalDispatchRecipe.cartWrites
const fullCartRecipe = foreignPortalDispatchRecipe.recipe

export const foreignPortalDispatchRecipeWithoutVariant = {
  ...foreignPortalDispatchRecipe,
  cartVariants: {
    mode: 'unavailable',
    reason: 'Le portail demande de choisir la variante avant l’ajout.'
  },
  cartWrites: threeCartWrites,
  recipe: {
    ...fullCartRecipe,
    cart: [
      fullCartRecipe.cart[0]!,
      fullCartRecipe.cart[1]!,
      fullCartRecipe.cart[2]!,
      fullCartRecipe.cart[4]!
    ],
    writes: [
      fullCartRecipe.writes[0]!,
      fullCartRecipe.writes[1]!,
      { path: '/basket/items/remove', encoding: 'form', body: 'sku=rice-5' }
    ]
  }
} as const
