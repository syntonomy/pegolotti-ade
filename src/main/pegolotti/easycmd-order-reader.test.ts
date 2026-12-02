import { expect, it } from 'vitest'
import { readEasyCmdOrders } from './easycmd-order-reader'

const origin = 'https://supplier.example'

const pendingPage = (orders: string, pagination: string) => `
  <table id="ResultSearch" class="table-striped">
    <tr><th>Date</th><th>Commande</th><th>Code Client</th></tr>
    ${orders}
  </table>
  ${pagination}
`

it('imports pending orders across linked pages and preserves the validated status of a shared order', async () => {
  const pages: Record<string, string> = {
    '/Home/CommandesEnAttente': pendingPage(
      '<tr><td>24/11/2026 12:01:00</td><td>CM000135</td><td>12</td></tr>',
      '<a href="?Page_no=2">2</a>'
    ),
    '/Home/CommandesEnAttente?Page_no=2': pendingPage(
      '<tr><td>20/10/2026 09:02:00</td><td>CM000124</td><td>12</td></tr>',
      '<a href="?Page_no=1">1</a>'
    ),
    '/Home/CommandesValide': `
      <table class="table-striped">
        <tr><th>Date de validation</th><th>Date de livraison</th><th>Commande</th><th></th></tr>
        <tr><td>20/10/2026 12:04:00</td><td>21/10/2026</td><td>CM000124</td><td></td></tr>
      </table>
    `
  }
  const { orders } = await readEasyCmdOrders(origin, async (path) => {
    const page = pages[path]
    if (!page) {
      throw new Error(`Unexpected fixture read ${path}`)
    }
    const response = new Response(page, { headers: { 'content-type': 'text/html' } })
    Object.defineProperty(response, 'url', { value: `${origin}${path}` })
    return response
  })
  expect(orders).toMatchObject([
    { reference: 'CM000135', orderedOn: '2026-11-24', status: 'En attente', source: 'portal' },
    { reference: 'CM000124', orderedOn: '2026-10-20', status: 'Validée', source: 'portal' }
  ])
})

it('imports observed order lines through the authenticated detail link', async () => {
  const pages: Record<string, string> = {
    '/Home/CommandesEnAttente': pendingPage(
      `<tr><td>24/11/2026 12:01:00</td><td>CM000135</td><td>12</td>
      <td><a class="detail" data-url="/Home/_DetailCommande?idCommande=135&amp;clientNom=privé">Détails</a></td></tr>`,
      ''
    ),
    '/Home/_DetailCommande?idCommande=135': `
      <table><tr><th>Article</th><th>Quantité</th><th>P.U. HT €</th><th>Total HT €</th></tr>
        <tr><td>Pain</td><td>2,5</td><td>4,20</td><td>10,50 €</td></tr>
        <tr><td>Farine</td><td>3</td><td></td><td></td></tr>
        <tr><td colspan="4">Total de la commande</td></tr>
      </table>`,
    '/Home/CommandesValide': `
      <table class="table-striped"><tr><th>Date de validation</th><th>Commande</th></tr></table>`
  }
  const result = await readEasyCmdOrders(origin, async (path) => {
    const html = pages[path]
    if (html === undefined) {
      throw new Error(`Route inattendue: ${path}`)
    }
    const response = new Response(html, { headers: { 'content-type': 'text/html' } })
    Object.defineProperty(response, 'url', { value: `${origin}${path}` })
    return response
  })

  expect(result).toMatchObject({
    orders: [
      {
        reference: 'CM000135',
        detailsStatus: 'available',
        lines: [
          {
            name: 'Pain',
            quantity: 2.5,
            reference: null,
            unitPriceCents: 420,
            totalCents: 1050,
            taxBasis: 'HT'
          },
          {
            name: 'Farine',
            quantity: 3,
            reference: null,
            unitPriceCents: null,
            totalCents: null,
            taxBasis: 'HT'
          }
        ]
      }
    ]
  })
  expect(result.notice).toBeUndefined()
})
