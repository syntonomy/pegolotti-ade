import type { Root } from 'hast'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { attribute, elements } from './supplier-html'
import {
  prestaShopCartWriteUrl,
  prestaShopInteger,
  prestaShopToken
} from './prestashop-cart-routes'

function readPrestaShopProduct(root: Root): Record<string, unknown> | null {
  const [details, duplicate] = elements(root, (node) => attribute(node, 'id') === 'product-details')
  const payload = details && attribute(details, 'data-product')
  if (!payload || duplicate) {
    return null
  }
  try {
    const entry: unknown = JSON.parse(payload)
    return entry && typeof entry === 'object' && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function readPrestaShopAddForm(
  root: Root,
  origin: string,
  cartPath: string,
  article: SupplierCatalogueProduct,
  product: number,
  variant: number,
  quantity: number
): URLSearchParams {
  const entry = readPrestaShopProduct(root)
  const [form, extraForm] = elements(
    root,
    (node) => node.tagName === 'form' && attribute(node, 'id') === 'add-to-cart-or-refresh'
  )
  const target = form && prestaShopCartWriteUrl(attribute(form, 'action') ?? '', origin, cartPath)
  if (
    !entry ||
    prestaShopInteger(entry.id_product) !== product ||
    prestaShopInteger(entry.id_product_attribute ?? 0) !== variant ||
    [true, 1, '1'].some((value) => value === entry.customization_required) ||
    !form ||
    extraForm ||
    !target ||
    target.search ||
    attribute(form, 'method')?.toLowerCase() !== 'post'
  ) {
    throw new Error('L’article ou le formulaire PrestaShop a changé sur le portail.')
  }
  const [button, otherButton] = elements(
    form,
    (node) => attribute(node, 'data-button-action') === 'add-to-cart'
  )
  const fields = elements(form, (node) => node.tagName === 'input')
  function field(name: string): string | null {
    const [entry, duplicate] = fields.filter((node) => attribute(node, 'name') === name)
    return entry && !duplicate && !entry.properties.disabled ? attribute(entry, 'value') : null
  }
  const token = field('token')
  const hasVariantField = fields.some((node) => attribute(node, 'name') === 'id_product_attribute')
  const [input, extraInput] = fields.filter((node) => attribute(node, 'name') === 'qty')
  const min = Math.max(
    (input && prestaShopInteger(attribute(input, 'min'))) ?? 1,
    prestaShopInteger(entry.minimal_quantity) ?? 1,
    article.minQuantity ?? 1
  )
  if (
    !button ||
    otherButton ||
    button.properties.disabled ||
    !input ||
    extraInput ||
    input.properties.disabled ||
    !prestaShopToken(token) ||
    field('id_product') !== String(product) ||
    (hasVariantField && prestaShopInteger(field('id_product_attribute')) !== variant) ||
    field('id_customization') !== '0' ||
    !isPegolottiCatalogueQuantityValid(quantity, {
      minQuantity: min,
      quantityStep: article.quantityStep
    })
  ) {
    throw new Error(
      'Le formulaire PrestaShop ne confirme pas la référence et la quantité demandées.'
    )
  }
  const body = new URLSearchParams({
    token,
    id_product: String(product),
    id_customization: '0',
    qty: String(quantity),
    add: '1',
    action: 'update'
  })
  if (variant > 0) {
    body.set('id_product_attribute', String(variant))
  }
  return body
}
