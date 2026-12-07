import { isDeepStrictEqual } from 'node:util'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import type { ConnectorCartRecipeStep } from './connector-recipe-runtime'

const cartLine = '101:5:0'
const productId = '101:5'
const productPath = '/rayon/101-riz-5.html'
const productToken = 'fixture-product-token'
const lineToken = 'fixture-cart-line-token'
const initial = [['901:0:0', '901:0', 4]] as const
const steps = [
  {
    action: { kind: 'add', productId, quantity: 2 },
    expected: [...initial, [cartLine, productId, 2]]
  },
  {
    action: { kind: 'set-quantity', lineId: cartLine, quantity: 3 },
    expected: [...initial, [cartLine, productId, 3]]
  },
  {
    action: { kind: 'set-quantity', lineId: cartLine, quantity: 1 },
    expected: [...initial, [cartLine, productId, 1]]
  },
  { action: { kind: 'remove', lineId: cartLine }, expected: initial }
] satisfies ConnectorCartRecipeStep[]

export const prestaShopRecipeReferences = [
  { id: '101', identity: { supplierVariantId: '5' }, sourceUrl: productPath },
  { id: '101', identity: { supplierVariantId: '10' }, sourceUrl: '/rayon/101-riz-10.html' }
] as const

const compareFormFields = (
  [leftKey, leftValue]: [string, string],
  [rightKey, rightValue]: [string, string]
) => leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)

export function prestaShopCartRecipe(
  manifest: PegolottiDeclarativeSupplierManifest,
  refuse: () => never
) {
  let index = 0
  let productRead = false
  const { origin } = manifest
  const path = requireDeclarativeSupplierRoute(manifest, 'cart')
  const lineUrl = (action: 'update' | 'delete') =>
    `${path}?${action}=1&id_product=101&id_product_attribute=5&id_customization=0&token=${lineToken}`
  const writes = [
    {
      path,
      body: {
        token: productToken,
        id_product: '101',
        id_customization: '0',
        qty: '2',
        add: '1',
        ajax: '1',
        action: 'update',
        id_product_attribute: '5'
      }
    },
    { path: lineUrl('update'), body: { ajax: '1', action: 'update', op: 'up', qty: '1' } },
    { path: lineUrl('update'), body: { ajax: '1', action: 'update', op: 'down', qty: '2' } },
    { path: lineUrl('delete'), body: { ajax: '1', action: 'update' } }
  ]
  const html = (body: string, path: string) => {
    const response = new Response(body, { headers: { 'content-type': 'text/html' } })
    Object.defineProperty(response, 'url', { value: new URL(path, origin).href })
    return response
  }
  return {
    initial,
    steps,
    observeRead(requestPath: string): void {
      if (requestPath === productPath) {
        productRead = true
      }
    },
    read(requestPath: string, acceptsJson: boolean): Response | undefined {
      if (requestPath !== `${path}?action=show` && requestPath !== productPath) {
        return
      }
      if (acceptsJson) {
        return refuse()
      }
      if (requestPath === productPath) {
        productRead = true
        return html(
          `<div id="product-details" data-product='{"id_product":101,"id_product_attribute":5,"minimal_quantity":1}'></div>
           <form method="post" id="add-to-cart-or-refresh" action="${path}">
             <input type="hidden" name="token" value="${productToken}">
             <input type="hidden" name="id_product" value="101">
             <input type="hidden" name="id_customization" value="0">
             <input type="number" name="qty" min="1">
             <button type="submit" data-button-action="add-to-cart">Ajouter</button>
           </form>`,
          productPath
        )
      }
      const quantity = [0, 2, 3, 1][index] ?? 0
      const products = [{ id_product: 901, name: 'Huile d’olive', cart_quantity: 4 }]
      const entry = {
        id_product: 101,
        id_product_attribute: 5,
        name: 'Riz basmati',
        cart_quantity: quantity,
        update_quantity_url: lineUrl('update'),
        remove_from_cart_url: lineUrl('delete')
      }
      if (quantity) {
        products.push(entry)
      }
      return html(
        `<script>var prestashop = ${JSON.stringify({ cart: { products } })};</script>`,
        `${path}?action=show`
      )
    },
    write(target: string, encoding: 'json' | 'form', body: unknown) {
      const expected = writes[index]
      const form =
        typeof body === 'string'
          ? [...new URLSearchParams(body)].sort(compareFormFields)
          : undefined
      if (
        !expected ||
        !productRead ||
        encoding !== 'form' ||
        expected.path !== target ||
        !isDeepStrictEqual(form, Object.entries(expected.body).sort(compareFormFields))
      ) {
        return refuse()
      }
      index++
      return Response.json({ success: true })
    }
  }
}
