import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { runSupplierConnectorProgram } from './connector-program'
import { runConnectorProgram } from './connector-program-runtime'
import { readConnectorResponse } from './declarative-supplier-response'
import { declarativeCatalogue } from './declarative-supplier-payloads'

function manifest(source: string) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur programmé',
    origin: 'https://script.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/products',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Aucune facture disponible.' },
    programs: {
      catalogue: { source, reads: [{ path: '/details/:id' }] }
    },
    recipe: {
      account: '{}',
      catalogueFirst: '{}',
      catalogueNext: '{}',
      orders: '{}',
      cart: ['{}', '{}', '{}', '{}', '{}']
    }
  })
}

it('imports products through a generated program with chained pagination, nested HTML and detail joins', async () => {
  const definition = manifest(`
    const products = [];
    for (let cursor = null, page = 0; page < 3; page++) {
      const response = broker.read(cursor ? '/products?cursor=' + cursor : input.path);
      for (const article of broker.select(response.body, {tag:'article'})) {
        const name = broker.select(article.html, {tag:'h2'})[0].text;
        const detail = JSON.parse(broker.read(broker.resolve('/details/' + article.attributes['data-id'])).body);
        products.push({id:detail.id, name,amountCents:detail.cents,minQuantity:detail.minimum,quantityStep:detail.step});
      }
      const next = broker.select(response.body, {className:'next'})[0];
      if (!next) break;
      cursor = next.attributes['data-cursor'];
    }
    return {products,nextCursor:null};`)
  const pages = new Map([
    [
      '/products',
      '<article data-id="a"><h2>Riz</h2></article><a class="next" data-cursor="2"></a>'
    ],
    ['/products?cursor=2', '<article data-id="b"><h2>Huile</h2></article>'],
    ['/details/a', '{"id":"a","cents":153,"minimum":5,"step":5}'],
    ['/details/b', '{"id":"b","cents":699,"minimum":2,"step":2}']
  ])
  const read = async (value: string) => {
    const url = new URL(value)
    const body = pages.get(url.pathname + url.search)
    if (!body) {
      throw new Error('route unavailable')
    }
    const response = new Response(body)
    Object.defineProperty(response, 'url', { value: url.href })
    return response
  }
  await expect(
    readConnectorResponse(
      { read, readJson: read },
      definition,
      'catalogue',
      '/products',
      declarativeCatalogue
    )
  ).resolves.toEqual({
    products: [
      { id: 'a', name: 'Riz', amountCents: 153, minQuantity: 5, quantityStep: 5 },
      { id: 'b', name: 'Huile', amountCents: 699, minQuantity: 2, quantityStep: 2 }
    ],
    nextCursor: null
  })
})

it('keeps generated code outside the host and denies undeclared requests and writes in read roles', async () => {
  await expect(
    runConnectorProgram(
      {
        source:
          'return [typeof process,typeof require,typeof fetch,typeof Date,typeof Math.random];'
      },
      {}
    )
  ).resolves.toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined'])
  const read = async () => new Response('{}')
  const postJson = async () => Response.json({ success: true })
  await expect(
    runSupplierConnectorProgram(
      manifest("return broker.read('https://outside.example.com/data')"),
      'catalogue',
      {},
      { read, postJson }
    )
  ).rejects.toThrow()
  await expect(
    runSupplierConnectorProgram(
      manifest("return broker.write({path:'/cart/lines',encoding:'json',body:{}})"),
      'catalogue',
      {},
      { read, postJson }
    )
  ).rejects.toThrow()
})

