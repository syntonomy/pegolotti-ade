import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { createPegolottiSupplierMcp } from './pegolotti-supplier-tool'

it('resumes only the allowed invoice queue and returns the requested PDF history', async () => {
  const permission = new Set<PegolottiLiveSupplierId>(['metro'])
  let canWrite = true
  const versions = vi.fn(() => ({
    items: [
      {
        id: `version-${'a'.repeat(64)}`,
        number: 'FAC-241',
        issuedOn: '2026-07-01',
        observedAt: '2026-07-02T10:00:00.000Z',
        totalCents: 1512,
        currency: 'EUR'
      }
    ],
    nextBefore: null
  }))
  const resume = vi.fn(() => true)
  const readers = {
    snapshot: vi.fn(),
    priceHistory: vi.fn(),
    readSupplierRunHistory: vi.fn(),
    searchCatalogue: vi.fn(),
    supplierInvoiceDocument: vi.fn(),
    supplierInvoiceAnalysis: vi.fn(),
    supplierInvoiceAnalysisProgress: vi.fn(),
    invoiceWorkflow: { resumeAnalysis: resume },
    invoiceVersions: { list: versions, readPdf: vi.fn() }
  }
  const server = createPegolottiSupplierMcp(
    'invoices',
    () => readers,
    (supplier) => permission.has(supplier),
    undefined,
    undefined,
    undefined,
    { profileId: 'restaurant-test', allowWrites: () => canWrite }
  )
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'invoice-management-test', version: '1' })
  await server.connect(serverLink)
  await client.connect(clientLink)
  try {
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args })
    const history = await call('lister_versions_facture', {
      fournisseur: 'metro',
      facture: 'fac-241',
      avant: 3
    })
    expect(JSON.stringify(history)).toContain('FAC-241')
    expect(versions).toHaveBeenCalledWith('metro', 'fac-241', 3)
    expect(
      (
        await call('lister_versions_facture', {
          fournisseur: 'bullays',
          facture: 'fac-241'
        })
      ).isError
    ).toBe(true)
    expect(versions).toHaveBeenCalledTimes(1)
    expect(
      (await call('reprendre_analyse_factures_fournisseur', { fournisseur: 'bullays' })).isError
    ).toBe(true)
    canWrite = false
    expect(
      (await call('reprendre_analyse_factures_fournisseur', { fournisseur: 'metro' })).isError
    ).toBe(true)
    expect(resume).not.toHaveBeenCalled()
    canWrite = true
    expect(
      JSON.stringify(await call('reprendre_analyse_factures_fournisseur', { fournisseur: 'metro' }))
    ).toContain('reprise')
    expect(resume).toHaveBeenCalledExactlyOnceWith('metro')
  } finally {
    await client.close()
    await server.close()
  }
})
