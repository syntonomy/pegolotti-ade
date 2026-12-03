import type { Element, Root } from 'hast'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { odooProductUrl, readOdooMoney } from './odoo-catalogue'
import { attribute, elements, hasClass, textContent } from './odoo-html'
import { odooId, parseOdooProduct } from './odoo-product'
import {
  odooTransportPortal,
  readOdooPage,
  sendOdooRpc,
  type OdooTransport
} from './odoo-portal-read'
import { odooSavedCombination, resolveOdooVariant } from './odoo-variants'
import { assertPegolottiCartQuantity } from './supplier-cart-expectation'

type CartLine = PegolottiSupplierCart['lines'][number]

type OdooCart = {
  cart: PegolottiSupplierCart
  controls: Map<string, { quantity: boolean; remove: boolean }>
}

function first(root: Root | Element, test: (node: Element) => boolean): Element | undefined {
  return elements(root, test)[0]
}

function byClass(root: Root | Element, name: string): Element | undefined {
  return first(root, (node) => hasClass(node, name))
}

function parseCartLine(row: Element): { line: CartLine; quantity: boolean; remove: boolean } {
  const nameNode = first(
    row,
    (node) => node.tagName === 'h6' && attribute(node, 'name') !== 'website_sale_cart_line_price'
  )
  const name = nameNode && textContent(nameNode)
  const quantities = elements(
    row,
    (node) => node.tagName === 'input' && hasClass(node, 'js_quantity')
  )
  const [input] = quantities
  const id = input && odooId(attribute(input, 'data-line-id'))
  const productId = input && odooId(attribute(input, 'data-product-id'))
  const quantity = input && Number(attribute(input, 'value')?.replace(',', '.'))
  if (
    !id ||
    !productId ||
    !name ||
    typeof quantity !== 'number' ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantities.some(
      (control) =>
        odooId(attribute(control, 'data-line-id')) !== id ||
        odooId(attribute(control, 'data-product-id')) !== productId ||
        Number(attribute(control, 'value')?.replace(',', '.')) !== quantity
    )
  ) {
    throw new Error('Une ligne du panier Odoo n’a pas été reconnue.')
  }
  const variantNode = first(
    row,
    (node) =>
      node.tagName === 'span' &&
      hasClass(node, 'h6') &&
      hasClass(node, 'text-muted') &&
      !hasClass(node, 'd-none')
  )
  const prices = new Set(
    elements(row, (node) => attribute(node, 'name') === 'website_sale_cart_line_price')
      .map((node) => readOdooMoney(node)?.amountCents)
      .filter((amount): amount is number => amount !== undefined)
  )
  return {
    line: {
      id: String(id),
      productId: String(productId),
      name,
      quantity,
      variant: variantNode ? textContent(variantNode) : null,
      ...(prices.size === 1 ? { amountCents: [...prices][0] } : {})
    },
    quantity: quantities.some(
      (control) =>
        control.properties.readOnly !== true &&
        attribute(control, 'readonly') === null &&
        control.properties.disabled !== true
    ),
    remove: Boolean(byClass(row, 'js_delete_product'))
  }
}

function parseOdooCart(root: Root, supplierId: PegolottiLiveSupplierId): OdooCart {
  const container = first(root, (node) => attribute(node, 'id') === 'cart_products')
  const controls: OdooCart['controls'] = new Map()
  if (!container) {
    const empty = elements(root, (node) => hasClass(node, 'js_cart_lines')).some((node) =>
      /^(?:your cart is empty|votre panier est vide)[!. ]*$/i.test(
        elements(node, (heading) => heading.tagName === 'h5')
          .map(textContent)
          .join(' ')
      )
    )
    if (!empty) {
      throw new Error('Le panier Odoo n’a pas été reconnu.')
    }
    return { cart: { supplierId, lines: [] }, controls }
  }
  const rows = elements(container, (node) => hasClass(node, 'o_cart_product'))
  const lines = rows.map((row) => {
    const { line, quantity, remove } = parseCartLine(row)
    if (controls.has(line.id)) {
      throw new Error('Une ligne du panier Odoo est en double.')
    }
    controls.set(line.id, { quantity, remove })
    return line
  })
  if (!lines.length) {
    throw new Error('Le panier Odoo n’a pas été reconnu.')
  }
  const totalRow = first(root, (node) => attribute(node, 'name') === 'o_order_total')
  const totalCents = totalRow ? readOdooMoney(totalRow)?.amountCents : undefined
  return {
    cart: { supplierId, lines, ...(totalCents !== undefined ? { totalCents } : {}) },
    controls
  }
}