it('only writes a declared cart destination after authorization and prevents a second write', async () => {
  let authorized = false
  const definition = manifest('return {}')
  definition.programs!.cartChange = {
    source:
      "return broker.write({path:'/cart/lines',encoding:'json',body:{reference:'a',quantity:5}});"
  }
  const read = async () => new Response('{}')
  const postJson = async (_path: string, body: unknown) => {
    expect(authorized).toBe(true)
    expect(body).toEqual({ reference: 'a', quantity: 5 })
    return Response.json({ success: true })
  }
  await expect(
    runSupplierConnectorProgram(definition, 'cartChange', {}, { read, postJson }, () => {
      authorized = true
    })
  ).resolves.toMatchObject({ status: 200, body: '{"success":true}' })
  definition.programs!.cartChange.source =
    "broker.write({path:'/cart/lines',encoding:'json',body:{reference:'a',quantity:5}}); return broker.write({path:'/cart/lines',encoding:'json',body:{reference:'a',quantity:5}});"
  await expect(
    runSupplierConnectorProgram(definition, 'cartChange', {}, { read, postJson }, () => {
      authorized = true
    })
  ).rejects.toThrow()
})

it('interrupts an unbounded generated computation and rejects allocations beyond its isolated heap', async () => {
  await expect(runConnectorProgram({ source: 'while (true) {}' }, {})).rejects.toThrow(
    'program-execution-limit'
  )
  await expect(
    runConnectorProgram({ source: 'return new Array(100000000).fill("x");' }, {})
  ).rejects.toThrow()
})

it('rechecks the authenticated account immediately before a generated cart write', async () => {
  const definition = manifest('return {}')
  definition.programs!.cart = { source: 'return JSON.parse(broker.read(input.path).body);' }
  definition.programs!.cartChange = {
    source:
      "broker.read('/probe'); return broker.write({path:'/cart/lines',encoding:'json',body:{sku:'a',quantity:10}});",
    reads: [{ path: '/probe' }]
  }
  let account = 'first'
  let changeAccount = false
  let quantity = 5
  let authorized = false
  const read = async (value: string) => {
    const path = new URL(value, definition.origin).pathname
    if (path === '/account') {
      return Response.json({ id: account, authenticated: true })
    }
    if (path === '/probe') {
      if (changeAccount) {
        account = 'second'
      }
      return Response.json({ ready: true })
    }
    const response = Response.json({
      lines: [
        { id: 'a-line', productId: 'a', name: 'Riz', quantity },
        { id: 'b-line', productId: 'b', name: 'Huile', quantity: 2 }
      ],
      totalCents: 1000
    })
    Object.defineProperty(response, 'url', { value: new URL(value, definition.origin).href })
    return response
  }
  const adapter = createDeclarativeSupplierAdapter('connector-0123456789abcdef', definition, {
    read,
    readJson: read,
    openLogin: async () => {},
    postJson: async () => {
      expect(authorized).toBe(true)
      quantity = 10
      return Response.json({ success: true })
    }
  })
  const key = await adapter.verifyAccount!()
  await expect(
    adapter.cart!.change(
      key,
      { kind: 'set-quantity', lineId: 'a-line', quantity: 10 },
      undefined,
      undefined,
      () => {
        authorized = true
      }
    )
  ).resolves.toMatchObject({
    lines: [
      { id: 'a-line', productId: 'a', quantity: 10 },
      { id: 'b-line', productId: 'b', quantity: 2 }
    ]
  })
  quantity = 5
  changeAccount = true
  await expect(
    adapter.cart!.change(
      key,
      { kind: 'set-quantity', lineId: 'a-line', quantity: 10 },
      undefined,
      undefined,
      () => {
        authorized = true
      }
    )
  ).rejects.toThrow()
  expect(quantity).toBe(5)
})

it('prevents a cart effect when authorization completes after the program expires', async () => {
  const definition = manifest('return {}')
  definition.programs!.cartChange = {
    source: "return broker.write({path:'/cart/lines',encoding:'json',body:{sku:'a',quantity:10}});"
  }
  const started = Date.now()
  let expired = false
  let quantity = 5
  const now = vi.spyOn(Date, 'now').mockImplementation(() => (expired ? started + 120001 : started))
  try {
    await expect(
      runSupplierConnectorProgram(
        definition,
        'cartChange',
        {},
        {
          read: async () => Response.json({}),
          postJson: async () => {
            quantity = 10
            return Response.json({ success: true })
          }
        },
        () => {
          expired = true
        }
      )
    ).rejects.toThrow()
    expect(quantity).toBe(5)
  } finally {
    now.mockRestore()
  }
})
