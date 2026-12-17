import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Cookie, CookiesGetFilter } from 'electron'
import { expect, it, vi } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorProjectionSchema } from '../../shared/pegolotti-connector-projection'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { projectConnectorResponse } from './declarative-supplier-projection'
import { DeclarativeSupplierSession } from './declarative-supplier-session'
import { SupplierLoginRequired } from './supplier-adapter'
import { parseHtml } from './supplier-html'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('electron', () => ({
  net: { request },
  session: {
    fromPartition: () => ({
      cookies: Object.assign(new EventEmitter(), {
        async get(_filter: CookiesGetFilter): Promise<Cookie[]> {
          return []
        }
      }),
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {}, onHeadersReceived() {} },
      clearStorageData: () => Promise.resolve(),
      on() {},
      off() {}
    })
  }
}))

const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  version: 1,
  name: 'Grossiste de recette',
  origin: 'https://grossiste.example.com',
  loginPath: '/connection',
  routes: {
    account: '/api/me',
    catalogue: '/api/catalogue',
    orders: '/api/orders',
    invoices: '/api/invoices',
    invoicePdf: '/api/invoice/pdf',
    cart: '/api/cart',
    cartMutation: '/api/cart/lines'
  },
  dispatchOffer: { path: '/api/product-availability', referenceParameter: 'sku' },
  orderSource: 'portal'
})
const id = 'connector-835fd318048ceef7'
const saved: PegolottiCatalogueProduct = {
  supplierId: id,
  id: 'rice-5',
  reference: 'RIZ-5',
  name: 'Riz basmati',
  variantGroupId: 'rice',
  variant: '5 kg',
  packaging: 'Sac de 5 kg',
  unit: 'sac',
  sourceUrl: 'https://grossiste.example.com/catalogue/riz-5',
  observedAt: '2026-10-20T09:00:00.000Z',
  amountCents: 2100,
  availability: 'available',
  taxBasis: 'HT'
}
const pricePath = '/api/product-availability?sku=rice-5'

function setup(
  offerOverrides?: Record<string, unknown>,
  productOverrides?: Record<string, unknown>
) {
  let account = 'fixture-account'
  const offer = {
    product: { ...saved, amountCents: 2300, ...productOverrides },
    currency: 'EUR',
    priceBasis: 'pack',
    stockPacks: 6,
    ...offerOverrides
  }
  const readJson = vi.fn(async (path: string) => {
    if (path === '/api/me') {
      return Response.json({ id: account })
    }
    expect(path).toBe(pricePath)
    return Response.json(offer)
  })
  const transport = { openLogin: vi.fn(), readJson, read: vi.fn(), postJson: vi.fn() }
  const adapter = createDeclarativeSupplierAdapter(id, manifest, transport)
  return { adapter, offer, transport, switchAccount: () => (account = 'another-account') }
}

it.each([
  ['a different SKU', {}, { id: 'rice-10' }],
  ['a different merchant reference', {}, { reference: 'NEW' }],
  ['a different variant group', {}, { variantGroupId: 'new-group' }],
  ['a different variant', {}, { variant: '10 kg' }],
  ['a different lot', {}, { packaging: 'Sac de 10 kg' }],
  ['a different unit', {}, { unit: 'kg' }],
  [
    'a different net weight with the same label',
    {},
    { attributes: [{ name: 'Poids net', value: '10 kg' }] }
  ],
  ['a URL outside the portal origin', {}, { sourceUrl: 'https://tier.example.com/riz-5' }],
  ['a URL for another product', {}, { sourceUrl: '/catalogue/riz-10' }],
  ['a different currency', { currency: 'CHF' }, {}],
  ['a price per kg', { priceBasis: 'kg' }, {}]
])('rejects %s without writing to the portal', async (_label, offerOverrides, productOverrides) => {
  const { adapter, transport } = setup(offerOverrides, productOverrides)
  const account = await adapter.verifyAccount!()
  await expect(adapter.readDispatchOffer!(account, saved)).rejects.toThrow()
  expect(transport.postJson).not.toHaveBeenCalled()
})

it('checks the same linked account again before publishing a quoted price', async () => {
  const { adapter, offer, transport, switchAccount } = setup()
  const account = await adapter.verifyAccount!()
  transport.readJson.mockClear()
  transport.readJson.mockImplementationOnce(async () => Response.json({ id: 'fixture-account' }))
  transport.readJson.mockImplementationOnce(async () => {
    switchAccount()
    return Response.json(offer)
  })
  await expect(adapter.readDispatchOffer!(account, saved)).rejects.toThrow(SupplierLoginRequired)
  expect(transport.readJson.mock.calls.map(([path]) => path)).toEqual([
    '/api/me',
    pricePath,
    '/api/me'
  ])
  expect(transport.postJson).not.toHaveBeenCalled()
})

it('preserves proven quote fields when the portal explicitly leaves availability unknown', async () => {
  const { adapter } = setup({ vatRate: null }, { availability: null })
  const account = await adapter.verifyAccount!()
  await expect(adapter.readDispatchOffer!(account, saved)).resolves.toMatchObject({
    product: { amountCents: 2300, taxBasis: 'HT', availability: 'unknown' },
    stockPacks: 6,
    vatRate: null
  })
})

