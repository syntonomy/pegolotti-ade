import { expect, it, vi } from 'vitest'
import {
  pegolottiConnectorManifestSchema,
  pegolottiDeclarativeSupplierManifestSchema,
  type PegolottiConnectorManifest
} from '../../shared/pegolotti-connector-manifest'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { verifyConnectorCandidateRecipe } from './connector-candidate-recipe'
import { foreignPortalDispatchRecipeWithoutVariant } from './connector-recipe-dispatch.test-support'
import {
  foreignPortalManualInvoiceRecipe,
  foreignPortalRecipe
} from './connector-recipe-foreign-portal.test-support'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { readConnectorResponse } from './declarative-supplier-response'
import { supplierFailureLog } from './supplier-failure-log'

vi.mock('../google/google-pdf-text-client', async (original) => {
  const { pdfText } = await import('../google/google-pdf-text')
  return {
    ...(await original<typeof pdfClient>()),
    pdfTextViaWorker: pdfText
  }
})

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

function manifest(orderSource: PegolottiConnectorManifest['orderSource']) {
  return pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Grossiste de recette',
    origin: 'https://achats.example.com',
    loginPath: '/compte',
    routes: {
      account: '/api/me',
      catalogue: '/api/catalogue',
      orders: '/api/orders',
      invoices: '/api/invoices',
      invoicePdf: '/api/invoice/pdf',
      cart: '/api/cart',
      cartMutation: '/api/cart/lines'
    },
    orderSource
  })
}

it('rejects activation when a fixture passes but the authenticated live read fails', async () => {
  const candidate = manifest('portal')
  await expect(
    verifyConnectorCandidateRecipe(
      candidate,
      'task_live_read',
      () => true,
      undefined,
      async () => true
    )
  ).resolves.toMatchObject({ source: 'fixture', session: 'verified', orders: 'portal' })
  await expect(
    verifyConnectorCandidateRecipe(
      candidate,
      'task_live_read',
      () => true,
      undefined,
      async () => false
    )
  ).resolves.toBe('recipe-failed')
})

it('routes an incompatible catalogue response to connector maintenance', async () => {
  const active = manifest('portal')
  const read = async () => Response.json({ listing: { items: [] }, nextCursor: null })
  const result = await readConnectorResponse(
    { read, readJson: read },
    active,
    'catalogue',
    active.routes.catalogue,
    declarativeCatalogue
  ).catch(supplierFailureLog)
  expect(result).toMatchObject({ code: 'incompatible-response' })
})

it('accepts a tested portal-order connector only after its native imports and cart changes succeed', async () => {
  const proof = await runPegolottiConnectorRecipe(manifest('portal'))
  expect(proof).toMatchObject({
    invoices: { mode: 'portal' },
    orders: 'portal',
    cart: ['read', 'add', 'set-quantity', 'set-variant', 'remove']
  })
  expect(proof).not.toHaveProperty('promotions')
})

