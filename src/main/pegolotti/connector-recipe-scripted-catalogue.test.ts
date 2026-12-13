import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { connectorProgramTestSchema, runConnectorProgramTest } from './connector-program-recipe'

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))
vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

function scriptedManifest(firstPrice = 21) {
  const emptyCategories = Array.from({ length: 63 }, (_, index) => `/${30 + index * 10}-vide`)
  const page = (variant: number, next = '') => `<body id="category">
    <article data-id-product="101"><a href="/rayon/101-riz-${variant}.html">Voir</a></article>${next}</body>`
  const detail = (
    variant: number,
    price: number
  ) => `<div id="product-details" data-product='${JSON.stringify({
    id_product: 101,
    id_product_attribute: variant,
    reference: `RIZ-${variant}`,
    name: 'Riz basmati',
    price_tax_exc: price,
    minimal_quantity: 1
  })}'></div><form method="post" id="add-to-cart-or-refresh" action="/panier">
    <input type="hidden" name="token" value="fixture-product-token">
    <input type="hidden" name="id_product" value="101">
    <input type="hidden" name="id_customization" value="0">
    <input type="number" name="qty" min="1">
    <button type="submit" data-button-action="add-to-cart">Ajouter</button></form>`
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Grossiste scripté de recette',
    origin: 'https://scripted.example.com',
    loginPath: '/mon-compte',
    routes: {
      account: '/mon-compte',
      catalogue: '/10-epicerie',
      orders: '/historique-commandes',
      cart: '/panier',
      cartMutation: '/panier'
    },
    prestashopDocuments: true,
    prestashopCart: true,
    prestashopCatalogue: {
      indexPath: '/',
      categoryPaths: ['/10-epicerie', '/20-riz', ...emptyCategories]
    },
    invoiceImport: { mode: 'portal' },
    orderSource: 'portal',
    queryParameters: { catalogueCursor: 'page' },
    cartVariants: { mode: 'unavailable', reason: 'La variante se choisit avant l’ajout.' },
    htmlDom: { catalogue: true },
    programs: {
      orderConditions: {
        source: `const page = broker.render('/panier');
if (!broker.select(page.body, {id: 'fixture-conditions'}).length) { throw new Error('rendered-fixture-missing'); }
return {orderConditions: []};`
      },
      catalogue: {
        source: `const html = broker.read(input.path).body;
const products = broker.select(html, {tag: 'article'}).map(function(row) {
  const url = broker.select(row.html, {tag: 'a'})[0].attributes.href;
  const detail = broker.read(url);
  const data = JSON.parse(broker.select(detail.body, {id: 'product-details'})[0].attributes['data-product']);
  if (!data.name) { throw new Error('product-name-missing'); }
  return {id: String(data.id_product), identity: {supplierVariantId: String(data.id_product_attribute)},
    reference: data.reference, name: data.name, sourceUrl: broker.resolve(url),
    amountCents: Math.round(data.price_tax_exc * 100), taxBasis: 'HT', minQuantity: data.minimal_quantity, quantityStep: 1};
});
const next = broker.select(html, {tag: 'a'}).find(function(node) { return node.attributes.rel === 'next'; });
return {products: products, nextCursor: next ? '2' : null};`,
        reads: [{ path: '/rayon/101-riz-5.html' }, { path: '/rayon/101-riz-10.html' }]
      }
    },
    recipe: {
      catalogueFirst: page(5, '<a rel="next" href="?page=2">Suivante</a>'),
      catalogueNext: page(10),
      programReads: [
        {
          path: '/panier',
          transport: 'rendered',
          contentType: 'text/html',
          body: '<div id="fixture-conditions">Aucune condition fictive</div>'
        },
        { path: '/rayon/101-riz-5.html', contentType: 'text/html', body: detail(5, firstPrice) },
        { path: '/rayon/101-riz-10.html', contentType: 'text/html', body: detail(10, 39) },
        { path: '/20-riz', contentType: 'text/html', body: '<body id="category"></body>' },
        ...emptyCategories.map((path) => ({
          path,
          contentType: 'text/html',
          body: '<body id="category"></body>'
        }))
      ]
    }
  })
}

it('replays linked product fixtures before native cart defaults and checks every declared category', async () => {
  await expect(runPegolottiConnectorRecipe(scriptedManifest())).resolves.toMatchObject({
    source: 'fixture',
    session: 'verified',
    orders: 'portal',
    cart: ['read', 'add', 'set-quantity', 'remove']
  })
  await expect(runPegolottiConnectorRecipe(scriptedManifest(20))).rejects.toThrow()
})

it('reports the catalogue role and failing detail keys when a script rejects an incomplete fixture', async () => {
  const manifest = scriptedManifest()
  const recipe = manifest.recipe!
  const missing = {
    ...manifest,
    recipe: {
      ...recipe,
      programReads: recipe.programReads!.filter((sample) => sample.path !== '/rayon/101-riz-5.html')
    }
  }
  let failure: unknown
  try {
    await runPegolottiConnectorRecipe(missing)
  } catch (error) {
    failure = error
  }
  expect(connectorRecipeDiagnostic(failure, 'protocol')).toMatchObject({
    stage: 'catalogue',
    code: 'fixture-catalogue-incomplete',
    request: {
      route: '/rayon/101-riz-5.html',
      role: 'catalogue',
      responseKeys: expect.arrayContaining(['@dataProduct.id_product'])
    }
  })
})

it('reports a missing isolated fixture with safe route metadata and refuses an accidental negative pass', async () => {
  const manifest = scriptedManifest()
  manifest.programs!.catalogue!.reads = [
    { path: '/api/detail', queryParameters: { reference: null } }
  ]
  const test = connectorProgramTestSchema.parse({
    name: 'Lecture manquante',
    role: 'catalogue',
    input: { path: '/api/detail?reference=private-query' },
    responses: [],
    expectedFailure: true
  })
  let failure: unknown
  try {
    await runConnectorProgramTest(manifest, test)
  } catch (error) {
    failure = error
  }
  const diagnostic = connectorRecipeDiagnostic(failure, 'program')
  expect(diagnostic).toMatchObject({
    stage: 'program',
    code: 'fixture-request-missing',
    request: { route: '/api/detail', queryKeys: ['reference'] }
  })
  expect(JSON.stringify(diagnostic)).not.toContain('private-query')
  expect(JSON.stringify(diagnostic)).not.toContain('https://scripted.example.com')
})