it('keeps separately quoted delivery and pickup prices for the observed purchase mode', async () => {
  const prices = [
    {
      fulfillment: 'delivery',
      amountCents: 2600,
      taxBasis: 'HT',
      priceBasis: 'pack',
      sourceLabel: 'Livraison'
    },
    {
      fulfillment: 'pickup',
      amountCents: 2300,
      taxBasis: 'HT',
      priceBasis: 'pack',
      sourceLabel: 'Sur place'
    }
  ]
  const { adapter } = setup(
    { fulfillment: 'pickup' },
    { prices, priceBasis: 'pack', fulfillment: 'pickup' }
  )
  const account = await adapter.verifyAccount!()
  await expect(adapter.readDispatchOffer!(account, saved)).resolves.toMatchObject({
    fulfillment: 'pickup',
    product: {
      amountCents: 2300,
      fulfillment: 'pickup',
      priceBasis: 'pack',
      prices: [
        {
          fulfillment: 'delivery',
          amountCents: 2600,
          taxBasis: 'HT',
          priceBasis: 'pack',
          sourceLabel: 'Livraison'
        },
        {
          fulfillment: 'pickup',
          amountCents: 2300,
          taxBasis: 'HT',
          priceBasis: 'pack',
          sourceLabel: 'Sur place'
        }
      ]
    }
  })
})

it('retains the supplier’s distinct format, sale unit and contextual prices through catalogue parsing', async () => {
  const adapter = createDeclarativeSupplierAdapter(id, manifest, {
    openLogin: vi.fn(),
    read: vi.fn(),
    postJson: vi.fn(),
    readJson: async (path) =>
      path === '/api/me'
        ? Response.json({ id: 'fixture-account' })
        : Response.json({
            products: [
              {
                id: 'rice-5',
                name: 'Riz',
                format: '12 kg',
                packaging: '5 sachets de 2 kg',
                unit: 'colis',
                amountCents: 2600,
                taxBasis: 'HT',
                fulfillment: 'delivery',
                priceBasis: 'pack',
                prices: [
                  {
                    fulfillment: 'delivery',
                    amountCents: 2600,
                    taxBasis: 'HT',
                    priceBasis: 'pack'
                  },
                  { fulfillment: 'pickup', amountCents: 2300, taxBasis: 'HT', priceBasis: 'pack' }
                ]
              }
            ],
            nextCursor: null
          })
  })
  const account = await adapter.verifyAccount!()
  await expect(adapter.catalogue!(account, null)).resolves.toMatchObject({
    products: [
      {
        id: 'rice-5',
        format: '12 kg',
        packaging: '5 sachets de 2 kg',
        unit: 'colis',
        amountCents: 2600,
        fulfillment: 'delivery',
        priceBasis: 'pack',
        prices: [
          { fulfillment: 'delivery', amountCents: 2600, taxBasis: 'HT', priceBasis: 'pack' },
          { fulfillment: 'pickup', amountCents: 2300, taxBasis: 'HT', priceBasis: 'pack' }
        ]
      }
    ]
  })
})

it.each([
  [{ priceBasis: 'kg' }, {}],
  [{ fulfillment: 'delivery' }, { fulfillment: 'pickup' }]
])(
  'rejects a pack quote whose product price has another basis or purchase mode',
  async (product, offer) => {
    const { adapter } = setup(offer, product)
    const account = await adapter.verifyAccount!()
    await expect(adapter.readDispatchOffer!(account, saved)).rejects.toThrow()
  }
)

it('accepts a signed stock count and permission flags from a declared JSON attribute', async () => {
  const html = parseHtml(`<div id="product-details"
    data-product='{"quantity":"-1386","available_for_order":"1","allow_oosp":true}'></div>`)
  const stockFields = {
    reportedQuantity: 'quantity',
    orderAllowed: 'available_for_order',
    outOfStockOrderAllowed: 'allow_oosp'
  }
  const fields = Object.fromEntries(
    Object.entries(stockFields).map(([name, field]) => [
      name,
      {
        kind: 'element',
        selector: { id: 'product-details' },
        take: 'attribute',
        attribute: 'data-product',
        jsonPath: [field]
      }
    ])
  )
  const stockEvidence = projectConnectorResponse(
    html,
    connectorProjectionSchema.parse({ kind: 'record', fields })
  )
  const { adapter } = setup({ stockPacks: 0 }, { stockEvidence, availability: 'unavailable' })
  const account = await adapter.verifyAccount!()
  await expect(adapter.readDispatchOffer!(account, saved)).resolves.toMatchObject({
    product: {
      availability: 'available',
      stockEvidence: { reportedQuantity: -1386, orderAllowed: true, outOfStockOrderAllowed: true }
    },
    stockPacks: 100_000
  })
})

it('requests the exact supplier reference over GET in the portal session', async () => {
  const client = Object.assign(new EventEmitter(), {
    abort() {},
    end() {
      client.emit(
        'response',
        Object.assign(Readable.from([Buffer.from('{}')]), {
          statusCode: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
    },
    setHeader() {}
  })
  request.mockReturnValue(client)
  const session = new DeclarativeSupplierSession('fixture-profile', id, manifest)
  try {
    for (const path of [
      `https://tier.example.com${pricePath}`,
      '/api/product-availability',
      '/api/product-availability?id=rice-5',
      '/api/product-availability?sku=rice-5&sku=rice-10',
      '/api/product-availability?sku=%20'
    ]) {
      await expect(session.readJson(path)).rejects.toThrow()
    }
    await expect(session.readJson(pricePath)).resolves.toMatchObject({ ok: true })
    expect(request.mock.calls.map(([options]) => [options.method, options.url])).toEqual([
      ['GET', 'https://grossiste.example.com/api/product-availability?sku=rice-5']
    ])
  } finally {
    session.close()
  }
})

it('rejects candidate offer paths that could reuse a cart write or leave the portal', () => {
  for (const path of [
    '//tier.example.com/api/product',
    manifest.routes.cartMutation,
    '/api/checkout'
  ]) {
    expect(
      pegolottiDeclarativeSupplierManifestSchema.safeParse({
        ...manifest,
        dispatchOffer: { path, referenceParameter: 'sku' }
      }).success
    ).toBe(false)
  }
})
