import { expect, it } from 'vitest'
import { parseConnectorHtml } from './declarative-supplier-response'
import { createPrestaShopCart } from './prestashop-cart'
import { readPrestaShopAddForm } from './prestashop-cart-product-form'

it('reads the cart display route when the bare controller redirects to the storefront', async () => {
  const cart = createPrestaShopCart(
    'connector-0123456789abcdef',
    'https://supplier.example.com',
    '/panier',
    {
      async read(path) {
        if (path !== '/panier?action=show') {
          throw new Error('The bare cart controller returned the storefront.')
        }
        return parseConnectorHtml(`<body id="cart"><script>var prestashop = {
          "cart": {
            "products": [{
              "id_product": "20", "id_product_attribute": "0", "id_customization": "0",
              "name": "Tiramisu", "cart_quantity": "5", "minimal_quantity": "5", "total": "7,65 €"
            }],
            "totals": {"total": {"value": "7,65 €"}}
          }
        };</script></body>`)
      }
    }
  )
  await expect(cart.read('verified-account')).resolves.toEqual({
    supplierId: 'connector-0123456789abcdef',
    lines: [
      {
        id: '20:0:0',
        productId: '20:0',
        name: 'Tiramisu',
        quantity: 5,
        minQuantity: 5,
        amountCents: 765,
        variant: null,
        variantKey: '20:0'
      }
    ],
    totalCents: 765
  })
})

it('rejects a quantity that violates the product form step even without cached catalogue rules', () => {
  const root =
    parseConnectorHtml(`<div id="product-details" data-product='{"id_product":20,"id_product_attribute":0,"minimal_quantity":5}'></div>
    <form method="post" id="add-to-cart-or-refresh" action="/panier">
      <input type="hidden" name="token" value="test-product-token">
      <input type="hidden" name="id_product" value="20">
      <input type="hidden" name="id_customization" value="0">
      <input type="number" name="qty" min="5" step="5">
      <button type="submit" data-button-action="add-to-cart">Ajouter</button>
    </form>`)
  const product = { id: '20:0', name: 'Tiramisu' }
  expect(() =>
    readPrestaShopAddForm(root, 'https://supplier.example.com', '/panier', product, 20, 0, 6)
  ).toThrow()
  expect(
    readPrestaShopAddForm(root, 'https://supplier.example.com', '/panier', product, 20, 0, 10).get(
      'qty'
    )
  ).toBe('10')
})