function addQuantity(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Le panier Odoo exige une quantité entière positive.')
  }
  return value
}

function productCount(cart: PegolottiSupplierCart, id: string): number {
  return cart.lines
    .filter((line) => line.productId === id)
    .reduce((sum, line) => sum + line.quantity, 0)
}

async function verifyAddProduct(
  transport: OdooTransport,
  accountKey: string,
  productId: string,
  quantity: number,
  savedProduct: SupplierCatalogueProduct | undefined
): Promise<{ product_template_id: number; product_id: number; quantity: number }> {
  const portal = odooTransportPortal(transport)
  const url = odooProductUrl(savedProduct?.sourceUrl ?? '', portal)
  if (!url || savedProduct?.id !== productId) {
    throw new Error(`Le produit ${portal.name} sélectionné est absent du catalogue.`)
  }
  const detail = parseOdooProduct(
    await readOdooPage(transport, url.pathname, accountKey),
    url,
    portal
  )
  const nativeId = odooId(productId)
  if (!detail || !nativeId || odooId(savedProduct.variantGroupId) !== detail.templateId) {
    throw new Error(`La fiche produit ${portal.name} a changé. Actualisez le catalogue.`)
  }
  if (!detail.purchasable || detail.unsupportedOptions) {
    throw new Error(`Ce produit requiert une sélection sur le portail ${portal.name}.`)
  }
  let product = detail.product
  if (detail.groups.some((group) => group.length > 1)) {
    const variant = await resolveOdooVariant(
      transport,
      detail,
      odooSavedCombination(detail, savedProduct)
    )
    if (!variant.product) {
      throw new Error(`La variante ${portal.name} choisie est indisponible.`)
    }
    product = variant.product
  }
  if (product.id !== productId || product.availability === 'unavailable') {
    throw new Error(`Le produit ${portal.name} choisi est indisponible.`)
  }
  if (!isPegolottiCatalogueQuantityValid(quantity, product)) {
    throw new Error(`La quantité ne suit pas le conditionnement ${portal.name}.`)
  }
  return { product_template_id: detail.templateId, product_id: nativeId, quantity }
}

export function createOdooCart(
  transport: OdooTransport,
  supplierId: PegolottiLiveSupplierId
): NonNullable<SupplierAdapter['cart']> {
  const portal = odooTransportPortal(transport)
  const readCart = async (accountKey: string) =>
    parseOdooCart(await readOdooPage(transport, portal.routes.cart, accountKey), supplierId)
  return {
    canChangeVariant: false,
    async read(accountKey) {
      return (await readCart(accountKey)).cart
    },
    async change(accountKey, change, product, expected, authorizeWrite) {
      if (change.kind === 'set-variant') {
        throw new Error(
          `${portal.name} ne propose pas de remplacement direct de variante dans le panier.`
        )
      }
      const before = await readCart(accountKey)
      assertPegolottiCartQuantity(before.cart, expected)
      if (change.kind === 'add') {
        const quantity = addQuantity(change.quantity)
        const payload = await verifyAddProduct(
          transport,
          accountKey,
          change.productId,
          quantity,
          product
        )
        if (expected) {
          assertPegolottiCartQuantity((await readCart(accountKey)).cart, expected)
        }
        await authorizeWrite?.()
        await sendOdooRpc(transport, 'cartAdd', payload)
        const after = (await readCart(accountKey)).cart
        if (
          productCount(after, change.productId) !==
          productCount(before.cart, change.productId) + quantity
        ) {
          throw new Error(
            `${portal.name} a renvoyé une quantité différente. Vérifie le panier avant de réessayer.`
          )
        }
        return after
      }
      const line = before.cart.lines.find(({ id }) => id === change.lineId)
      const control = before.controls.get(change.lineId)
      if (!line || !control || (change.kind === 'remove' ? !control.remove : !control.quantity)) {
        throw new Error(`Cette ligne du panier ${portal.name} ne peut pas être modifiée.`)
      }
      const quantity = change.kind === 'remove' ? 0 : addQuantity(change.quantity)
      if (line.quantity === quantity) {
        return before.cart
      }
      await authorizeWrite?.()
      await sendOdooRpc(transport, 'cartUpdate', {
        line_id: odooId(line.id),
        product_id: odooId(line.productId),
        quantity
      })
      const after = (await readCart(accountKey)).cart
      const updated = after.lines.find(({ id }) => id === line.id)
      if (quantity === 0 ? updated !== undefined : updated?.quantity !== quantity) {
        throw new Error(
          `${portal.name} n’a pas confirmé le changement. Vérifie le panier avant de réessayer.`
        )
      }
      return after
    }
  }
}
