import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type {
  PegolottiCartChange,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import { prestaShopRecipeReferences } from './connector-prestashop-cart-recipe'

const firstVariant = {
  id: 'rice-5',
  name: 'Riz basmati',
  reference: 'RIZ-5',
  category: 'Épicerie',
  packaging: 'Sac de 5 kg',
  unit: 'sac',
  variant: '5 kg',
  variantGroupId: 'rice',
  amountCents: 2100,
  taxBasis: 'HT',
  minQuantity: 1,
  quantityStep: 1,
  availability: 'available',
  attributes: [{ name: 'Origine', value: 'Inde' }]
} as const

const secondVariant = {
  ...firstVariant,
  id: 'rice-10',
  reference: 'RIZ-10',
  packaging: 'Sac de 10 kg',
  variant: '10 kg',
  amountCents: 3900
} as const

export const invoiceId = 'invoice-123'

export const existingLine = {
  id: 'unrelated',
  productId: 'olive-oil',
  name: 'Huile d’olive',
  quantity: 4
}

export function portalOrder() {
  return {
    id: 'order-71',
    reference: 'BC-71',
    orderedOn: '2026-10-19',
    status: 'livrée',
    totalCents: 8230,
    currency: 'EUR',
    detailsStatus: 'available',
    lines: [
      {
        name: 'Riz basmati 10 kg',
        reference: 'RIZ-10',
        quantity: 2,
        unitPriceCents: 3900,
        totalCents: 7800,
        taxBasis: 'HT'
      }
    ]
  }
}

export const cartChanges = [
  { kind: 'add', productId: 'rice-5', quantity: 2 },
  { kind: 'set-quantity', lineId: 'recipe-line', quantity: 3 },
  { kind: 'set-variant', lineId: 'recipe-line', productId: 'rice-10' },
  { kind: 'remove', lineId: 'recipe-line' }
] as const satisfies readonly PegolottiCartChange[]

export function connectorRecipeProductMetadata(
  manifest: Extract<PegolottiConnectorManifest, { version: 1 }>
) {
  const catalogue = manifest.responses?.catalogue
  const products = catalogue?.kind === 'record' ? catalogue.fields.products : undefined
  const item = products?.kind === 'list' ? products.item : undefined
  const fields = item?.kind === 'record' ? item.fields : undefined
  const declared = (field: string) =>
    !manifest.programs?.catalogue && (!fields || Object.hasOwn(fields, field))
  const variantGroup = declared('variantGroupId')
  const packaging = declared('packaging')
  const attributes = declared('attributes')
  const minQuantity = declared('minQuantity')
  const quantityStep = declared('quantityStep')
  return {
    packaging,
    attributes,
    project: (
      product: Pick<
        PegolottiCatalogueProduct,
        'variantGroupId' | 'packaging' | 'attributes' | 'minQuantity' | 'quantityStep'
      >
    ) => ({
      ...(variantGroup && { variantGroupId: product.variantGroupId }),
      ...(packaging && { packaging: product.packaging }),
      ...(attributes && { attributes: product.attributes }),
      ...(minQuantity && { minQuantity: product.minQuantity }),
      ...(quantityStep && { quantityStep: product.quantityStep })
    })
  }
}

export function connectorRecipeCatalogue(
  manifest: Extract<PegolottiConnectorManifest, { version: 1 }>
) {
  const first = manifest.prestashopCart
    ? { ...firstVariant, ...prestaShopRecipeReferences[0] }
    : firstVariant
  const second = manifest.prestashopCart
    ? { ...secondVariant, ...prestaShopRecipeReferences[1] }
    : secondVariant
  const promotionSource = manifest.promotions?.mode === 'catalogue' ? manifest.promotions : null
  function nextCatalogueProducts(promotionCheck: 'partial' | 'settled' | undefined) {
    if (!promotionSource) {
      return [second]
    }
    if (promotionCheck === 'partial') {
      return []
    }
    if (promotionCheck === 'settled' && promotionSource.coverage === 'listed') {
      return [
        {
          id: manifest.prestashopCart ? '901' : 'olive-oil',
          name: 'Huile d’olive',
          promotion: 'inactive'
        }
      ]
    }
    return [{ ...second, promotion: promotionCheck ? 'inactive' : 'active' }]
  }

  function defaultDispatchOffer(index: number) {
    return index === 0
      ? {
          product: { ...first, amountCents: 2300 },
          currency: 'EUR',
          priceBasis: 'pack',
          vatRate: 5.5,
          stockPacks: 6,
          availableOn: '2026-10-21',
          deliveryOn: '2026-10-22',
          validThrough: '2026-10-23'
        }
      : {
          product: {
            ...second,
            amountCents: null,
            taxBasis: null,
            availability: null
          },
          currency: 'EUR',
          priceBasis: 'pack'
        }
  }
  return { first, second, nextCatalogueProducts, defaultDispatchOffer }
}