it('proves the native PrestaShop purchase import and cart against the exact catalogue variant', async () => {
  const base = manifest('portal')
  const { invoices: _invoices, invoicePdf: _invoicePdf, ...routes } = base.routes
  const categoryPaths = ['/12-epicerie', '/24-riz']
  const field = (attribute: string) => ({ kind: 'element', take: 'attribute', attribute })
  const cataloguePage = (size: number, cents: number, next = '') => `
    <body id="category"><script>var prestashop = {};</script>
      <article data-id="101" data-variant="${size}" data-code="RIZ-${size}"
        data-pack="Sac de ${size} kg" data-price="${cents}" data-url="/rayon/101-riz-${size}.html">
        Riz basmati<span data-origin="Inde"></span>
      </article>${next}
    </body>`
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...base,
    routes: { ...routes, catalogue: categoryPaths[0], cartMutation: routes.cart },
    prestashopCatalogue: { indexPath: '/', categoryPaths },
    invoiceImport: { mode: 'portal' },
    prestashopDocuments: true,
    prestashopCart: true,
    queryParameters: { catalogueCursor: 'page' },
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
                id: field('data-id'),
                name: { kind: 'element', take: 'text' },
                identity: { kind: 'record', fields: { supplierVariantId: field('data-variant') } },
                reference: field('data-code'),
                sourceUrl: field('data-url'),
                variantGroupId: { kind: 'literal', value: 'rice' },
                packaging: field('data-pack'),
                amountCents: { ...field('data-price'), convert: 'number' },
                taxBasis: { kind: 'literal', value: 'HT' },
                attributes: {
                  kind: 'list',
                  selector: { tag: 'span', hasAttribute: 'data-origin' },
                  item: {
                    kind: 'record',
                    fields: {
                      name: { kind: 'literal', value: 'Origine' },
                      value: field('data-origin')
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    recipe: {
      catalogueFirst: cataloguePage(5, 2100, '<a rel="next" href="?page=2">Suivante</a>'),
      catalogueNext: cataloguePage(10, 3900)
    },
    cartVariants: { mode: 'unavailable', reason: 'La variante se sélectionne dans le catalogue.' }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    invoices: { mode: 'portal' },
    cart: ['read', 'add', 'set-quantity', 'remove'],
    orders: 'portal'
  })
})

it('rejects checkout paths that leave the portal or target known write operations', () => {
  const candidate = manifest('portal')
  for (const reviewPath of [
    '//other-portal.example.com/payment',
    '/commande/paiement?token=test',
    '/shop/payment/validate',
    '/checkout/delete-order',
    candidate.routes.cartMutation
  ]) {
    expect(
      pegolottiDeclarativeSupplierManifestSchema.safeParse({
        ...candidate,
        checkout: { state: 'supported', cartPath: '/panier', reviewPath }
      }).success
    ).toBe(false)
  }
})

it('attests the three available cart changes for a default-protocol portal without replacement of variants', async () => {
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...manifest('portal'),
    cartVariants: {
      mode: 'unavailable',
      reason: 'Le portail bloque le remplacement dans le panier.'
    }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    cart: ['read', 'add', 'set-quantity', 'remove'],
    cartVariants: {
      mode: 'unavailable',
      reason: 'Le portail bloque le remplacement dans le panier.'
    }
  })
})

it('refuses change of variant before even reading the portal when the manifest declares it unavailable', async () => {
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...manifest('portal'),
    cartVariants: { mode: 'unavailable', reason: 'La variante se choisit avant l’ajout.' }
  })
  const transport = { openLogin: vi.fn(), readJson: vi.fn(), read: vi.fn(), postJson: vi.fn() }
  const adapter = createDeclarativeSupplierAdapter(
    'connector-97850c1158aeaedb',
    candidate,
    transport
  )
  await expect(
    adapter.cart!.change('fixture-account', {
      kind: 'set-variant',
      lineId: 'recipe-line',
      productId: 'rice-10'
    })
  ).rejects.toThrow()
  expect(transport.readJson).not.toHaveBeenCalled()
  expect(transport.postJson).not.toHaveBeenCalled()
})

it('requires custom request definitions and sample states to match the declared cart capability', () => {
  const legacy = { ...manifest('portal'), ...foreignPortalRecipe }
  expect(pegolottiDeclarativeSupplierManifestSchema.safeParse(legacy).success).toBe(true)
  const { invoices: _invoiceList, invoicePdf: _invoiceFile, ...manualRoutes } = legacy.routes
  const limited = { ...legacy, routes: manualRoutes, ...foreignPortalDispatchRecipeWithoutVariant }
  expect(pegolottiDeclarativeSupplierManifestSchema.safeParse(limited).success).toBe(true)
  const invalid = [
    { ...legacy, cartWrites: limited.cartWrites },
    { ...limited, cartWrites: legacy.cartWrites },
    { ...limited, recipe: { ...limited.recipe, cart: legacy.recipe.cart } },
    { ...limited, recipe: { ...limited.recipe, writes: legacy.recipe.writes } }
  ]
  for (const candidate of invalid) {
    expect(pegolottiDeclarativeSupplierManifestSchema.safeParse(candidate).success).toBe(false)
  }
})

