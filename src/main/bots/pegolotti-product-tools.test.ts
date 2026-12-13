import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiStoreProductDetails } from '../../shared/pegolotti-restaurant-store'
import { createPegolottiSupplierMcp } from './pegolotti-supplier-tool'

it('keeps linked catalogue snapshots and candidate searches inside the granted supplier scope', async () => {
  const article = '64f345ac-ed2b-4d47-8f3d-7e354f42b9e8'
  const product = { id: article, name: 'Farine du restaurant', unit: 'kg', createdAt: '' } as const
  const approved = {
    id: 'farine-bullays',
    supplierId: 'bullays',
    observedAt: '2026-11-01T09:00:00Z',
    name: 'Farine Bullay’s',
    attributes: [{ name: 'EAN-13', value: '4006381333931' }],
    packaging: '5 kg',
    sourceUrl: 'https://example.invalid/farine?secret=private-url-data'
  } as const
  const denied = {
    ...approved,
    id: 'ref-hfs-secret',
    supplierId: 'halal-food-service',
    name: 'Farine HFS'
  } as const
  const details: PegolottiStoreProductDetails = {
    product,
    purchasedFrom: ['bullays', 'halal-food-service'],
    history: [],
    offers: [approved, denied].map((offer) => ({
      id: `liaison-${offer.id}`,
      supplierId: offer.supplierId,
      supplierProductId: offer.id,
      linkedAt: '',
      endedAt: null,
      provenance: 'manual',
      packagingChanged: false,
      kind: 'exact',
      quantityPerPack: 5,
      offer: null,
      offerWhenLinked: { ...offer, attributes: [...offer.attributes] }
    }))
  }
  const list = vi.fn(async () => ({
    state: {
      supplierId: 'bullays' as const,
      status: 'partial' as const,
      updatedAt: null,
      count: 1,
      batches: 1,
      inspectedCount: 1,
      expectedCount: null,
      error: null,
      importAvailable: true,
      cartAvailable: false,
      canChangeVariant: false
    },
    total: 1,
    products: [{ ...approved, attributes: [...approved.attributes] }]
  }))
  const reviewArticles = vi.fn(async (suppliers: readonly PegolottiLiveSupplierId[]) =>
    suppliers.includes('bullays') ? [product] : []
  )
  const readers = {
    supplierDirectory: () => [
      { id: 'bullays' as const, name: 'Bullay’s' },
      { id: 'halal-food-service' as const, name: 'Halal Food Service' }
    ],
    restaurantStore: {
      listProducts: async () => [product],
      product: async () => details,
      purchaseStatistics: async () => ({
        purchases: 2,
        purchasesWithoutLines: 0,
        matchedLines: 2,
        unmatchedLines: 0,
        undatedPurchases: 0,
        creditsExcluded: 0,
        mergedOrdersExcluded: 0,
        invoicesToReview: 0,
        products: [
          {
            product,
            purchases: 2,
            quantity: null,
            amountHtCents: null,
            quantityUnknown: 2,
            amountHtUnknown: 2,
            evidence: [approved, denied].map((offer) => ({
              id: offer.supplierId === 'bullays' ? 'authorized-purchase' : 'denied-purchase',
              orderId: 'original-order',
              orderReference: null,
              orderProvenance: 'portal' as const,
              supplierId: offer.supplierId,
              labels: [],
              date: '2026-11-01',
              quantity: null,
              amountHtCents: null,
              lines: [
                {
                  supplierId: offer.supplierId,
                  source: 'order' as const,
                  documentId: 'original-order',
                  documentLabel: 'Achat',
                  documentDate: '2026-11-01',
                  lineNumber: 2,
                  fingerprint: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                  name: offer.name,
                  reference: offer.id,
                  taxBasis: null,
                  orderedQuantity: 3,
                  storeQuantity: null,
                  unitPriceMicros: null,
                  amountHtCents: null,
                  originalLine: {
                    name: offer.name,
                    reference: offer.id,
                    gtin: '4006381333931',
                    quantity: 3,
                    unitPriceCents: 500,
                    totalCents: 1500,
                    taxBasis: 'HT' as const
                  }
                }
              ]
            }))
          }
        ]
      }),
      productReview: { articles: reviewArticles }
    },
    commerce: { list, readCart: vi.fn(), prepareCartChange: vi.fn() },
    snapshot: vi.fn(),
    priceHistory: vi.fn(),
    readSupplierRunHistory: vi.fn(),
    searchCatalogue: vi.fn(),
    supplierInvoiceDocument: vi.fn(),
    supplierInvoiceAnalysis: vi.fn(),
    supplierInvoiceAnalysisProgress: vi.fn()
  }
  const permissions = new Set<PegolottiLiveSupplierId>(['bullays'])
  const canRead = (supplier: PegolottiLiveSupplierId, readPermissions = () => permissions) =>
    readPermissions().has(supplier)
  const server = createPegolottiSupplierMcp('products', () => readers, canRead)
  const client = new Client({ name: 'product-review-test', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  try {
    await client.connect(clientLink)

    function call(name: string, args: Record<string, unknown> = {}) {
      return client.callTool({ name, arguments: args })
    }
    expect(JSON.stringify(await call('lister_articles_achetes'))).toContain('Farine du restaurant')

    expect(JSON.stringify(await call('lister_articles_magasin'))).toContain('Farine du restaurant')
    const general = await call('consulter_article_magasin', { article })
    expect(general.isError).toBeUndefined()
    expect(JSON.stringify(general)).not.toContain('halal-food-service')
    expect(JSON.stringify(general)).not.toContain('denied-purchase')
    const generalText = Array.isArray(general.content)
      ? general.content.find(
          (part: unknown): part is { type: 'text'; text: string } =>
            typeof part === 'object' &&
            part !== null &&
            'type' in part &&
            part.type === 'text' &&
            'text' in part &&
            typeof part.text === 'string'
        )
      : undefined
    expect(generalText?.type === 'text' && JSON.parse(generalText.text)).toMatchObject({
      references: [
        {
          id: 'liaison-farine-bullays',
          preuve: { id: 'farine-bullays', supplierId: 'bullays' }
        }
      ],
      achatsSources: [
        {
          achat: {
            sourceId: 'authorized-purchase',
            lineId: 2,
            fingerprint: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
          },
          originalLine: {
            gtin: '4006381333931',
            quantity: 3,
            unitPriceCents: 500,
            totalCents: 1500
          }
        }
      ]
    })
    const authorized = await call('consulter_article_magasin', { article, fournisseur: 'bullays' })
    expect(JSON.stringify(authorized)).toContain('farine-bullays')
    expect(JSON.stringify(authorized)).not.toContain('ref-hfs-secret')
    expect(JSON.stringify(authorized)).not.toContain('private-url-data')
    expect(
      (await call('consulter_article_magasin', { article, fournisseur: 'halal-food-service' }))
        .isError
    ).toBe(true)
    const candidates = await call('rechercher_candidats_catalogue', {
      fournisseur: 'bullays',
      recherche: 'farine'
    })
    expect(JSON.stringify(candidates)).toContain('04006381333931')
    expect(JSON.stringify(candidates)).not.toContain('private-url-data')
    permissions.delete('bullays')
    expect(JSON.stringify(await call('lister_articles_achetes'))).not.toContain(
      'Farine du restaurant'
    )
    expect(
      (
        await call('rechercher_candidats_catalogue', {
          fournisseur: 'bullays',
          recherche: 'farine'
        })
      ).isError
    ).toBe(true)
  } finally {
    await client.close()
    await server.close()
  }
})

it('links only a reference from the authorized supplier and opens the exact article', async () => {
  const article = '64f345ac-ed2b-4d47-8f3d-7e354f42b9e8'
  const link = '7644c0a0-954f-4ed0-9723-87c97e6624ea'
  const product = { id: article, name: 'Farine du restaurant', unit: 'kg', createdAt: '' } as const
  const detail: PegolottiStoreProductDetails = {
    product,
    history: [],
    offers: [
      {
        id: link,
        supplierId: 'metro',
        supplierProductId: 'pack-5',
        linkedAt: '',
        endedAt: null,
        provenance: 'manual',
        packagingChanged: false,
        kind: 'exact',
        quantityPerPack: 5,
        offer: null,
        offerWhenLinked: {
          supplierId: 'metro',
          id: 'pack-5',
          name: 'Farine METRO',
          observedAt: '2026-11-01T09:00:00Z'
        }
      }
    ]
  }
  let canWrite = true
  const linkOffer = vi.fn(async () => detail)
  const withdrawLink = vi.fn(async () => detail)
  const server = createPegolottiSupplierMcp(
    'products',
    () => readings,
    (supplier) => supplier === 'metro' || supplier === 'bullays',
    undefined,
    undefined,
    undefined,
    { profileId: 'restaurant-test', allowWrites: () => canWrite }
  )
  const readings = {
    restaurantStore: {
      listProducts: async () => [product],
      product: async () => detail,
      linkOffer,
      withdrawLink,
      productReview: { articles: vi.fn() }
    },
    snapshot: vi.fn(),
    priceHistory: vi.fn(),
    readSupplierRunHistory: vi.fn(),
    searchCatalogue: vi.fn(),
    supplierInvoiceDocument: vi.fn(),
    supplierInvoiceAnalysis: vi.fn(),
    supplierInvoiceAnalysisProgress: vi.fn()
  }
  const client = new Client({ name: 'product-management-test', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  await client.connect(clientLink)
  try {
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args })
    const request = {
      article,
      fournisseur: 'metro',
      produit: 'pack-5',
      type: 'autre_conditionnement',
      quantite_par_colis: 5,
      quantite_catalogue_attendue: 5
    }
    expect(
      (
        await call('lier_reference_article_magasin', {
          ...request,
          fournisseur: 'halal-food-service'
        })
      ).isError
    ).toBe(true)
    canWrite = false
    expect((await call('lier_reference_article_magasin', request)).isError).toBe(true)

    canWrite = true
    expect((await call('lier_reference_article_magasin', request)).structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'store-product',
        profileId: 'restaurant-test',
        productId: article,
        label: 'Farine du restaurant'
      }
    })

    expect(
      (
        await call('retirer_reference_article_magasin', {
          article,
          fournisseur: 'bullays',
          lien: link
        })
      ).isError
    ).toBe(true)

    expect(
      (
        await call('retirer_reference_article_magasin', {
          article,
          fournisseur: 'metro',
          lien: link
        })
      ).isError
    ).toBeUndefined()
  } finally {
    await client.close()
    await server.close()
  }
})
