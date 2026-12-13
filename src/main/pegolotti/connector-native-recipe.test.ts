import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { SupplierLoginRequired } from './supplier-adapter'

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))
vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

function nativeManifest(firstPrice = '21,00') {
  const field = (attribute: string) => ({ kind: 'element', take: 'attribute', attribute })
  const page = (size: number, price: string, next = '') => `
    <body id="category"><script>var prestashop = {};</script>
      <article data-id-product="101" data-id-product-attribute="${size}">
        <strong>RIZ-${size}</strong><h3>Riz basmati</h3><span>${price} €</span>
        <a href="/rayon/101-riz-${size}.html">Voir</a>
      </article>${next}
    </body>`
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur natif de recette',
    origin: 'https://native.example.com',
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
    prestashopCatalogue: { indexPath: '/', categoryPaths: ['/10-epicerie', '/20-riz'] },
    invoiceImport: { mode: 'portal' },
    orderSource: 'portal',
    queryParameters: { catalogueCursor: 'page' },
    cartVariants: { mode: 'unavailable', reason: 'La variante se choisit avant l’ajout.' },
    htmlDom: { catalogue: true },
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
                id: field('data-id-product'),
                identity: {
                  kind: 'record',
                  fields: { supplierVariantId: field('data-id-product-attribute') }
                },
                reference: { kind: 'element', selector: { tag: 'strong' }, take: 'text' },
                name: { kind: 'element', selector: { tag: 'h3' }, take: 'text' },
                sourceUrl: {
                  kind: 'element',
                  selector: { tag: 'a' },
                  take: 'attribute',
                  attribute: 'href'
                },
                amountCents: {
                  kind: 'element',
                  selector: { tag: 'span' },
                  take: 'text',
                  convert: 'euro-cents'
                },
                taxBasis: { kind: 'literal', value: 'HT' }
              }
            }
          }
        }
      }
    },
    recipe: {
      catalogueFirst: page(5, firstPrice, '<a rel="next" href="?page=2">Suivante</a>'),
      catalogueNext: page(10, '39,00')
    }
  })
}

it('allows the observed native cart page to also be its cart mutation endpoint', () => {
  expect(
    pegolottiDeclarativeSupplierManifestSchema.safeParse({
      ...nativeManifest(),
      checkout: { state: 'supported', reviewPath: '/commande' }
    }).success
  ).toBe(true)
})

it('qualifies native purchases and cart without inventing unpublished product metadata', async () => {
  await expect(runPegolottiConnectorRecipe(nativeManifest())).resolves.toMatchObject({
    source: 'fixture',
    session: 'verified',
    catalogue: ['pagination', 'references', 'variants', 'prices'],
    invoices: { mode: 'portal' },
    orders: 'portal',
    cart: ['read', 'add', 'set-quantity', 'remove']
  })
  await expect(runPegolottiConnectorRecipe(nativeManifest('20,00'))).rejects.toThrow()
})

it('still refuses an anonymous account when the native account page is also the login path', async () => {
  const manifest = nativeManifest()
  const read = async () => {
    const response = new Response(
      '<body id="my-account"><script>var prestashop = {"customer":{"is_logged":false,"email":"recipe@merchant.invalid"}};</script></body>',
      { headers: { 'content-type': 'text/html' } }
    )
    Object.defineProperty(response, 'url', { value: 'https://native.example.com/mon-compte' })
    return response
  }
  const adapter = createDeclarativeSupplierAdapter('connector-0123456789abcdef', manifest, {
    read,
    readJson: read,
    openLogin: async () => {},
    postJson: async () => Response.json({})
  })
  await expect(adapter.verifyAccount!()).rejects.toBeInstanceOf(SupplierLoginRequired)
})

it('opens the displayed native cart when no separate checkout cart path is declared', async () => {
  const manifest = nativeManifest()
  const read = async (path: string) => {
    const response = new Response(
      new URL(path, manifest.origin).pathname === '/mon-compte'
        ? '<script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script>'
        : '<script>var prestashop = {"cart":{"products":[{"id_product":20,"name":"Tiramisu","cart_quantity":5}]}};</script>',
      { headers: { 'content-type': 'text/html' } }
    )
    Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
    return response
  }
  let target: { cartUrl: string; reviewUrl?: string } | undefined
  const adapter = createDeclarativeSupplierAdapter(
    'connector-0123456789abcdef',
    { ...manifest, checkout: { state: 'supported', reviewPath: '/commande' } },
    {
      read,
      readJson: read,
      openLogin: async () => {},
      postJson: async () => Response.json({}),
      openCheckout: async (value) => {
        target = value
        return 'checkout'
      }
    }
  )
  const account = await adapter.verifyAccount!()
  await expect(adapter.openCheckout!(account, () => {})).resolves.toBe('checkout')
  expect(target).toEqual({
    cartUrl: 'https://native.example.com/panier?action=show',
    reviewUrl: 'https://native.example.com/commande'
  })
})
