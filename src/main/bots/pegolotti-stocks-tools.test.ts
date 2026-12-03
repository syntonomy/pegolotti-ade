import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { expect, it } from 'vitest'
import { PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL } from '../../shared/pegolotti-stock-chat'
import { PegolottiCommercialModulesStore } from '../pegolotti/commercial-module-store'
import {
  readRestaurantInventory,
  recordRestaurantInventory
} from '../pegolotti/restaurant-stock-inventory'
import { initializeRestaurantStoreSchema, RestaurantStore } from '../pegolotti/restaurant-store'
import { initializeSupplierInvoiceAnalysisSchema } from '../pegolotti/supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema } from '../pegolotti/supplier-orders'
import { initializeSupplierSchema } from '../pegolotti/supplier-schema'
import Database from '../sqlite/sync-database'
import { registerPegolottiStocksTools } from './pegolotti-stocks-tools'

it('returns the selected item’s true zero stock separately from an item without an inventory', async () => {
  const db = new Database(':memory:')
  const server = new McpServer({ name: 'pegolotti', version: '1' })
  const client = new Client({ name: 'stock-reader', version: '1' })
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.exec(`INSERT INTO restaurantProducts (id, name, searchName, unit, createdAt) VALUES
      ('farine-a', 'Farine A', 'farine a', 'kg', '2026-01-01T00:00:00.000Z'),
      ('farine-b', 'Farine B', 'farine b', 'kg', '2026-01-02T00:00:00.000Z')`)
    const now = new Date('2026-11-22T10:00:00.000Z')
    recordRestaurantInventory(
      db,
      {
        productId: 'farine-b',
        identity: readRestaurantInventory(db, 'farine-b').identity,
        expectedRevision: 0,
        commandId: '81d3674a-3ccd-4fe9-bbbe-644d677f9c3e',
        quantity: 0,
        unit: 'kg',
        occurredAt: '2026-11-22T04:00:00.000Z',
        confirmedByUser: true,
        attestation: 'Comptage du jour'
      },
      now
    )
    const withDatabase = <T>(work: (database: Database) => T) => work(db)
    const restaurantStore = new RestaurantStore(withDatabase, () => [])
    const commercialModules = new PegolottiCommercialModulesStore(withDatabase)
    const service = {
      restaurantStore: {
        listProducts: async (...args: Parameters<typeof restaurantStore.listProducts>) =>
          restaurantStore.listProducts(...args)
      },
      commercialModules: {
        read: async () => commercialModules.read(),
        readInventory: async (...args: Parameters<typeof commercialModules.readInventory>) =>
          commercialModules.readInventory(...args),
        recordInventory: async (...args: Parameters<typeof commercialModules.recordInventory>) =>
          commercialModules.recordInventory(...args),
        saveStorageZones: async (...args: Parameters<typeof commercialModules.saveStorageZones>) =>
          commercialModules.saveStorageZones(...args)
      }
    }
    registerPegolottiStocksTools(
      server,
      () => service,
      'restaurant',
      () => {}
    )
    const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
    await server.connect(serverLink)
    await client.connect(clientLink)

    const search = await client.callTool({
      name: 'rechercher_articles_stock',
      arguments: { recherche: 'Farine' }
    })
    expect(search.content).toEqual([
      {
        type: 'text',
        text: '{"total":2,"articles":[{"id":"farine-a","name":"Farine A","unit":"kg"},{"id":"farine-b","name":"Farine B","unit":"kg"}]}'
      }
    ])
    const read = (productId: string) =>
      client.callTool({ name: 'consulter_stock_article', arguments: { productId } })
    expect((await read('farine-b')).structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'stock-item',
        source: 'local-observation',
        profileId: 'restaurant',
        productId: 'farine-b',
        name: 'Farine B',
        unit: 'kg',
        revision: 1,
        balance: { status: 'known', quantity: 0 },
        observedAt: '2026-11-22T04:00:00.000Z'
      }
    })
    expect((await read('farine-a')).structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        productId: 'farine-a',
        revision: 0,
        balance: { status: 'no_inventory', quantity: null },
        observedAt: null
      }
    })
    expect(await read('Farine')).toHaveProperty('isError', true)
    const identity = readRestaurantInventory(db, 'farine-b').identity
    const movement = recordRestaurantInventory(
      db,
      {
        productId: 'farine-b',
        identity,
        expectedRevision: 1,
        commandId: 'c615d27d-bcc6-42fe-880f-805cb5159a71',
        quantity: 4,
        kind: 'receipt',
        unit: 'kg',
        occurredAt: '2026-11-22T06:00:00.000Z',
        confirmedByUser: true,
        attestation: 'Réception de recette'
      },
      now
    )
    const query = {
      name: PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL,
      arguments: {
        productId: 'farine-b',
        expectedRevision: 2,
        correctsEventId: movement.commandId,
        eventRevision: 2,
        quantity: -1,
        reason: 'Un kilo en moins'
      }
    }
    const proposed = await client.callTool(query)
    expect(proposed.structuredContent).toEqual({
      pegolottiSupplierResult: {
        ...query.arguments,
        kind: 'stock-correction-proposal',
        profileId: 'restaurant',
        name: 'Farine B',
        identity,
        unit: 'kg'
      }
    })
    expect(readRestaurantInventory(db, 'farine-b')).toMatchObject({
      revision: 2,
      balance: { quantity: 4 }
    })
    const stale = await client.callTool({
      ...query,
      arguments: { ...query.arguments, expectedRevision: 1 }
    })
    expect(stale.structuredContent).toBeUndefined()
    const receipt = {
      name: 'enregistrer_mouvement_stock',
      arguments: {
        productId: 'farine-b',
        expectedRevision: 2,
        identity,
        kind: 'consumption',
        commandId: 'eda849d1-3aac-4511-81d4-e48283ddbbba',
        quantity: 1,
        unit: 'kg',
        occurredAt: '2026-11-22T07:00:00.000Z',
        attestation: 'Un kilo consommé en cuisine'
      }
    }
    expect(await client.callTool(receipt)).not.toHaveProperty('isError', true)
    expect(await client.callTool(receipt)).not.toHaveProperty('isError', true)
    expect(readRestaurantInventory(db, 'farine-b')).toMatchObject({
      revision: 3,
      balance: { quantity: 3 }
    })
    const correction = {
      name: 'enregistrer_correction_stock',
      arguments: {
        productId: 'farine-b',
        expectedRevision: 3,
        identity,
        correctsEventId: movement.commandId,
        commandId: 'fd143414-dcd9-4c05-8ffa-59c734638ef9',
        quantity: -1,
        unit: 'kg',
        occurredAt: '2026-11-22T06:00:00.000Z',
        attestation: 'La livraison contenait un kilo de moins'
      }
    }
    expect(
      await client.callTool({
        ...correction,
        arguments: { ...correction.arguments, occurredAt: '2026-11-22T07:00:00.000Z' }
      })
    ).toHaveProperty('isError', true)
    expect(await client.callTool(correction)).not.toHaveProperty('isError', true)
    expect(readRestaurantInventory(db, 'farine-b')).toMatchObject({
      revision: 4,
      balance: { quantity: 2 }
    })
  } finally {
    await client.close()
    await server.close()
    db.close()
  }
})
