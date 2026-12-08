import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { readConnectorResponse } from './declarative-supplier-response'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import { connectorProgramReadUrl } from './connector-program-read-route'

function manifest() {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur natif',
    origin: 'https://supplier.example.com',
    loginPath: '/connexion',
    routes: {
      account: '/compte',
      catalogue: '/10-commander',
      orders: '/historique-commandes',
      cart: '/panier',
      cartMutation: '/panier/produits'
    },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Aucune facture publiée.' },
    prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-commander', '/14-tiramisus'] },
    queryParameters: { catalogueCursor: 'page' },
    htmlDom: { catalogue: true },
    programs: {
      catalogue: { source: 'return JSON.parse(broker.read(input.path).body);' }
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

it.each([
  { path: '/10-commander', url: 'https://supplier.example.com/10-commander' },
  { path: '/10-commander?page=2', url: 'https://supplier.example.com/10-commander?page=2' },
  { path: '/14-tiramisus?page=3', url: 'https://supplier.example.com/14-tiramisus?page=3' },
  { path: '/', url: 'https://supplier.example.com/' }
])(
  'reads the exact observed native catalogue route $path through the SDK',
  async ({ path, url }) => {
    const read = async (target: string) => {
      if (target !== url) {
        throw new Error('The catalogue destination changed')
      }
      const response = Response.json({
        products: [{ id: '20', name: 'Tiramisu', amountCents: 153 }],
        nextCursor: null
      })
      Object.defineProperty(response, 'url', { value: target })
      return response
    }
    await expect(
      readConnectorResponse(
        { read, readJson: read },
        manifest(),
        'catalogue',
        path,
        declarativeCatalogue
      )
    ).resolves.toEqual({
      products: [{ id: '20', name: 'Tiramisu', amountCents: 153 }],
      nextCursor: null
    })
  }
)

it.each([
  '/commander',
  '/99-commander',
  '/checkout',
  '/10-commander/delete',
  '/10-commander?add=1',
  '/10-commander?action=show',
  '/10-commander?page=0',
  '/10-commander?page=10000',
  '/10-commander?page=2&page=3',
  '/14-tiramisus?page=2&delete=1',
  'https://outside.example.com/10-commander'
])('refuses order actions and non-pagination native category URLs: %s', async (path) => {
  const definition = manifest()
  definition.programs!.catalogue!.reads = [
    { path: '/commander' },
    { path: '/checkout' },
    { path: '/10-commander', queryParameters: { add: '1' } },
    { path: '/10-commander', queryParameters: { action: 'show' } }
  ]
  const read = async () => Response.json({ products: [], nextCursor: null })
  await expect(
    readConnectorResponse(
      { read, readJson: read },
      definition,
      'catalogue',
      path,
      declarativeCatalogue
    )
  ).rejects.toThrow('program-route-rejected')
})

it('does not turn a command endpoint into an index read by declaring it as the native index', async () => {
  const definition = manifest()
  definition.prestashopCatalogue!.indexPath = '/commander'
  const read = async () => Response.json({ products: [], nextCursor: null })
  await expect(
    readConnectorResponse(
      { read, readJson: read },
      definition,
      'catalogue',
      '/commander',
      declarativeCatalogue
    )
  ).rejects.toThrow('program-route-rejected')
})

it('reads declared native product details with long SEO names without widening other read scopes', async () => {
  const path =
    '/accueil/42-sauce-additif-edition-speciale-pour-la-restauration-collective-en-conditionnement-familial-avec-bouteilles-reutilisables-et-fermeture-hermetique-pour-les-professionnels-de-la-cuisine.html'
  const definition = manifest()
  definition.programs!.catalogue!.reads = [{ path: '/:category/:id' }]
  const read = async (target: string) => {
    const response = Response.json({
      products: [{ id: '42', name: 'Sauce', amountCents: 153 }],
      nextCursor: null
    })
    Object.defineProperty(response, 'url', { value: target })
    return response
  }
  await expect(
    readConnectorResponse(
      { read, readJson: read },
      definition,
      'catalogue',
      path,
      declarativeCatalogue
    )
  ).resolves.toEqual({
    products: [{ id: '42', name: 'Sauce', amountCents: 153 }],
    nextCursor: null
  })
  for (const rejected of [
    `${path}?add=1`,
    `${path}?page=2`,
    `${path}#cart`,
    `https://outside.example.com${path}`,
    `${path}/remove`,
    `/checkout/${path.split('/').at(-1)}`,
    `/accueil/42-${'a'.repeat(240)}.html`
  ]) {
    expect(connectorProgramReadUrl(definition, 'catalogue', rejected)).toBeNull()
  }
  expect(connectorProgramReadUrl(definition, 'account', path)).toBeNull()
  definition.programs!.catalogue!.reads = []
  expect(connectorProgramReadUrl(definition, 'catalogue', path)).toBeNull()
  definition.programs!.catalogue!.reads = [{ path: '/:category/:id' }]
  delete definition.prestashopCatalogue
  expect(connectorProgramReadUrl(definition, 'catalogue', path)).toBeNull()
  expect(connectorProgramReadUrl(definition, 'catalogue', `/details/${'a'.repeat(161)}`)).toBeNull()
})
