import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import {
  declarativeAccount,
  declarativeCatalogue,
  declarativeOrders
} from './declarative-supplier-payloads'
import { readConnectorResponse } from './declarative-supplier-response'
import { SupplierPortalContractError } from './supplier-failure-log'
import { SupplierLoginRequired } from './supplier-adapter'

function manifest() {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur de recette',
    origin: 'https://orders.example.com',
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/shop',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/items'
    },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Import manuel' },
    renderedNetwork: {
      account: { pagePath: '/account', responsePath: '/api/customer' },
      catalogue: { pagePath: '/shop', responsePath: '/api/products' }
    },
    responses: {
      account: { kind: 'record', fields: { id: { kind: 'get', path: ['customer', 'key'] } } },
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            path: ['items'],
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'get', path: ['sku'] },
                name: { kind: 'get', path: ['label'] },
                amountCents: { kind: 'get', path: ['cents'] }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: { account: {}, catalogueFirst: {}, catalogueNext: {}, cart: [{}, {}, {}, {}, {}] }
  })
}

it('projects and validates account and catalogue inside the rendered response boundary without returning the raw payload', async () => {
  const config = manifest()
  const transport = {
    read: async () => new Response('', { status: 500 }),
    readJson: async () => new Response('', { status: 500 }),
    readRenderedNetwork: async <T>(
      pagePath: string,
      responsePath: string,
      project: (value: unknown) => T
    ) => {
      if (pagePath === '/account' && responsePath === '/api/customer') {
        return project({ customer: { key: 'customer-fixture' }, access_token: 'synthetic-secret' })
      }
      if (pagePath === '/shop' && responsePath === '/api/products') {
        return project({
          items: [{ sku: 'RICE-10', label: 'Riz', cents: 1250, internal: 'private' }],
          access_token: 'synthetic-secret'
        })
      }
      throw new Error('Unapproved fixture route')
    }
  }
  const account = await readConnectorResponse(
    transport,
    config,
    'account',
    '/account',
    declarativeAccount
  )
  expect(account).toEqual({ id: 'customer-fixture' })
  const catalogue = await readConnectorResponse(
    transport,
    config,
    'catalogue',
    '/shop',
    declarativeCatalogue
  )
  expect(catalogue).toMatchObject({
    products: [{ id: 'RICE-10', name: 'Riz', amountCents: 1250 }],
    nextCursor: null
  })
  expect(catalogue).not.toHaveProperty('access_token')
  expect(catalogue.products[0]).not.toHaveProperty('internal')
})

it('refuses undeclared rendered routes, missing transports and malformed canonical data while preserving ordinary roles', async () => {
  const config = manifest()
  const transport = {
    read: async () => new Response('{}'),
    readJson: async () => new Response('{"orders":[]}'),
    readRenderedNetwork: async <T>(
      _page: string,
      _response: string,
      project: (value: unknown) => T
    ) => project({ customer: { key: {} } })
  }
  await expect(
    readConnectorResponse(transport, config, 'account', '/other', declarativeAccount)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  await expect(
    readConnectorResponse(transport, config, 'account', '/account', declarativeAccount)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  const absent = { read: transport.read, readJson: transport.readJson }
  await expect(
    readConnectorResponse(absent, config, 'account', '/account', declarativeAccount)
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  expect(
    await readConnectorResponse(transport, config, 'orders', '/orders', declarativeOrders)
  ).toEqual({ orders: [] })
})

it('recognizes signed-out account responses before requiring an id in static and rendered reads', async () => {
  const original = manifest()
  for (const rendered of [false, true]) {
    for (const projection of [
      undefined,
      {
        kind: 'record',
        fields: {
          id: { kind: 'get', path: ['id'] },
          authenticated: { kind: 'get', path: ['authenticated'] }
        }
      }
    ]) {
      const config = pegolottiDeclarativeSupplierManifestSchema.parse({
        ...original,
        renderedNetwork: rendered ? original.renderedNetwork : undefined,
        responses: { ...original.responses, account: projection }
      })
      let payload: unknown = { authenticated: false }
      const transport = {
        read: async () => Response.json(payload),
        readJson: async () => Response.json(payload),
        readRenderedNetwork: async <T>(
          _page: string,
          _response: string,
          project: (value: unknown) => T
        ) => project(payload)
      }
      const read = () =>
        readConnectorResponse(transport, config, 'account', '/account', declarativeAccount)
      await expect(read()).rejects.toBeInstanceOf(SupplierLoginRequired)
      payload = { authenticated: true }
      await expect(read()).rejects.toBeInstanceOf(SupplierPortalContractError)
      payload = { id: 'customer-fixture', authenticated: true }
      expect(await read()).toEqual({ id: 'customer-fixture', authenticated: true })
    }
  }
})

it('accepts only canonical same-origin rendered role routes without competing HTML or PrestaShop contracts', () => {
  const config = manifest()
  for (const renderedNetwork of [
    { account: { pagePath: '/other', responsePath: '/api/customer' } },
    { account: { pagePath: '/account', responsePath: 'https://outside.example.com/customer' } },
    { account: { pagePath: '/account', responsePath: '/api/customer?token=synthetic' } },
    { orders: { pagePath: '/orders', responsePath: '/api/orders' } }
  ]) {
    expect(
      pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...config, renderedNetwork }).success
    ).toBe(false)
  }
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({
      ...config,
      htmlJson: { account: 'customer-state' }
    }).success
  ).toBe(false)
  const { cart: _cart, ...recipe } = config.recipe!
  const presta = {
    ...config,
    prestashopCart: true,
    recipe,
    cartVariants: { mode: 'unavailable', reason: 'Pas de changement de variante' },
    routes: { ...config.routes, cartMutation: '/cart' }
  }
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...presta, renderedNetwork: undefined })
      .success
  ).toBe(true)
  expect(pegolottiDeclarativeSupplierManifestSchema.safeParse(presta).success).toBe(false)
})

