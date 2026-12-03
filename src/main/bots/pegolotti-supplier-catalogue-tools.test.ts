import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { createPegolottiSupplierMcp } from './pegolotti-supplier-tool'

it.each(['suppliers', 'price-watch'] as const)(
  'opens the existing portal preview with the active %s role mandate',
  async (role) => {
    let access = true
    const supplierId = 'connector-69ab0c52f7813e42'
    const toolName = 'consulter_portail_connector_69ab0c52f7813e42'
    const open = vi.fn(async (_supplier: PegolottiLiveSupplierId) => ({
      title: 'Catalogue de recette',
      products: ['Farine'],
      url: 'https://example.com/catalogue'
    }))
    const readings = {
      supplierDirectory: () => [
        { id: supplierId, name: 'Fournisseur autorisé' },
        { id: 'connector-0c714f23ea982b65', name: 'Fournisseur hors mandat' },
        { id: 'historique', name: 'Fournisseur historique' }
      ]
    } as unknown as ReturnType<Parameters<typeof createPegolottiSupplierMcp>[1]>
    const server = createPegolottiSupplierMcp(
      role,
      () => readings,
      (id) => id === 'historique' || (id === supplierId && access),
      undefined,
      open
    )
    const client = new Client({ name: 'portal-preview-test', version: '1' })
    try {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await server.connect(serverTransport)
      await client.connect(clientTransport)
      const names = (await client.listTools()).tools.map(({ name }) => name)
      expect(names.filter((name) => name.startsWith('consulter_portail_'))).toEqual([toolName])
      expect(await client.callTool({ name: toolName })).toMatchObject({
        content: [{ type: 'text', text: expect.stringContaining('Catalogue de recette') }]
      })
      expect(open.mock.calls[0]?.[0]).toBe(supplierId)
      access = false
      expect(await client.callTool({ name: toolName })).toMatchObject({
        isError: true
      })
      expect(open).toHaveBeenCalledTimes(1)
    } finally {
      await client.close()
      await server.close()
    }
  }
)

it('anchors the exact supplier catalogue card and prepares cart changes within the same mandate', async () => {
  const intentId = 'd95cffcb-1af0-4282-a9ef-bdf0ab3e605a'
  const product = {
    id: 'M-37',
    supplierId: 'metro',
    name: 'Farine 5 kg',
    sourceUrl: 'https://example.com/private-detail'
  }
  const list = vi.fn(() => ({ products: [product], total: 1, state: { supplierId: 'metro' } }))
  const readCart = vi.fn(() => ({ supplierId: 'metro', lines: [] }))
  const prepareCartChange = vi.fn(() => ({ intentId, label: 'Ajouter 2 colis de Farine 5 kg' }))
  const readings = {
    commerce: { list, readCart, prepareCartChange }
  } as unknown as ReturnType<Parameters<typeof createPegolottiSupplierMcp>[1]>
  let access = true
  const server = createPegolottiSupplierMcp(
    'suppliers',
    () => readings,
    (id) => id === 'metro' && access,
    undefined,
    undefined,
    undefined,
    { profileId: 'restaurant-recette' }
  )
  const client = new Client({ name: 'catalogue-card-test', version: '1' })
  try {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    const exact = {
      name: 'rechercher_catalogue_fournisseur',
      arguments: { fournisseur: 'metro', produit: 'M-37' }
    }
    const displayed = await client.callTool(exact)
    expect(list).toHaveBeenCalledWith('metro', '', 0, 1, 'M-37')
    expect(displayed.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'catalogue-product',
        profileId: 'restaurant-recette',
        supplierId: 'metro',
        productId: 'M-37',
        label: 'Farine 5 kg'
      }
    })
    expect(JSON.stringify(displayed.content)).not.toContain('private-detail')
    for (const filter of [{ recherche: 'Farine' }, { produit: 'different' }]) {
      expect(
        (await client.callTool({ ...exact, arguments: { fournisseur: 'metro', ...filter } }))
          .structuredContent
      ).toBeUndefined()
    }
    await client.callTool({
      name: 'consulter_panier_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
    expect(readCart).toHaveBeenCalledWith('metro')
    const change = {
      name: 'preparer_modification_panier_fournisseur',
      arguments: {
        fournisseur: 'metro',
        changement: { kind: 'add', productId: 'M-37', quantity: 2 }
      }
    }
    expect((await client.callTool(change)).structuredContent).toMatchObject({
      pegolottiSupplierResult: { kind: 'cart-change', supplierId: 'metro', intentId }
    })
    access = false
    await expect(client.callTool(change)).resolves.toMatchObject({ isError: true })
    expect(prepareCartChange).toHaveBeenCalledTimes(1)
  } finally {
    await client.close()
    await server.close()
  }
})

