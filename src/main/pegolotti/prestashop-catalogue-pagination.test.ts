import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import { readConnectorResponse } from './declarative-supplier-response'
import { readPrestaShopCategoryCatalogue } from './prestashop-catalogue-traversal'

function manifestInput() {
  return {
    name: 'Marchand de recette',
    origin: 'https://marchand.example.com',
    loginPath: '/connexion',
    version: 1,
    orderSource: 'portal',
    prestashopDocuments: true,
    invoiceImport: { mode: 'manual', reason: 'Aucune facture publiée.' },
    routes: {
      account: '/compte',
      catalogue: '/10-produits',
      orders: '/mes-commandes',
      cart: '/panier',
      cartMutation: '/panier/produits'
    },
    htmlDom: { catalogue: true },
    queryParameters: { catalogueCursor: 'page' },
    responses: {
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            selector: { tag: 'article' },
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'element', take: 'attribute', attribute: 'data-id-product' },
                name: { kind: 'element', take: 'text' }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      account: {},
      catalogueFirst: '',
      catalogueNext: '',
      cart: [{}, {}, {}, {}, {}]
    }
  }
}

it('uses the observed PrestaShop HTML next page instead of an authored fixture cursor', async () => {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(manifestInput())
  const path = manifest.routes.catalogue
  const readJson = async () => {
    throw new Error('Le catalogue est en HTML.')
  }
  const readPage = (link: string) =>
    readConnectorResponse(
      {
        read: async () => {
          const response = new Response(
            `<article data-id-product="42">Farine</article>
      <a rel="next" href="${link}">Suivante</a>`,
            { headers: { 'content-type': 'text/html' } }
          )
          Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
          return response
        },
        readJson
      },
      manifest,
      'catalogue',
      path,
      declarativeCatalogue
    )
  await expect(readPage('?page=2')).resolves.toMatchObject({
    products: [{ id: '42', name: 'Farine' }],
    nextCursor: '2'
  })
  await expect(readPage('/panier?page=2')).resolves.toMatchObject({
    nextCursor: null,
    incomplete: true
  })
  await expect(readPage('?page=2&token=secret')).resolves.toMatchObject({
    nextCursor: null,
    incomplete: true
  })
})

it('reports partial coverage when a menu category is absent from the connector', async () => {
  const input = manifestInput()
  const prestashopCatalogue = { indexPath: '/', categoryPaths: ['/10-produits'] }
  const manifest = {
    ...pegolottiDeclarativeSupplierManifestSchema.parse({ ...input, prestashopCatalogue }),
    prestashopCatalogue
  }
  const transport = {
    async readJson() {
      throw new Error('Le catalogue est en HTML.')
    },
    async read(path: string) {
      const html =
        path === '/'
          ? '<body id="index"><nav id="top-menu"><a href="/10-produits">Produits</a><a href="/20-frais">Frais</a></nav>'
          : '<body id="category"><article data-id-product="42">Farine</article>'
      const response = new Response(`${html}<script>var prestashop = {};</script></body>`, {
        headers: { 'content-type': 'text/html' }
      })
      Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
      return response
    }
  }
  await expect(readPrestaShopCategoryCatalogue(transport, manifest, null)).resolves.toMatchObject({
    products: [{ id: '42', name: 'Farine' }],
    nextCursor: null,
    incomplete: true,
    partialReason: 'portal-limit'
  })
})

it('reads categories added to the portal menu and skips categories it removed', async () => {
  const input = manifestInput()
  const prestashopCatalogue = { indexPath: '/', categoryPaths: ['/10-produits', '/15-retire'] }
  const manifest = {
    ...pegolottiDeclarativeSupplierManifestSchema.parse({ ...input, prestashopCatalogue }),
    prestashopCatalogue
  }
  const authorized: string[] = []
  const transport = {
    authorizeCatalogueCategory: (path: string) => authorized.push(path),
    async readJson() {
      throw new Error('Le catalogue est en HTML.')
    },
    async read(path: string) {
      const html =
        path === '/'
          ? '<body id="index"><nav id="top-menu"><a href="/10-produits">Produits</a><a href="/20-frais">Frais</a></nav>'
          : path === '/15-retire'
            ? '<body id="pagenotfound">'
            : `<body id="category"><article data-id-product="${path === '/20-frais' ? 7 : 42}">${path === '/20-frais' ? 'Crème' : 'Farine'}</article>`
      const response = new Response(`${html}<script>var prestashop = {};</script></body>`, {
        status: path === '/15-retire' ? 404 : 200,
        headers: { 'content-type': 'text/html' }
      })
      Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
      return response
    }
  }
  await expect(readPrestaShopCategoryCatalogue(transport, manifest, null)).resolves.toMatchObject({
    nextCursor: '1:1'
  })
  const removed = await readPrestaShopCategoryCatalogue(transport, manifest, '1:1')
  expect(removed).toMatchObject({ products: [], nextCursor: '+1:/20-frais' })
  expect(removed.incomplete).toBeUndefined()
  const added = await readPrestaShopCategoryCatalogue(transport, manifest, '+1:/20-frais')
  expect(added).toMatchObject({ products: [{ id: '7', name: 'Crème' }], nextCursor: null })
  expect(added.incomplete).toBeUndefined()
  expect(authorized).toEqual(['/20-frais'])
})