it('accepts invoice-based orders after a real PDF yields a catalogue-matched reconstruction', async () => {
  await expect(runPegolottiConnectorRecipe(manifest('invoice'))).resolves.toMatchObject({
    invoices: { mode: 'portal' },
    orders: 'invoice'
  })
})

it('requires automatic invoice routes by default and rejects them for a manual import', () => {
  const legacy = manifest('portal')
  const { invoices: _invoiceList, invoicePdf: _invoiceFile, ...routes } = legacy.routes
  expect(() => pegolottiDeclarativeSupplierManifestSchema.parse({ ...legacy, routes })).toThrow()
  const candidate = {
    ...legacy,
    invoiceImport: { mode: 'manual', reason: 'Aucune facture disponible sur le portail.' }
  }
  expect(() => pegolottiDeclarativeSupplierManifestSchema.parse(candidate)).toThrow()
  expect(() =>
    pegolottiDeclarativeSupplierManifestSchema.parse({
      ...candidate,
      routes,
      queryParameters: { invoiceId: 'file' }
    })
  ).toThrow()
  expect(() =>
    pegolottiDeclarativeSupplierManifestSchema.parse({
      ...candidate,
      routes,
      invoiceImport: { mode: 'manual', reason: ' ' }
    })
  ).toThrow()
})

it.each(['portal', 'invoice'] as const)(
  'proves manual PDF import and %s orders on a different format without a portal invoice route',
  async (orderSource) => {
    const legacy = manifest(orderSource)
    const { invoices: _invoiceList, invoicePdf: _invoiceFile, ...routes } = legacy.routes
    const candidate = pegolottiConnectorManifestSchema.parse({
      ...legacy,
      routes,
      ...foreignPortalManualInvoiceRecipe,
      portalPreview: { kind: 'unsupported', reason: 'La boutique ne montre pas le compte lié.' }
    })
    await expect(runPegolottiConnectorRecipe(candidate)).resolves.toEqual({
      source: 'fixture',
      session: 'verified',
      catalogue: ['pagination', 'references', 'variants', 'packaging', 'prices', 'attributes'],
      invoices: { mode: 'manual', reason: 'Les factures sont envoyées séparément du portail.' },
      orders: orderSource,
      cart: ['read', 'add', 'set-quantity', 'set-variant', 'remove'],
      portalPreview: { status: 'unsupported', reason: 'La boutique ne montre pas le compte lié.' }
    })
  },
  45_000
)

it('can attest a permanently partial catalogue without closing an unobserved promotion', async () => {
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...manifest('portal'),
    promotions: { mode: 'catalogue', coverage: 'partial' }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    promotions: { mode: 'catalogue', coverage: 'partial' }
  })
})

it('keeps an explicitly unavailable promotion collection disabled and documents its reason', async () => {
  const candidate = pegolottiDeclarativeSupplierManifestSchema.parse({
    ...manifest('portal'),
    promotions: { mode: 'unavailable', reason: 'Le portail ne publie aucun statut promotionnel.' }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    promotions: { mode: 'unavailable', reason: 'Le portail ne publie aucun statut promotionnel.' }
  })
})

