import { expect, it } from 'vitest'
import { readEasyCmdOrders } from './easycmd-order-reader'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'

const origin = 'https://supplier.example'

const pendingPage = (orders: string, pagination: string) => `
  <table id="ResultSearch" class="table-striped">
    <tr><th>Date</th><th>Commande</th><th>Code Client</th></tr>
    ${orders}
  </table>
  ${pagination}
`

const emptyPendingPage = `<title>Commandes en attente - Grossiste de recette</title>
  <div class="container body-content">
    <h2>Commandes en attente</h2><h4>Aucune commandes en attentes</h4>
    <div class="modal"><h4>Modal title</h4><form></form></div>
  </div>`

function orderPageResponse(path: string, html: string) {
  const response = new Response(html, { headers: { 'content-type': 'text/html' } })
  Object.defineProperty(response, 'url', { value: `${origin}${path}` })
  return response
}

it('imports ten validated orders with their lines after the official empty pending list', async () => {
  const ids = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110]
  const pages: Record<string, string> = {
    '/Home/CommandesEnAttente': emptyPendingPage,
    '/Home/CommandesValide': `<table class="table-striped">
      <tr><th>Date de validation</th><th>Commande</th><th></th></tr>
      ${ids.map((id) => `<tr><td>08/12/2026</td><td>CM000${id}</td><td><a class="detail" data-url="/Home/_DetailCommande?idCommande=${id}">Détails</a></td></tr>`).join('')}
    </table>`
  }
  for (const id of ids) {
    pages[`/Home/_DetailCommande?idCommande=${id}`] = `<table>
      <tr><th>Article</th><th>Quantité</th><th>P.U. HT €</th><th>Total HT €</th></tr>
      <tr><td>Pain</td><td>2</td><td>4,20</td><td>8,40</td></tr></table>`
  }
  const result = await readEasyCmdOrders(origin, async (path) => {
    const html = pages[path]
    if (html === undefined) {
      throw new Error(`Route inattendue: ${path}`)
    }
    return orderPageResponse(path, html)
  })

  expect(result.orders.filter(({ status }) => status === 'En attente')).toEqual([])
  expect(
    result.orders.map(({ reference, status, detailsStatus, lines }) => [
      reference,
      status,
      detailsStatus,
      lines.map(({ name, quantity, totalCents }) => [name, quantity, totalCents])
    ])
  ).toEqual([
    ['CM000101', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000102', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000103', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000104', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000105', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000106', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000107', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000108', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000109', 'Validée', 'available', [['Pain', 2, 840]]],
    ['CM000110', 'Validée', 'available', [['Pain', 2, 840]]]
  ])
  expect(result.orderCoverage).toEqual({ pages: 2, complete: false, scope: 'portal-latest' })
  expect(result.notice).toBeUndefined()
})

const validatedPage = (ids: number[], pagination: string) => `<table class="table-striped">
    <tr><th>Date de validation</th><th>Date de livraison</th><th>Commande</th></tr>
    ${ids.map((id) => `<tr><td>08/12/2026</td><td>09/12/2026</td><td>CM000${id}</td></tr>`).join('')}
  </table>${pagination}`

const navbar = `<nav class="navbar"><a href="/Home/CommandesEnAttente">En attente</a><a href="/Home/CommandesValide">Validées</a></nav>`

it('reads every linked page of validated orders and reports a complete history', async () => {
  const pages: Record<string, string> = {
    '/Home/CommandesEnAttente': emptyPendingPage,
    '/Home/CommandesValide': validatedPage([101, 102], '<a href="?Page_no=2">2</a>'),
    '/Home/CommandesValide?Page_no=2': validatedPage(
      [103, 104],
      '<a href="?Page_no=1">1</a><a href="?Page_no=3">3</a>'
    ),
    '/Home/CommandesValide?Page_no=3': validatedPage([105], '<a href="?Page_no=2">2</a>')
  }
  const result = await readEasyCmdOrders(origin, async (path) => {
    const html = pages[path]
    if (html === undefined) {
      throw new Error(`Route inattendue: ${path}`)
    }
    return orderPageResponse(path, html)
  })

  expect(result.orders.map(({ reference }) => reference)).toEqual([
    'CM000101',
    'CM000102',
    'CM000103',
    'CM000104',
    'CM000105'
  ])
  expect(result.orderCoverage).toEqual({ pages: 4, complete: true })
})

it.each([
  ['unknown empty page', '<h2>Commandes en attente</h2>'],
  ['incomplete page', emptyPendingPage.replace('<h4>Aucune commandes en attentes</h4>', '')],
  ['error page', emptyPendingPage.replace('Commandes en attente - Grossiste de recette', 'Erreur')],
  ['login page', `${emptyPendingPage}<input type="password">`],
  ['unrecognized table', `${emptyPendingPage}<table><tr><td>Inconnu</td></tr></table>`],
  ['contradictory pagination', `${emptyPendingPage}<a href="?Page_no=2">2</a>`]
])('rejects an %s instead of treating it as an empty pending list', async (_label, html) => {
  await expect(
    readEasyCmdOrders(origin, async (path) => orderPageResponse(path, html))
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})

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
  const result = await readEasyCmdOrders(
    origin,
    async (path) => {
      const html = pages[path]
      if (html === undefined) {
        throw new Error(`Route inattendue: ${path}`)
      }
      const response = new Response(html, { headers: { 'content-type': 'text/html' } })
      Object.defineProperty(response, 'url', { value: `${origin}${path}` })
      return response
    },
    { knownOrderDetails: new Set(['CM000135']) }
  )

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
})

it.each<{
  name: string
  pages: Record<string, string>
  references: string[]
  coverage: { pages: number; complete: boolean; scope?: 'portal-latest' }
}>([
  {
    name: 'a menu link back to the first page is not a pager',
    pages: {
      '/Home/CommandesEnAttente': `${navbar}${emptyPendingPage}`,
      '/Home/CommandesValide': `${navbar}${validatedPage([101, 102], '')}`
    },
    references: ['CM000101', 'CM000102'],
    coverage: { pages: 2, complete: false, scope: 'portal-latest' }
  },
  {
    name: 'a rate-limited older page keeps the validated orders already read',
    pages: {
      '/Home/CommandesEnAttente': emptyPendingPage,
      '/Home/CommandesValide': validatedPage([101, 102], '<a href="?Page_no=2">2</a>')
    },
    references: ['CM000101', 'CM000102'],
    coverage: { pages: 2, complete: false }
  }
])('$name', async ({ pages, references, coverage }) => {
  const result = await readEasyCmdOrders(origin, async (path) => {
    const html = pages[path]
    if (html === undefined) {
      throw new SupplierPortalHttpError('rate limited', 429)
    }
    return orderPageResponse(path, html)
  })

  expect(result.orders.map(({ reference }) => reference)).toEqual(references)
  expect(result.orderCoverage).toEqual(coverage)
  expect(result.notice).toBeDefined()
})
