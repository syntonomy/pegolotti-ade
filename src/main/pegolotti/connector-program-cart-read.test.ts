import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { runSupplierConnectorProgram } from './connector-program'
import { anyConnectorProgramReadUrl } from './connector-program-read-route'
import { connectorProgramTestSchema, runConnectorProgramTest } from './connector-program-recipe'

function manifest(source: string) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur natif',
    origin: 'https://supplier.example.com',
    loginPath: '/connexion',
    routes: {
      account: '/compte',
      catalogue: '/catalogue',
      orders: '/commandes',
      cart: '/panier',
      cartMutation: '/panier'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Aucune facture publiée.' },
    prestashopCart: true,
    cartVariants: { mode: 'unavailable', reason: 'Aucune variante publiée.' },
    programs: {
      cart: { source },
      cartChange: { source },
      orderConditions: { source, reads: [{ path: '/panier' }] }
    },
    recipe: { account: '{}', catalogueFirst: '{}', catalogueNext: '{}', orders: '{}' }
  })
}

it.each(['cart', 'cartChange', 'orderConditions'] as const)(
  'reads the native displayed cart through the %s program transport',
  async (role) => {
    const definition = manifest("return broker.read('/panier').url;")
    definition.programs!.catalogue = { source: 'return {};', reads: [{ path: '/panier' }] }
    const read = async (value: string) => {
      const response = Response.json({})
      Object.defineProperty(response, 'url', { value })
      return response
    }
    await expect(runSupplierConnectorProgram(definition, role, {}, { read })).resolves.toBe(
      'https://supplier.example.com/panier?action=show'
    )
    expect(anyConnectorProgramReadUrl(definition, '/panier')?.href).toBe(
      'https://supplier.example.com/panier?action=show'
    )
  }
)

it('renders an already canonical cart without changing its query', async () => {
  const definition = manifest("return broker.render('/panier?action=show').url;")
  await expect(
    runSupplierConnectorProgram(
      definition,
      'orderConditions',
      {},
      {
        read: async () => Response.json({}),
        readRenderedDocument: async (value) => {
          if (value !== 'https://supplier.example.com/panier?action=show') {
            throw new Error('Unexpected cart destination')
          }
          return '<body></body>'
        }
      }
    )
  ).resolves.toBe('https://supplier.example.com/panier?action=show')
})

it.each(['read', 'render'] as const)(
  'replays bare and canonical native cart fixtures through broker.%s',
  async (method) => {
    const definition = manifest(`return JSON.parse(broker.${method}('/panier').body);`)
    for (const path of ['/panier', '/panier?action=show']) {
      const fixture = connectorProgramTestSchema.parse({
        name: 'Panier natif',
        role: 'orderConditions',
        input: {},
        responses: [{ path, body: '{"orderConditions":[]}' }],
        expected: { orderConditions: [] }
      })
      await expect(runConnectorProgramTest(definition, fixture)).resolves.toBe('orderConditions')
    }
  }
)

it.each([
  '/panier?add=1',
  '/panier?delete=1',
  '/panier?action=delete',
  '/panier?action=show&delete=1',
  '/panier?action=show&action=show',
  'https://outside.example.com/panier'
])('refuses cart mutation or foreign URLs before canonicalization: %s', async (path) => {
  const definition = manifest(`return broker.read(${JSON.stringify(path)});`)
  definition.programs!.orderConditions!.reads = [
    { path: '/panier', queryParameters: { delete: '1' } },
    { path: '/panier', queryParameters: { action: 'delete' } }
  ]
  await expect(
    runSupplierConnectorProgram(
      definition,
      'orderConditions',
      {},
      {
        read: async () => Response.json({})
      }
    )
  ).rejects.toThrow('program-route-rejected')
})

it('preserves the bare native cart destination for resolution and POST fixtures', async () => {
  const definition = manifest(`
    return broker.write({
      path: broker.resolve('/panier'), encoding:'form', body:{id_product:'20',qty:'5'}
    });
  `)
  const fixture = connectorProgramTestSchema.parse({
    name: 'Écriture panier native',
    role: 'cartChange',
    input: {},
    responses: [],
    writes: [
      {
        path: '/panier',
        encoding: 'form',
        body: { id_product: '20', qty: '5' },
        response: { body: '{"success":true}' }
      }
    ],
    expected: {
      url: 'https://supplier.example.com/panier',
      status: 200,
      contentType: 'application/json',
      body: '{"success":true}'
    }
  })
  await expect(runConnectorProgramTest(definition, fixture)).resolves.toBe('cartChange')
})

it('reports a rejected program route without its origin or private parameter values', async () => {
  const definition = manifest(`return broker.read(
    'https://private-origin.example.com/documents/private%40example.com?token=private-token&customer=123456'
  );`)
  const failure: unknown = await runSupplierConnectorProgram(
    definition,
    'orderConditions',
    {},
    { read: async () => Response.json({}) }
  ).catch((error: unknown) => error)
  expect(failure).toMatchObject({
    connectorProgramRoute: {
      role: 'orderConditions',
      path: '/documents/:encoded',
      queryKeys: ['token', 'customer']
    }
  })
  const diagnostic = JSON.stringify(failure)
  expect(diagnostic).not.toContain('private-origin')
  expect(diagnostic).not.toContain('private-token')
  expect(diagnostic).not.toContain('123456')
  expect(diagnostic).not.toContain('example.com')
})

it('retains the last cart read when the program subsequently fails to interpret it', async () => {
  const definition = manifest("broker.read('/panier'); throw new Error('product-name-missing');")
  await expect(
    runSupplierConnectorProgram(
      definition,
      'orderConditions',
      {},
      {
        read: async () => Response.json({})
      }
    )
  ).rejects.toMatchObject({
    connectorProgramRoute: { role: 'orderConditions', path: '/panier', queryKeys: ['action'] }
  })
})
