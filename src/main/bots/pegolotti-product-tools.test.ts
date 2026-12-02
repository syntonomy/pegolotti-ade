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
  const list = vi.fn(() => ({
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
  const reviewArticles = vi.fn((suppliers: readonly PegolottiLiveSupplierId[]) =>
    suppliers.includes('bullays') ? [product] : []
  )
  const readers = {
    restaurantStore: {
      listProducts: () => [product],
      product: () => details,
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
  const server = createPegolottiSupplierMcp(
    'products',
    () => readers,
    (supplier) => permissions.has(supplier)
  )
  const client = new Client({ name: 'product-review-test', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  try {
    await client.connect(clientLink)
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
      'lister_articles_achetes',
      'lister_articles_magasin',
      'consulter_article_magasin',
      'rechercher_candidats_catalogue',
      'consulter_cas_rapprochement_commande'
    ])
    function call(name: string, args: Record<string, unknown> = {}) {
      return client.callTool({ name, arguments: args })
    }
    expect(JSON.stringify(await call('lister_articles_achetes'))).toContain('Farine du restaurant')
    expect(reviewArticles).toHaveBeenCalledWith(['bullays'], 0, 11)
    expect(JSON.stringify(await call('lister_articles_magasin'))).toContain('Farine du restaurant')
    const general = await call('consulter_article_magasin', { article })
    expect(general.isError).toBeUndefined()
    expect(JSON.stringify(general)).not.toContain('farine-bullays')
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
    expect(list).toHaveBeenCalledWith('bullays', 'farine', 0, 10)
    expect(list).toHaveBeenCalledTimes(1)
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
  const linkOffer = vi.fn(() => detail)
  const withdrawLink = vi.fn(() => detail)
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
      listProducts: () => [product],
      product: () => detail,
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
    expect(linkOffer).not.toHaveBeenCalled()
    canWrite = true
    expect((await call('lier_reference_article_magasin', request)).structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'store-product',
        profileId: 'restaurant-test',
        productId: article,
        label: 'Farine du restaurant'
      }
    })
    expect(linkOffer).toHaveBeenCalledWith({
      productId: article,
      supplierId: 'metro',
      supplierProductId: 'pack-5',
      kind: 'exact',
      relationship: 'autre_conditionnement',
      quantityPerPack: 5,
      expectedPackQuantity: 5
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
    expect(withdrawLink).not.toHaveBeenCalled()
    expect(
      (
        await call('retirer_reference_article_magasin', {
          article,
          fournisseur: 'metro',
          lien: link
        })
      ).isError
    ).toBeUndefined()
    expect(withdrawLink).toHaveBeenCalledWith(article, link)
  } finally {
    await client.close()
    await server.close()
  }
})
