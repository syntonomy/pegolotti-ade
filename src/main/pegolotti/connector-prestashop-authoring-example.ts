import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorRecipeCatalogue } from './connector-recipe-catalogue'
import {
  prestaShopCartRecipe,
  prestaShopRecipeReferences
} from './connector-prestashop-cart-recipe'

const catalogueSource = `const page = broker.read(input.path);
const products = broker.select(page.body, {tag: 'article'}).map(function(row) {
  const path = row.attributes['data-product-url'];
  const detail = broker.read(path);
  const node = broker.select(detail.body, {id: 'fixture-product'})[0];
  const product = JSON.parse(node.rawText);
  const thumbnail = broker.select(row.html, {tag: 'img'})[0];
  const image = thumbnail || broker.select(detail.body, {tag: 'img'})[0];
  const imagePath = image && (image.attributes.src || image.attributes['data-image-medium-src']);
  return Object.assign({}, product, {sourceUrl: broker.resolve(path),
    imageUrl: imagePath ? broker.resolve(imagePath, thumbnail ? page.url : detail.url) : null});
});
const next = broker.select(page.body, {tag: 'a'}).find(function(node) { return node.attributes.rel === 'next'; });
return {products: products, nextCursor: next ? '2' : null};`

const conditionsSource = `const page = broker.render(input.path);
const token = broker.select(page.body, {id: 'fixture-condition-token'})[0];
if (!token) { throw new Error('condition-token-missing'); }
const data = JSON.parse(broker.read('/api/order-conditions?token=' + encodeURIComponent(token.attributes.value)).body);
return {orderConditions: data.conditions.map(function(condition) {
  return Object.assign({}, condition, {observedAt: input.observedAt, sourceUrl: broker.resolve(input.path)});
})};`

export async function connectorPrestaShopAuthoringExample() {
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Grossiste natif de recette',
    origin: 'https://native.example.com',
    loginPath: '/connexion',
    routes: {
      account: '/compte',
      catalogue: '/10-epicerie',
      orders: '/historique',
      cart: '/panier',
      cartMutation: '/panier'
    },
    prestashopDocuments: true,
    prestashopCart: true,
    prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-epicerie', '/20-vide'] },
    invoiceImport: { mode: 'portal' },
    orderSource: 'portal',
    cartVariants: { mode: 'unavailable', reason: 'Cet exemple choisit la variante avant ajout.' },
    htmlDom: { catalogue: true },
    queryParameters: { catalogueCursor: 'page' },
    programs: {
      catalogue: {
        source: catalogueSource,
        reads: prestaShopRecipeReferences.map((product) => ({ path: product.sourceUrl }))
      },
      orderConditions: {
        source: conditionsSource,
        reads: [{ path: '/api/order-conditions', queryParameters: { token: null } }]
      }
    },
    recipe: {
      catalogueFirst: `<body id="category"><article data-product-url="${prestaShopRecipeReferences[0].sourceUrl}"></article><a rel="next" href="?page=2">Suivante</a></body>`,
      catalogueNext: `<body id="category"><article data-product-url="${prestaShopRecipeReferences[1].sourceUrl}"></article></body>`
    }
  })
  const nativeCart = prestaShopCartRecipe(manifest, () => {
    throw new Error('La fixture native est indisponible.')
  })
  const catalogue = connectorRecipeCatalogue(manifest)
  const first = { ...catalogue.first, ...prestaShopRecipeReferences[0] }
  const second = { ...catalogue.second, ...prestaShopRecipeReferences[1] }
  const form = await nativeCart.read(first.sourceUrl, false)!.text()
  const productDocument = (product: typeof first | typeof second) =>
    `<script id="fixture-product" type="application/json">${JSON.stringify({
      id: product.id,
      identity: product.identity,
      reference: product.reference,
      name: product.name,
      amountCents: product.amountCents,
      taxBasis: product.taxBasis,
      minQuantity: product.minQuantity,
      quantityStep: product.quantityStep
    })}</script>`
  const renderedCart = '<input id="fixture-condition-token" value="fixture-condition-token">'
  manifest.recipe!.programReads = [
    {
      path: first.sourceUrl,
      body: form + productDocument(first),
      contentType: 'text/html',
      status: 200
    },
    {
      path: second.sourceUrl,
      body: productDocument(second),
      contentType: 'text/html',
      status: 200
    },
    {
      path: '/20-vide',
      body: '<body id="category"></body>',
      contentType: 'text/html',
      status: 200
    },
    {
      path: '/panier',
      transport: 'rendered',
      body: renderedCart,
      contentType: 'text/html',
      status: 200
    },
    {
      path: '/api/order-conditions?token=fixture-condition-token',
      body: '{"conditions":[]}',
      contentType: 'application/json',
      status: 200
    }
  ]
  const condition = {
    id: 'minimum-category',
    kind: 'minimum-amount',
    minimumCents: 5000,
    currentCents: 2500,
    currency: 'EUR',
    taxBasis: 'HT',
    scope: { kind: 'category', category: 'Épicerie' },
    blocksCheckout: true
  }
  return {
    manifest,
    nativeCartRecipe: {
      references: prestaShopRecipeReferences,
      initial: nativeCart.initial,
      steps: nativeCart.steps,
      addProductDocument: form
    },
    orderConditionsTest: {
      name: 'Minimum par catégorie lu par GET avec jeton fictif confiné',
      role: 'orderConditions',
      input: {
        path: '/panier?action=show',
        cart: { lines: [] },
        observedAt: '2026-01-01T00:00:00.000Z'
      },
      responses: [
        { path: '/panier?action=show', body: renderedCart, contentType: 'text/html' },
        {
          path: '/api/order-conditions?token=fixture-condition-token',
          body: JSON.stringify({ conditions: [condition] })
        }
      ],
      expected: {
        orderConditions: [
          {
            ...condition,
            observedAt: '2026-01-01T00:00:00.000Z',
            sourceUrl: 'https://native.example.com/panier?action=show'
          }
        ]
      }
    }
  }
}