it('shares catalogue filters and catalogue actions while checking live supplier access at execution', async () => {
  const list = vi.fn(() => ({
    products: [],
    total: 0,
    state: { supplierId: 'metro' },
    facets: { categories: ['Épicerie'], brands: [] }
  }))
  const beginImport = vi.fn(() => ({ status: 'running', inspectedCount: 41, expectedCount: 80 }))
  const set = vi.fn(() => ({ intervalSeconds: 120, maxPerHour: 8 }))
  let authorized = true
  let editing = true
  const checkLiveOffer = vi.fn(async (_id: string, _product: string, current: () => boolean) => {
    expect(current()).toBe(true)
    authorized = false
    return { status: current() ? 'verified' : 'changed' }
  })
  const readings = {
    commerce: { list, beginImport, checkLiveOffer },
    invoiceDownloads: { set }
  } as unknown as ReturnType<Parameters<typeof createPegolottiSupplierMcp>[1]>
  const server = createPegolottiSupplierMcp(
    'suppliers',
    () => readings,
    (id) => id === 'metro' && authorized,
    undefined,
    undefined,
    undefined,
    { allowWrites: () => editing }
  )
  const client = new Client({ name: 'catalogue-actions-fixture', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  try {
    await client.connect(clientTransport)
    const filtres = { category: 'Épicerie', promotionOnly: true }
    const search = await client.callTool({
      name: 'rechercher_catalogue_fournisseur',
      arguments: { fournisseur: 'metro', recherche: 'Pâtes', decalage: 10, limite: 4, filtres }
    })
    expect(list).toHaveBeenCalledWith('metro', 'Pâtes', 10, 4, undefined, filtres)
    expect(search.content).toEqual([{ type: 'text', text: expect.stringContaining('Épicerie') }])
    const importTool = {
      name: 'importer_catalogue_fournisseur',
      arguments: { fournisseur: 'metro' }
    }
    const cadenceTool = {
      name: 'regler_cadence_factures_fournisseur',
      arguments: { fournisseur: 'metro', intervalSeconds: 120, maxPerHour: 8 }
    }
    editing = false
    expect((await client.callTool(importTool)).isError).toBe(true)
    expect((await client.callTool(cadenceTool)).isError).toBe(true)
    editing = true
    expect((await client.callTool(importTool)).content).toEqual([
      { type: 'text', text: expect.stringContaining('"inspectedCount":41') }
    ])
    expect((await client.callTool(cadenceTool)).isError).toBeUndefined()
    expect(set).toHaveBeenCalledExactlyOnceWith('metro', { intervalSeconds: 120, maxPerHour: 8 })
    expect(
      (
        await client.callTool({
          name: 'verifier_offre_catalogue_fournisseur',
          arguments: { fournisseur: 'metro', produit: 'M-37' }
        })
      ).isError
    ).toBe(true)
    expect((await client.callTool(importTool)).isError).toBe(true)
    expect(beginImport).toHaveBeenCalledExactlyOnceWith('metro')
  } finally {
    await client.close()
    await server.close()
  }
})

it('runs the native promotion collection from Veille only while the current access still applies', async () => {
  const start = vi.fn(async () => ({
    id: 'refresh-2026',
    automationId: 'promotions-metro',
    status: 'pending' as const
  }))
  const readPromotionRun = vi.fn(async () => null)
  const readings = {} as ReturnType<Parameters<typeof createPegolottiSupplierMcp>[1]>
  const server = createPegolottiSupplierMcp(
    'price-watch',
    () => readings,
    (id) => id === 'metro',
    undefined,
    undefined,
    undefined,
    { readPromotionRun, startPromotionRun: start }
  )
  const client = new Client({ name: 'promotion-actions-fixture', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  try {
    await client.connect(clientTransport)
    const result = await client.callTool({
      name: 'lancer_releve_promotions_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('"id":"refresh-2026"') }
    ])
    expect(start).toHaveBeenCalledExactlyOnceWith('metro', expect.any(AbortSignal))
    expect(readPromotionRun).toHaveBeenCalledExactlyOnceWith('metro', 'refresh-2026')
    expect(
      (
        await client.callTool({
          name: 'lancer_releve_promotions_fournisseur',
          arguments: { fournisseur: 'bullays' }
        })
      ).isError
    ).toBe(true)
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    await client.close()
    await server.close()
  }
})
