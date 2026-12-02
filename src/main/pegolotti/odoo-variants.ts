import type { SupplierCatalogueProduct } from './supplier-adapter'
import {
  odooId,
  odooVariantAttributes,
  type OdooProductDetails,
  type OdooVariantValue
} from './odoo-product'
import { odooTransportPortal, sendOdooRpc, type OdooTransport } from './odoo-portal-read'
import { readReportedStockQuantity, readSupplierStockFlag } from './supplier-stock-evidence'

export function odooCombinationCount(groups: OdooVariantValue[][]): number {
  return groups.reduce((count, group) => count * group.length, 1)
}

export function odooCombination(groups: OdooVariantValue[][], index: number): OdooVariantValue[] {
  return groups.map((group) => {
    const value = group[index % group.length]!
    index = Math.floor(index / group.length)
    return value
  })
}

export function odooSavedCombination(
  details: OdooProductDetails,
  saved: SupplierCatalogueProduct
): OdooVariantValue[] {
  return details.groups.map((group) => {
    const matches = group.filter(({ name, value }) =>
      saved.attributes?.some((candidate) => candidate.name === name && candidate.value === value)
    )
    const selection = group.length === 1 ? group[0] : matches.length === 1 ? matches[0] : undefined
    if (!selection) {
      throw new Error('La variante Odoo doit être confirmée dans le catalogue.')
    }
    return selection
  })
}

export async function resolveOdooVariant(
  transport: OdooTransport,
  details: OdooProductDetails,
  combination: OdooVariantValue[]
): Promise<{
  product: SupplierCatalogueProduct | null
  incomplete: boolean
  stockPacks: number | null
}> {
  const result = await sendOdooRpc(transport, 'variant', {
    product_template_id: details.templateId,
    product_id: false,
    combination: combination.map(({ id }) => id),
    add_qty: 1
  })
  if (
    !result ||
    typeof result !== 'object' ||
    !('product_template_id' in result) ||
    odooId(result.product_template_id) !== details.templateId ||
    !('is_combination_possible' in result) ||
    typeof result.is_combination_possible !== 'boolean'
  ) {
    throw new Error(`${odooTransportPortal(transport).name} n’a pas confirmé la combinaison.`)
  }
  if (!result.is_combination_possible) {
    return { product: null, incomplete: false, stockPacks: null }
  }
  const id = 'product_id' in result ? odooId(result.product_id) : null
  if (!id) {
    return { product: null, incomplete: true, stockPacks: null }
  }
  const base = details.product
  const attributes = odooVariantAttributes(combination)
  const replaced = new Set(attributes.map(({ name }) => name))
  const price = 'price' in result && typeof result.price === 'number' ? result.price : null
  const cents = price === null ? null : Math.round(price * 100)
  const isDefault = id === details.variantId
  const promotion = 'has_discounted_price' in result && result.has_discounted_price === true
  const orderBlocked =
    'prevent_zero_price_sale' in result && result.prevent_zero_price_sale === true
  const notTracked =
    ('is_storable' in result && result.is_storable === false) ||
    ('product_type' in result &&
      (result.product_type === 'service' || result.product_type === 'combo'))
  const reportedQuantity =
    !notTracked && 'free_qty' in result ? readReportedStockQuantity(result.free_qty) : null
  const stockEvidence =
    reportedQuantity === null
      ? undefined
      : {
          reportedQuantity,
          orderAllowed: orderBlocked ? false : isDefault && details.purchasable ? true : null,
          outOfStockOrderAllowed:
            'allow_out_of_stock_order' in result
              ? readSupplierStockFlag(result.allow_out_of_stock_order)
              : null
        }
  const stockPacks =
    'free_qty' in result &&
    typeof result.free_qty === 'number' &&
    Number.isSafeInteger(result.free_qty)
      ? Math.max(0, result.free_qty)
      : null
  return {
    incomplete: false,
    stockPacks,
    product: {
      ...base,
      id: String(id),
      reference: isDefault ? base.reference : null,
      imageUrl: isDefault ? base.imageUrl : null,
      amountCents: cents !== null && cents >= 0 && Number.isSafeInteger(cents) ? cents : null,
      promotion: promotion ? 'active' : null,
      promotionEvidence: promotion
        ? ((isDefault && cents === base.amountCents ? base.promotionEvidence : undefined) ?? {
            kind: 'variant-flag'
          })
        : undefined,
      ...(stockEvidence && { stockEvidence }),
      availability:
        orderBlocked ||
        ('free_qty' in result &&
          typeof result.free_qty === 'number' &&
          result.free_qty <= 0 &&
          'allow_out_of_stock_order' in result &&
          result.allow_out_of_stock_order === false)
          ? 'unavailable'
          : isDefault
            ? base.availability
            : 'unknown',
      variant: attributes.map(({ value }) => value).join(' · ') || null,
      attributes: [
        ...(base.attributes ?? []).filter(
          ({ name }) => !replaced.has(name) && (isDefault || name !== 'GTIN')
        ),
        ...attributes
      ]
    }
  }
}
