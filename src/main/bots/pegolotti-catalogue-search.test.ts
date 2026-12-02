import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_SEARCH_CATALOGUE_TOOL } from '../../shared/pegolotti-catalogue-search'
import type { PegolottiCataloguePage } from '../../shared/pegolotti-catalogue'
import { createPegolottiSupplierMcp } from './pegolotti-supplier-tool'

it('lets the supplier specialist read the catalogue evidence within its grant without offering cart actions', async () => {
  const result: PegolottiCataloguePage = {
    products: [
      {
        supplierId: 'metro',
        id: 'pack-7',
        reference: 'REF-7',
        name: 'Farine',
        packaging: '5 kg',
        amountCents: 725,
        taxBasis: 'HT',
        observedAt: '2026-11-20T08:00:00Z',
        sourceUrl: 'https://example.invalid/farine?session=private-marker'
      }
    ],
    total: 1,
    state: {
      supplierId: 'metro',
      status: 'partial',
      count: 14,
      inspectedCount: 14,
      expectedCount: 20,
      batches: 2,
      updatedAt: '2026-11-20T08:00:00Z',
      error: null,
      importAvailable: true,
      cartAvailable: true,
      canChangeVariant: true
    }
  }
  const list = vi.fn(() => result)
  const readers = {
    commerce: { list, readCart: vi.fn(), prepareCartChange: vi.fn() },
    snapshot: vi.fn(),
    priceHistory: vi.fn(),
    readSupplierRunHistory: vi.fn(),
    searchCatalogue: vi.fn(),
    supplierInvoiceDocument: vi.fn(),
    supplierInvoiceAnalysis: vi.fn(),
    supplierInvoiceAnalysisProgress: vi.fn()
  }
  let allowed = true
  const server = createPegolottiSupplierMcp(
    'suppliers',
    () => readers,
    (supplier) => allowed && supplier === 'metro'
  )
  const client = new Client({ name: 'catalogue-recipe', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  try {
    await client.connect(clientLink)
    expect((await client.listTools()).tools.map(({ name }) => name)).not.toContain(
      'preparer_modification_panier_fournisseur'
    )
    const query = {
      name: PEGOLOTTI_SEARCH_CATALOGUE_TOOL,
      arguments: { fournisseur: 'metro', recherche: 'REF-7', decalage: 0, limite: 3 }
    }
    const answer = await client.callTool(query)
    const output = JSON.stringify(answer)
    expect(answer.isError).toBeUndefined()
    expect(output).toContain('REF-7')
    expect(output).toContain('725')
    expect(output).toContain('2026-11-20T08:00:00Z')
    expect(output).toContain('partial')
    expect(output).not.toContain('private-marker')
    expect(list).toHaveBeenCalledExactlyOnceWith('metro', 'REF-7', 0, 3)

    allowed = false
    expect((await client.callTool(query)).isError).toBe(true)
    expect(list).toHaveBeenCalledTimes(1)
  } finally {
    await client.close()
    await server.close()
  }
})
