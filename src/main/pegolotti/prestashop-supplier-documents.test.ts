import type * as timers from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { parseConnectorHtml } from './declarative-supplier-response'
import {
  collectPrestaShopDocuments,
  readPrestaShopAccountKey
} from './prestashop-supplier-documents'

const fixtureNow = 1_800_000_000_000
beforeEach(() => {
  vi.useFakeTimers({ now: fixtureNow, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof timers>()),
  setTimeout: async () => {}
}))

const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  name: 'Portail de recette',
  origin: 'https://documents.example.com',
  loginPath: '/identification',
  version: 1,
  orderSource: 'portal',
  prestashopDocuments: true,
  invoiceImport: { mode: 'manual', reason: 'Pas de document publié.' },
  routes: {
    account: '/compte',
    catalogue: '/catalogue',
    orders: '/commandes',
    cart: '/panier',
    cartMutation: '/panier/modification'
  }
})

const customer =
  '<script>var prestashop = {"customer":{"is_logged":true,"email":"compte@recette.invalid"}};</script>'
const history = (orders: number[], next = '') =>
  `<body id="history">${customer}<main id="content"><table><thead>
   <tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th></tr>
   </thead><tbody>${orders
     .map(
       (order) => `<tr>
   <td>CMD-${order}</td><td>13/11/2026</td><td>5,50 €</td><td>Livrée</td>
   <td><a href="/index.php?controller=order-detail&amp;id_order=${order}">Détail</a></td></tr>`
     )
     .join('')}
   </tbody></table>${next}</main></body>`
const detail = (product: string) =>
  `<body id="order-detail">${customer}<main id="content"><table id="order-products">
   <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire HT</th><th>Prix total HT</th></tr></thead>
   <tbody><tr><td>${product}</td><td>2</td><td>2,75 €</td><td>5,50 €</td></tr></tbody></table></main></body>`

