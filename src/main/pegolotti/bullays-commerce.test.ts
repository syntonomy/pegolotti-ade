import { expect, it } from 'vitest'
import { createBullaysAdapter } from './odoo-supplier.test-fixture'
import { createOdooCart } from './odoo-cart'
import { readOdooCataloguePage } from './odoo-catalogue-import'
import { verifyOdooAccount } from './odoo-portal-read'
import { odooTestPortal } from './odoo-portal.test-fixture'

const origin = 'https://bullays.odoo.com'
const session = '<script>odoo.__session_info__ = {"uid":37,"is_public":false};</script>'
const sourcePath = '/shop/sauce-carton-442'
const product = `
  <script type="application/ld+json">[{"@type":"Product","sku":"SAUCE-5","gtin":"1234567890123"},
   {"@type":"BreadcrumbList","itemListElement":[{"name":"Sauces","item":"/shop/category/sauces-5"}]}]
  </script>
  <div id="product_details">
    <h1>Sauce en carton</h1>
    <input type="hidden" name="product_id" value="141" />
    <input type="hidden" name="product_template_id" value="442" />
    <input type="number" name="add_qty" min="1" step="1" />
    <div class="product_price">
      <span class="oe_price"><span class="oe_currency_value">15,80</span> €</span>
      <span class="oe_default_price d-none"><span class="oe_currency_value">15,80</span> €</span>
      HT
    </div>
    <a id="add_to_cart" href="#">Ajouter au panier</a>
  </div>
`

function response(path: string, body: string, contentType = 'text/html'): Response {
  const result = new Response(body, { headers: { 'content-type': contentType } })
  Object.defineProperty(result, 'url', { value: new URL(path, origin).href })
  return result
}

it('uses the live stock for the selected variant and rejects a different variant returned by Bullay’s', async () => {
  let nativeId = 141
  const transport = {
    openLogin: async () => {},
    read: async (path: string) => {
      if (path === '/my/home') {
        return response(path, session)
      }
      if (path === sourcePath) {
        return response(path, session + product)
      }
      if (path === '/shop') {
        return response(
          path,
          `${session}<form class="oe_product_cart"><h2 class="o_wsale_products_item_title"><a href="${sourcePath}">Sauce en carton</a></h2></form>`
        )
      }
      throw new Error('Route inattendue.')
    },
    postJson: async (path: string) => {
      if (path !== '/website_sale/get_combination_info') {
        throw new Error('Route inattendue.')
      }
      return response(
        path,
        JSON.stringify({
          result: {
            product_template_id: 442,
            product_id: nativeId,
            is_combination_possible: true,
            price: 15.8,
            free_qty: 7,
            allow_out_of_stock_order: true
          }
        }),
        'application/json'
      )
    }
  }
  const adapter = createBullaysAdapter(transport)
  const account = await adapter.verifyAccount!()
  const catalogue = await adapter.catalogue!(account, null)
  expect(catalogue.products[0]?.stockEvidence).toEqual({
    reportedQuantity: 7,
    orderAllowed: true,
    outOfStockOrderAllowed: true
  })
  const selected = {
    ...catalogue.products[0]!,
    supplierId: 'bullays' as const,
    observedAt: '2026-11-12T08:00:00Z'
  }
  await expect(adapter.readDispatchOffer!(account, selected)).resolves.toMatchObject({
    product: {
      id: '141',
      amountCents: 1580,
      taxBasis: 'HT',
      availability: 'available',
      stockEvidence: { reportedQuantity: 7 }
    },
    stockPacks: 7,
    vatRate: null
  })
  nativeId = 142
  await expect(adapter.readDispatchOffer!(account, selected)).rejects.toThrow(/variante exacte/)
})

it('imports the actual variant behind a catalogue card and applies cart actions to that product and line', async () => {
  let quantity = 0
  const transport = {
    openLogin: async () => {},
    read: async (path: string) => {
      if (path === '/my/home') {
        return response(path, session)
      }
      if (path === '/shop') {
        const listing = `
          <form class="oe_product_cart">
            <h2 class="o_wsale_products_item_title"><a href="${sourcePath}">Sauce en carton</a></h2>
          </form>
          <a class="page-link" href="/shop/page/2">Page suivante</a>`
        return response(path, session + listing)
      }
      if (path === sourcePath) {
        return response(path, session + product)
      }
      if (path === '/shop/cart') {
        const body = quantity
          ? `<div id="cart_products">
            <div class="o_cart_product">
              <h6>Sauce en carton</h6>
              <input class="js_quantity" data-line-id="837" data-product-id="141" value="${quantity}" />
              <a class="js_delete_product" href="#">Enlever</a>
            </div>
          </div>`
          : '<div class="js_cart_lines"><h5>Votre panier est vide !</h5></div>'
        return response(path, session + body)
      }
      throw new Error('Route inattendue.')
    },
    postJson: async (path: string, body: unknown) => {
      const payload = body as { params: Record<string, number> }
      if (path === '/website_sale/get_combination_info') {
        return response(
          path,
          '{"result":{"product_template_id":442,"product_id":141,"is_combination_possible":true}}',
          'application/json'
        )
      }
      if (
        path === '/shop/cart/add' &&
        payload.params.product_template_id === 442 &&
        payload.params.product_id === 141
      ) {
        quantity += payload.params.quantity!
      } else if (
        path === '/shop/cart/update' &&
        payload.params.line_id === 837 &&
        payload.params.product_id === 141
      ) {
        quantity = payload.params.quantity!
      } else {
        throw new Error('Produit ou ligne incorrecte.')
      }
      return response(path, '{"result":{}}', 'application/json')
    }
  }
  const scopedTransport = { ...transport, odooPortal: odooTestPortal }
  const account = await verifyOdooAccount(scopedTransport)
  const first = await readOdooCataloguePage(scopedTransport, account, null)
  expect(first).toMatchObject({
    nextCursor: '2:0:0',
    products: [
      {
        id: '141',
        variantGroupId: '442',
        reference: 'SAUCE-5',
        amountCents: 1580,
        taxBasis: 'HT',
        category: 'Sauces',
        attributes: [{ name: 'GTIN', value: '1234567890123' }]
      }
    ]
  })
  expect(first.products[0]?.stockEvidence).toBeUndefined()
  const cart = createOdooCart(scopedTransport, 'bullays')
  expect(
    await cart.change(account, { kind: 'add', productId: '141', quantity: 2 }, first.products[0])
  ).toMatchObject({ lines: [{ id: '837', productId: '141', quantity: 2 }] })
  expect(
    await cart.change(account, { kind: 'set-quantity', lineId: '837', quantity: 4 })
  ).toMatchObject({ lines: [{ id: '837', productId: '141', quantity: 4 }] })
  expect(await cart.change(account, { kind: 'remove', lineId: '837' })).toEqual({
    supplierId: 'bullays',
    lines: []
  })
})
