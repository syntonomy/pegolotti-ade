import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { expect, it } from 'vitest'
import {
  registerPegolottiProductTools,
  type PegolottiProductReadings
} from './pegolotti-product-tools'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

it('reads authorized historical articles without an active supplier and rejects access revoked during the read', async () => {
  let allowed = true
  let revokeDuringRead = false
  const service: PegolottiProductReadings = {
    supplierDirectory: () => [],
    restaurantStore: {
      listProducts: async () => [],
      product: async () => null,
      productReview: {
        historicalSuppliers: async () => ['metro'],
        articles: async (suppliers) => {
          if (!suppliers.includes('metro')) {
            return []
          }
          if (revokeDuringRead) {
            allowed = false
          }
          return [{ id: 'historical-article', name: 'Sauce historique conservée', unit: 'piece' }]
        }
      }
    }
  }
  const canRead = () => allowed
  const server = new McpServer({ name: 'historical-access', version: '1' })
  registerPegolottiProductTools(
    server,
    pegolottiToolReader(() => service, canRead),
    canRead
  )
  const client = new Client({ name: 'historical-access-client', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  await server.connect(serverLink)
  try {
    await client.connect(clientLink)
    const read = () => client.callTool({ name: 'lister_articles_achetes', arguments: {} })
    const historical = await read()
    expect(historical.isError).toBeUndefined()
    expect(JSON.stringify(historical)).toContain('Sauce historique conservée')
    revokeDuringRead = true
    const revoked = await read()
    expect(revoked.isError).toBe(true)
    expect(JSON.stringify(revoked)).not.toContain('Sauce historique conservée')
  } finally {
    await client.close()
    await server.close()
  }
})