it('reads partial catalogue identities and prices from the portal and refuses fabricated critical fields', async () => {
  const fields = {
    id: { kind: 'get', path: ['sku'] },
    name: { kind: 'get', path: ['label'] },
    amountCents: { kind: 'get', path: ['cents'] },
    taxBasis: { kind: 'literal', value: 'HT' }
  }
  const catalogue = (itemFields = fields) => ({
    kind: 'record',
    fields: {
      products: { kind: 'list', path: ['items'], item: { kind: 'record', fields: itemFields } },
      nextCursor: { kind: 'literal', value: null }
    }
  })
  const accountFields = {
    id: { kind: 'get', path: ['customer', 'key'] },
    authenticated: { kind: 'get', path: ['authenticated'] }
  }
  const input = {
    version: 1,
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    name: 'Fournisseur de recette',
    origin: 'https://orders.example.com',
    loginPath: '/login',
    routes: { account: '/shop', catalogue: '/shop' },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Seules les références et leurs prix sont lus.' },
    checkout: { state: 'unavailable', reason: 'Aucun panier observé sur le portail.' },
    renderedNetwork: {
      account: { pagePath: '/shop', responsePath: '/api/customer' },
      catalogue: { pagePath: '/shop', responsePath: '/api/products' }
    },
    responses: { account: { kind: 'record', fields: accountFields }, catalogue: catalogue() },
    recipe: {
      account: { id: 'customer-fixture', authenticated: true },
      catalogueFirst: { items: [] }
    }
  }
  const config = pegolottiDeclarativeSupplierManifestSchema.parse(input)
  const transport = {
    read: async () => new Response('', { status: 500 }),
    readJson: async () => new Response('', { status: 500 }),
    readRenderedNetwork: async <T>(
      _page: string,
      response: string,
      project: (value: unknown) => T
    ) =>
      project(
        response === '/api/customer'
          ? { customer: { key: 'customer-fixture' }, authenticated: true }
          : { items: [{ sku: 'RICE-10', label: 'Riz', cents: 1250 }] }
      )
  }
  expect(
    await readConnectorResponse(transport, config, 'account', '/shop', declarativeAccount)
  ).toEqual({ id: 'customer-fixture', authenticated: true })
  expect(
    await readConnectorResponse(transport, config, 'catalogue', '/shop', declarativeCatalogue)
  ).toEqual({
    products: [{ id: 'RICE-10', name: 'Riz', amountCents: 1250, taxBasis: 'HT' }],
    nextCursor: null
  })
  for (const field of ['id', 'name', 'amountCents']) {
    for (const expression of [
      { kind: 'literal', value: 'invented' },
      { kind: 'get', path: ['unavailable'], fallback: 'invented' },
      { kind: 'get', path: ['unavailable'], values: { observed: 'invented' } }
    ]) {
      expect(
        pegolottiDeclarativeSupplierManifestSchema.safeParse({
          ...input,
          responses: {
            ...input.responses,
            catalogue: catalogue({ ...fields, [field]: expression })
          }
        }).success
      ).toBe(false)
    }
  }
  for (const field of ['id', 'authenticated']) {
    for (const expression of [
      { kind: 'literal', value: true },
      { kind: 'get', path: ['unavailable'], fallback: true },
      { kind: 'get', path: ['unavailable'], values: { observed: true } }
    ]) {
      expect(
        pegolottiDeclarativeSupplierManifestSchema.safeParse({
          ...input,
          responses: {
            ...input.responses,
            account: { kind: 'record', fields: { ...accountFields, [field]: expression } }
          }
        }).success
      ).toBe(false)
    }
  }
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({
      ...input,
      renderedNetwork: { ...input.renderedNetwork, account: input.renderedNetwork.catalogue }
    }).success
  ).toBe(false)
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({ ...input, renderedNetwork: undefined })
      .success
  ).toBe(false)
  const canonical = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...input,
    responses: undefined
  })
  const canonicalTransport = {
    ...transport,
    readRenderedNetwork: async <T>(
      _page: string,
      _response: string,
      project: (value: unknown) => T
    ) =>
      project({
        products: [{ id: 'RICE-10', name: 'Riz', amountCents: 1250, taxBasis: 'HT' }],
        nextCursor: null
      })
  }
  expect(
    await readConnectorResponse(
      canonicalTransport,
      canonical,
      'catalogue',
      '/shop',
      declarativeCatalogue
    )
  ).toEqual({
    products: [{ id: 'RICE-10', name: 'Riz', amountCents: 1250, taxBasis: 'HT' }],
    nextCursor: null
  })
})
