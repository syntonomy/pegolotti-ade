import { expect, it } from 'vitest'
import { parsePrestaShopOrder, type PrestaShopOrderSummary } from './prestashop-order-document'
import { parseHtml } from './supplier-html'

const summary: PrestaShopOrderSummary = {
  orderId: '42',
  detail: new URL('https://shop.example/index.php?controller=order-detail&id_order=42'),
  order: {
    id: 'prestashop-order-42',
    reference: 'CMD-42',
    orderedOn: '2026-11-02',
    status: 'Livré',
    totalCents: null,
    currency: 'EUR',
    source: 'portal',
    lines: [],
    detailsStatus: 'unavailable'
  }
}

const page = (display: string, footer: string) =>
  parseHtml(`<html><head><script>var prestashop = {"configuration":{"display_prices_tax_incl":${display}}};</script></head>
  <body id="order-detail"><main id="content"><table id="order-products">
    <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire</th><th>Prix total</th></tr></thead>
    <tbody><tr><td><strong>TIRAMISU NUTELLA</strong></td><td>4</td><td>3,10 €</td><td>12,40 €</td></tr></tbody>
    <tfoot>${footer}</tfoot>
  </table></main></body></html>`)

it.each([
  ['false', '<tr class="line-total"><td colspan="3">Total HT</td><td>12,40 €</td></tr>', 'HT'],
  ['true', '<tr class="line-total"><td colspan="3">Total TTC</td><td>13,08 €</td></tr>', 'TTC'],
  [
    'false',
    '<tr><td colspan="3">Total HT</td><td>12,40 €</td></tr><tr><td colspan="3">Total TTC</td><td>13,08 €</td></tr>',
    'HT'
  ],
  ['true', '<tr class="line-total"><td colspan="3">Total HT</td><td>12,40 €</td></tr>', null]
] as const)(
  'takes the line tax basis the order page declares (display incl. tax %s)',
  (display, footer, taxBasis) => {
    const order = parsePrestaShopOrder(page(display, footer), summary)

    expect(order.lines).toMatchObject([{ name: 'TIRAMISU NUTELLA', totalCents: 1240, taxBasis }])
  }
)
