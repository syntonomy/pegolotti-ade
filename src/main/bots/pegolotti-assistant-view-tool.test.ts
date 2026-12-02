import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it } from 'vitest'
import type { PegolottiAssistantViewToolInput } from '../../shared/pegolotti-assistant-view'
import { createPegolottiSupplierMcp } from './pegolotti-supplier-tool'

it('advertises the workspace tool in the principal assistant’s connection-only scope', async () => {
  const makeServer = (
    assertAssistantViewAccess?: (input: PegolottiAssistantViewToolInput) => Promise<void>
  ) =>
    createPegolottiSupplierMcp(
      'connection',
      () => {
        throw new Error('Loading a view does not read supplier data')
      },
      () => false,
      undefined,
      undefined,
      undefined,
      { profileId: 'restaurant-one', assertAssistantViewAccess }
    )
  const specialist = makeServer()
  const principal = makeServer(async ({ ecran }) => {
    if (ecran === 'stocks') {
      throw new Error('Extension disabled')
    }
  })
  const client = new Client({ name: 'assistant-workspace-test', version: '1' })
  const other = new Client({ name: 'supplier-agent-test', version: '1' })
  try {
    const [clientTransport, principalTransport] = InMemoryTransport.createLinkedPair()
    const [otherTransport, specialistTransport] = InMemoryTransport.createLinkedPair()
    await principal.connect(principalTransport)
    await specialist.connect(specialistTransport)
    await client.connect(clientTransport)
    await other.connect(otherTransport)
    const name = 'ouvrir_interface_pegolotti'
    expect((await other.listTools()).tools.map((tool) => tool.name)).not.toContain(name)
    expect(
      await client.callTool({
        name,
        arguments: { ecran: 'invoices', fournisseur: 'metro', motif: 'demande-explicite' }
      })
    ).toMatchObject({
      structuredContent: {
        pegolottiSupplierResult: {
          kind: 'assistant-view',
          profileId: 'restaurant-one',
          destination: 'invoices',
          supplierId: 'metro',
          motif: 'demande-explicite'
        }
      }
    })
    for (const input of [
      { ecran: 'stocks' },
      { ecran: 'store', fournisseur: 'metro' },
      { ecran: 'settings' }
    ]) {
      const denied = await client.callTool({ name, arguments: input })
      expect(denied.isError).toBe(true)
      expect(denied.structuredContent).toBeUndefined()
    }
  } finally {
    await Promise.all([client.close(), other.close(), principal.close(), specialist.close()])
  }
})
