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

function readTaxCart(configuration: unknown, totals: Record<string, unknown>) {
  return createPrestaShopCart(
    'connector-0123456789abcdef',
    'https://supplier.example.com',
    '/panier',
    {
      async read() {
        return parseConnectorHtml(
          `<script>var prestashop = ${JSON.stringify({
            configuration,
            cart: {
              products: [
                { id_product: 314, name: 'Mozzarella', cart_quantity: 1, total: '54,99 €' }
              ],
              totals
            }
          })};</script>`
        )
      }
    }
  ).read('verified-account')
}

it('qualifies the configured displayed total against its matching structured tax total', async () => {
  const taxes = {
    total_excluding_tax: { label: 'Total HT :', amount: 54.99, value: '54,99 €' },
    total_including_tax: { label: 'Total TTC', amount: 58.01, value: '58,01 €' }
  }
  await expect(
    readTaxCart(
      { display_prices_tax_incl: false },
      { ...taxes, total: { label: 'Total', amount: 54.99, value: '54,99 €' } }
    )
  ).resolves.toMatchObject({ totalCents: 5499, totalTaxBasis: 'HT' })
  await expect(
    readTaxCart(
      { display_prices_tax_incl: true },
      { ...taxes, total: { label: 'Total', amount: 58.01, value: '58,01 €' } }
    )
  ).resolves.toMatchObject({ totalCents: 5801, totalTaxBasis: 'TTC' })
})

it('leaves fiscality unknown for equal unlabeled totals or contradictory published tax evidence', async () => {
  const totals = {
    total: { label: 'Total', amount: 54.99, value: '54,99 €' },
    total_excluding_tax: { label: 'Total HT :', amount: 54.99, value: '54,99 €' },
    total_including_tax: { label: 'Total TTC', amount: 54.99, value: '54,99 €' }
  }
  await expect(readTaxCart({ display_prices_tax_incl: false }, totals)).resolves.toMatchObject({
    totalCents: 5499,
    totalTaxBasis: 'HT'
  })
  await expect(readTaxCart({}, totals)).resolves.not.toHaveProperty('totalTaxBasis')
  await expect(
    readTaxCart({ display_prices_tax_incl: 'false' }, totals)
  ).resolves.not.toHaveProperty('totalTaxBasis')
  await expect(
    readTaxCart(
      { display_prices_tax_incl: true },
      { ...totals, total: { label: 'Total HT', amount: 54.99, value: '54,99 €' } }
    )
  ).resolves.not.toHaveProperty('totalTaxBasis')
  await expect(
    readTaxCart(
      { display_prices_tax_incl: false },
      { ...totals, total_excluding_tax: { label: 'Total HT', amount: 54.99, value: '54,98 €' } }
    )
  ).resolves.not.toHaveProperty('totalTaxBasis')
  await expect(
    readTaxCart(
      { display_prices_tax_incl: false },
      { ...totals, total_excluding_tax: { label: 'Total HT', amount: 54.98, value: '54,98 €' } }
    )
  ).resolves.not.toHaveProperty('totalTaxBasis')
  await expect(
    readTaxCart(
      { display_prices_tax_incl: false },
      { ...totals, total_excluding_tax: { label: 'Total TTC', amount: 54.99, value: '54,99 €' } }
    )
  ).resolves.not.toHaveProperty('totalTaxBasis')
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

it.each([
  ['{"success":true,"errors":[]}', true],
  ['<html><body>Erreur du portail</body></html>', false],
  ['{}', false],
  ['{"success":true,"errors":["Quantité refusée"]}', false]
] as const)(
  'checks the cart state after a mutation response advertised as HTML: %s',
  async (body, accepted) => {
    let quantity = 5
    const cart = createPrestaShopCart(
      'connector-0123456789abcdef',
      'https://supplier.example.com',
      '/panier',
      {
        async read() {
          return parseConnectorHtml(`<script>var prestashop = {
          "cart": {"products": [
            {"id_product":20,"name":"Tiramisu","cart_quantity":${quantity},
              "update_quantity_url":"/panier?update=1&id_product=20&token=fixture-cart-token"},
            {"id_product":21,"name":"Cheesecake","cart_quantity":5}
          ]}
        };</script>`)
        },
        async post() {
          quantity = 10
          return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        }
      }
    )
    const result = cart.change('verified-account', {
      kind: 'set-quantity',
      lineId: '20:0:0',
      quantity: 10
    })
    await (accepted
      ? expect(result).resolves.toMatchObject({
          lines: [
            { productId: '20:0', quantity: 10 },
            { productId: '21:0', quantity: 5 }
          ]
        })
      : expect(result).rejects.toThrow())
  }
)

it('keeps the portal wording when it refuses a quantity', async () => {
  const cart = createPrestaShopCart(
    'connector-0123456789abcdef',
    'https://supplier.example.com',
    '/panier',
    {
      async read() {
        return parseConnectorHtml(`<script>var prestashop = {
          "cart": {"products": [
            {"id_product":20,"name":"Tiramisu","cart_quantity":5,
              "update_quantity_url":"/panier?update=1&id_product=20&token=fixture-cart-token"}
          ]}
        };</script>`)
      },
      async post() {
        return Response.json({
          hasError: true,
          errors: ['<p>La quantité minimale pour ce produit est de <b>6</b>.</p>']
        })
      }
    }
  )
  await expect(
    cart.change('verified-account', { kind: 'set-quantity', lineId: '20:0:0', quantity: 7 })
  ).rejects.toMatchObject({
    portalMessage: 'La quantité minimale pour ce produit est de 6.'
  })
})