function portalPage(url: string, page: string): Response {
  const response = new Response(page, { headers: { 'content-type': 'text/html' } })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

it('reads linked orders across history pages and keeps an invalid navigation partial', async () => {
  const pages = new Map([
    ['/commandes', history([42], '<a rel="next" href="?page=2">Suivante</a>')],
    ['/commandes?page=2', history([57], '<a rel="next" href="/panier?page=3">Suivante</a>')],
    ['/index.php?controller=order-detail&id_order=42', detail('Farine')],
    ['/index.php?controller=order-detail&id_order=57', detail('Sucre')]
  ])
  const read = vi.fn(async (value: string) => {
    const url = new URL(value)
    const page = pages.get(`${url.pathname}${url.search}`)
    if (!page) {
      throw new Error('Page non observée.')
    }
    return portalPage(value, page)
  })
  const downloadInvoice = vi.fn()
  const account = readPrestaShopAccountKey(parseConnectorHtml(customer), manifest.origin)!
  const result = await collectPrestaShopDocuments(
    'connector-0123456789abcdef',
    manifest,
    read,
    account,
    1,
    { accountKey: account, knownInvoices: new Set(), downloadInvoice }
  )
  expect(result.orders).toMatchObject([
    {
      reference: 'CMD-42',
      source: 'portal',
      detailsStatus: 'available',
      lines: [{ name: 'Farine', quantity: 2, totalCents: 550 }]
    },
    {
      reference: 'CMD-57',
      source: 'portal',
      detailsStatus: 'available',
      lines: [{ name: 'Sucre', quantity: 2, totalCents: 550 }]
    }
  ])
  expect(result.invoices).toEqual([])
  expect(read).not.toHaveBeenCalledWith(
    'https://documents.example.com/panier?page=3',
    expect.anything()
  )
  expect(downloadInvoice).not.toHaveBeenCalled()
  expect(result.notice).toBeDefined()
})

it('imports the pending history beyond the initial 24 details without rereading known ones', async () => {
  const orders = Array.from({ length: 26 }, (_, index) => index + 1)
  const read = vi.fn(async (value: string) => {
    const url = new URL(value)
    if (url.pathname === '/commandes') {
      return portalPage(value, history(orders))
    }
    return portalPage(value, detail('Sucre'))
  })
  const account = readPrestaShopAccountKey(parseConnectorHtml(customer), manifest.origin)!
  const result = await collectPrestaShopDocuments(
    'connector-0123456789abcdef',
    manifest,
    read,
    account,
    1,
    {
      accountKey: account,
      knownInvoices: new Set(),
      knownOrderDetails: new Set(['prestashop-order-1']),
      downloadInvoice: vi.fn()
    }
  )
  expect(result.orders?.find(({ reference }) => reference === 'CMD-26')).toMatchObject({
    detailsStatus: 'available',
    lines: [{ name: 'Sucre', quantity: 2, totalCents: 550 }]
  })
  expect(result.notice).toBeUndefined()
  expect(read).not.toHaveBeenCalledWith(
    'https://documents.example.com/index.php?controller=order-detail&id_order=1',
    expect.anything()
  )
})

it('preserves the details already read when the portal asks to slow down', async () => {
  const read = vi.fn(async (value: string) => {
    const url = new URL(value)
    if (url.pathname === '/commandes') {
      return portalPage(value, history([42, 57, 63]))
    }
    if (url.searchParams.get('id_order') === '57') {
      return new Response(null, { status: 429, headers: { 'retry-after': '120' } })
    }
    return portalPage(value, detail('Farine'))
  })
  const account = readPrestaShopAccountKey(parseConnectorHtml(customer), manifest.origin)!
  const reportReadFailure = vi.fn()
  const result = await collectPrestaShopDocuments(
    'connector-0123456789abcdef',
    manifest,
    read,
    account,
    1,
    { accountKey: account, knownInvoices: new Set(), downloadInvoice: vi.fn(), reportReadFailure }
  )
  expect(result.orders).toMatchObject([
    { reference: 'CMD-42', detailsStatus: 'available', lines: [{ name: 'Farine' }] },
    { reference: 'CMD-57', detailsStatus: 'unavailable', lines: [] },
    { reference: 'CMD-63', detailsStatus: 'unavailable', lines: [] }
  ])
  expect(result.notice).toBeDefined()
  expect(reportReadFailure).toHaveBeenCalledWith('orders', expect.objectContaining({ status: 429 }))
})

it('samples live-check details explicitly while keeping every summary and leaving the business import complete', async () => {
  const { readConnectorLiveCapabilities } = await import('./connector-live-capability-read')
  const account = readPrestaShopAccountKey(parseConnectorHtml(customer), manifest.origin)!
  const read = async (value: string) =>
    portalPage(
      value,
      new URL(value).pathname === '/commandes' ? history([42, 57, 63, 81]) : detail('Farine')
    )
  const proof = await readConnectorLiveCapabilities(
    manifest,
    {
      id: 'connector-0123456789abcdef',
      name: 'Recette',
      description: 'Recette',
      collectDocuments: (revision, context) =>
        collectPrestaShopDocuments(
          'connector-0123456789abcdef',
          manifest,
          read,
          account,
          revision,
          context
        )
    },
    account,
    undefined,
    () => {},
    fixtureNow + 90000
  )
  expect(proof).toMatchObject({ ordersRead: { listed: 4, detailed: 3, lines: 3, sampled: true } })
  const result = await collectPrestaShopDocuments(
    'connector-0123456789abcdef',
    manifest,
    read,
    account,
    1,
    {
      accountKey: account,
      knownInvoices: new Set(),
      downloadInvoice: vi.fn()
    }
  )
  expect(result.orders).toMatchObject([
    {
      reference: 'CMD-42',
      detailsStatus: 'available',
      totalCents: 550,
      lines: [{ name: 'Farine' }]
    },
    {
      reference: 'CMD-57',
      detailsStatus: 'available',
      totalCents: 550,
      lines: [{ name: 'Farine' }]
    },
    {
      reference: 'CMD-63',
      detailsStatus: 'available',
      totalCents: 550,
      lines: [{ name: 'Farine' }]
    },
    {
      reference: 'CMD-81',
      detailsStatus: 'available',
      totalCents: 550,
      lines: [{ name: 'Farine' }]
    }
  ])
  expect(result.notice).toBeUndefined()
})