it('rejects a custom adapter that sends a different cart request from the portal sample', async () => {
  const candidate = pegolottiConnectorManifestSchema.parse({
    ...manifest('portal'),
    ...foreignPortalRecipe,
    recipe: {
      ...foreignPortalRecipe.recipe,
      writes: [
        {
          path: '/basket/items/add',
          encoding: 'json',
          body: { item: { code: 'rice-10', units: 2 } }
        },
        ...foreignPortalRecipe.recipe.writes.slice(1)
      ]
    }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).rejects.toThrow('Appel inattendu')
})

it('refuses a catalogue preview that still identifies the linked account in the signed-out page', async () => {
  const page = `<title>Catalogue de recette</title><span id="buyer">fixture-account</span>
    <h2 class="product">Riz basmati 5 kg</h2><h2 class="product">Riz basmati 10 kg</h2>`
  const candidate = pegolottiConnectorManifestSchema.parse({
    ...manifest('portal'),
    portalPreview: {
      kind: 'html',
      path: '/boutique',
      account: { kind: 'element', selector: { id: 'buyer' }, take: 'text' },
      products: { className: 'product' },
      recipe: { authenticatedHtml: page, signedOutHtml: page }
    }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).rejects.toThrow(
    'La recette 3D accepte la page déconnectée.'
  )
})

const odooCandidate = {
  version: 2,
  protocol: 'odoo-website-sale',
  name: 'Grossiste de recette',
  origin: 'https://grossiste.example.com',
  orderSource: 'invoice',
  invoiceIssuer: 'Grossiste de recette',
  routes: {
    account: '/my/home',
    login: '/web/login',
    catalogue: '/shop',
    invoices: '/my/invoices',
    cart: '/shop/cart',
    cartAdd: '/shop/cart/add',
    cartUpdate: '/shop/cart/update',
    variant: '/website_sale/get_combination_info'
  }
}

it('validates an Odoo adapter with reconstructed orders, cart operations and a documented checkout page', async () => {
  const candidate = pegolottiConnectorManifestSchema.parse({
    ...odooCandidate,
    portalPreview: { kind: 'odoo' },
    checkout: { state: 'supported', reviewPath: '/shop/checkout' }
  })
  await expect(runPegolottiConnectorRecipe(candidate)).resolves.toMatchObject({
    invoices: { mode: 'portal' },
    orders: 'invoice',
    cart: ['read', 'add', 'set-quantity', 'remove'],
    checkout: { state: 'supported', reviewPath: '/shop/checkout' },
    portalPreview: { status: 'recipe-verified' }
  })
})

it('runs the fictive invoices of an Odoo layout override against that layout', async () => {
  const invoiceLayout = {
    revision: 2,
    issuer: ['Grossiste de recette', 'Grosiste du recette'],
    headings: { invoice: ['Facture'] },
    dateLabel: ['Émise le'],
    totals: { ht: ['Montant HT'], ttc: ['Total TTC'] },
    lines: {
      header: ['Description', 'Quantité', 'Prix unitaire', 'Taxes', 'Montant'],
      columns: ['name', 'quantity', 'billingUnit', 'unitPrice', 'vatRate', 'total'],
      rowShape: 'single-line',
      end: ['Conditions de règlement'],
      taxBasis: 'proved-by-subtotal'
    }
  }
  const invoice = `Grosiste du recette
Facture FAC/2026/0009
Émise le : 04/02/2026
Description Quantité Prix unitaire Taxes Montant
[RIZ5] Riz basmati 2,00 sac 21,00 5.5% 42,00 €
Montant HT 42,00 €
TVA 5,5% 2,31 €
Total TTC 44,31 €`
  const candidate = (invoiceTexts: string[]) =>
    pegolottiConnectorManifestSchema.parse({
      ...odooCandidate,
      invoiceLayout,
      recipe: { invoiceTexts }
    })
  expect(() =>
    pegolottiConnectorManifestSchema.parse({ ...odooCandidate, invoiceLayout, recipe: {} })
  ).toThrow()
  await expect(runPegolottiConnectorRecipe(candidate([invoice]))).resolves.toMatchObject({
    orders: 'invoice'
  })
  await expect(
    runPegolottiConnectorRecipe(candidate([invoice.replace('Émise le', 'Date')]))
  ).rejects.toThrow('recipe.invoiceTexts[0]')
})
