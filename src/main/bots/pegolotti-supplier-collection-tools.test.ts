import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import type {
  PegolottiSupplierAutomation,
  PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import { registerPegolottiSupplierCollectionTools } from './pegolotti-supplier-collection-tools'

const id = 'connector-0123456789abcdef'
const pending = {
  kind: 'automation',
  run: { id: 'run-1', automationId: 'collect', status: 'pending' }
} as const

it('exposes only supplier collection tools and rechecks a dynamic supplier grant on each call', async () => {
  const server = new McpServer({ name: 'collections-fixture', version: '1' })
  let grant = false
  const status: PegolottiSupplierAutomation = {
    supplier: {
      id,
      name: 'Marché de recette',
      description: '',
      monitoring: true,
      status: 'idle',
      lastSyncedAt: null,
      nextRunAt: '2026-11-23T06:00:00.000Z',
      connectionStatus: 'connected',
      error: null
    },
    runs: []
  }
  const service = {
    readSupplierAutomation: vi.fn(async () => status),
    supplierDirectory: (): PegolottiSupplierDirectoryEntry[] => [
      { id, name: 'Marché de recette' },
      { id: 'bullays' as const, name: 'Autre fournisseur' }
    ]
  }
  const start = vi.fn(async () => pending)
  const readNative = vi.fn(() => ({
    id: 'collect',
    enabled: true,
    runs: [
      {
        id: 'run-1',
        status: 'pending' as const,
        trigger: 'manual' as const,
        scheduledFor: 1795413600000,
        supplierCollection: undefined
      }
    ]
  }))
  registerPegolottiSupplierCollectionTools(
    server,
    () => service,
    (supplier) => grant && supplier === id,
    { start, readNative }
  )
  const client = new Client({ name: 'collections-fixture', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  try {
    await client.connect(clientLink)
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
      'etat_releve_fournisseur',
      'lancer_releve_fournisseur'
    ])
    const lookup = { name: 'etat_releve_fournisseur', arguments: { fournisseur: id } }
    const directory = { name: 'etat_releve_fournisseur', arguments: {} }
    const launch = { name: 'lancer_releve_fournisseur', arguments: { fournisseur: id } }
    expect((await client.callTool(lookup)).isError).toBe(true)
    expect((await client.callTool(launch)).isError).toBe(true)
    expect(service.readSupplierAutomation).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(JSON.stringify(await client.callTool(directory))).not.toContain(id)
    grant = true
    const visible = JSON.stringify(await client.callTool(directory))
    expect(visible).toContain(id)
    expect(visible).not.toContain('Autre fournisseur')
    const observed = JSON.stringify(await client.callTool(lookup))
    expect(observed).toContain('Marché de recette')
    expect(observed).toContain('run-1')
    expect(observed).toContain('pending')
    expect(readNative).toHaveBeenCalledWith(id)
    expect(service.readSupplierAutomation).toHaveBeenCalledWith(id)
    const launched = await client.callTool(launch)
    expect(launched.isError).toBeUndefined()
    expect(JSON.stringify(launched)).toContain('pending')
    expect(start).toHaveBeenCalledExactlyOnceWith(id, expect.any(AbortSignal))
    grant = false
    expect((await client.callTool(launch)).isError).toBe(true)
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    await client.close()
    await server.close()
  }
})
