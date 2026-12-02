import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it, vi } from 'vitest'
import {
  PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL,
  pegolottiRestaurantMenuImportCard
} from '../../shared/pegolotti-restaurant-menu'
import { registerPegolottiRestaurantMenuTools } from '../bots/pegolotti-restaurant-menu-tools'
import Database from '../sqlite/sync-database'
import type { PegolottiService } from './index'
import { parseRestaurantMenuCapture } from './restaurant-menu-public'
import { RestaurantMenuReadError, restaurantMenuSource } from './restaurant-menu-source'
import { initializeRestaurantMenu, RestaurantMenuStore } from './restaurant-menu-store'

const uberUrl = 'https://www.ubereats.com/fr/store/cheezy/Iqk3kldyRJuBt5TF339Cfg'
const deliverooUrl = 'https://deliveroo.fr/fr/menu/paris/paris-1/restaurant-demo'
const publishedMenu = {
  name: 'Restaurant Démo',
  categories: [
    {
      name: 'Menus',
      items: [
        { name: 'Menu burger', price: '14,50 €', image: 'https://tb-static.uber.com/burger.jpg' }
      ]
    }
  ]
}

describe('public restaurant menus', () => {
  it('keeps the shop identifier and accepts the public platform links only', () => {
    expect(restaurantMenuSource(`${uberUrl}?srsltid=test#menu`)).toEqual({
      platform: 'uber-eats',
      url: uberUrl,
      slug: 'cheezy'
    })
    expect(restaurantMenuSource(deliverooUrl)).toEqual({
      platform: 'deliveroo',
      url: deliverooUrl,
      slug: 'restaurant-demo'
    })
    expect(() => restaurantMenuSource(uberUrl.replace('ubereats.com', 'example.invalid'))).toThrow()
  })

  it('leaves a public capture partial and protects the menu with more observed details', () => {
    const db = new Database(':memory:')
    try {
      initializeRestaurantMenu(db)
      const store = new RestaurantMenuStore((work) => work(db))
      const source = restaurantMenuSource(uberUrl)
      const preview = store.stage(
        parseRestaurantMenuCapture(source, {
          ...publishedMenu,
          detail: {
            name: 'Menu burger',
            groups: [
              { name: 'Boisson', options: [{ name: 'Jus', price: '+1,20 €' }] },
              {
                name: 'Sauces',
                boundsText: 'Choisissez-en 2 max.',
                options: [{ name: 'Mayonnaise' }]
              }
            ]
          }
        })
      )
      expect(store.list()).toEqual([])
      expect(preview).toMatchObject({
        coverage: 'partial',
        categories: [
          {
            name: 'Menus',
            items: [
              {
                name: 'Menu burger',
                priceCents: 1450,
                currency: 'EUR',
                photoUrl: 'https://tb-static.uber.com/burger.jpg',
                optionGroups: [
                  { min: null, max: null, options: [{ name: 'Jus', priceCents: 120 }] },
                  { min: null, max: 2, options: [{ name: 'Mayonnaise' }] }
                ]
              }
            ]
          }
        ]
      })
      const saved = store.save(preview.id, () => {})
      expect(store.save(preview.id, () => {})).toEqual(saved)
      const lessComplete = store.stage(parseRestaurantMenuCapture(source, publishedMenu))
      expect(() => store.save(lessComplete.id, () => {})).toThrow('moins complet')
      expect(store.saveImport(lessComplete.id, () => {})).toEqual({ menu: saved, kept: true })
      expect(store.list()).toEqual([saved])
    } finally {
      db.close()
    }
  })

  it('leaves the MCP preview read-only and consumes the exact native request in the store', async () => {
    const db = new Database(':memory:')
    const server = new McpServer({ name: 'recettes', version: '1' })
    const client = new Client({ name: 'recettes-test', version: '1' })
    try {
      db.exec(`CREATE TABLE restaurantMenuImports (
        url TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, botId TEXT NOT NULL, expiresAt INTEGER NOT NULL
      )`)
      db.prepare('INSERT INTO restaurantMenuImports VALUES (?, ?, ?, ?)').run(
        uberUrl,
        'old-request',
        'agent-recettes',
        Date.UTC(2100, 0, 1)
      )
      initializeRestaurantMenu(db)
      const initialStore = new RestaurantMenuStore((work) => work(db))
      const owner = { botId: 'agent-recettes', sessionId: 'native-import' }
      expect(initialStore.pendingAgentImport(uberUrl, owner)).toBeUndefined()
      initialStore.beginAgentImport(uberUrl, owner, () => undefined)

      const restaurantMenu = new RestaurantMenuStore((work) => work(db))
      vi.spyOn(restaurantMenu, 'preview').mockRejectedValue(
        new RestaurantMenuReadError('access-restricted', 'Lecture limitée.')
      )
      const service = { restaurantMenu } as PegolottiService
      registerPegolottiRestaurantMenuTools(server, () => service, 'local-profile')
      const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
      await server.connect(serverLink)
      await client.connect(clientLink)
      const caller = async (sourceUrl: string, capture = publishedMenu) =>
        CallToolResultSchema.parse(
          await client.callTool({
            name: PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL,
            arguments: { url: sourceUrl, observations: { sourceUrl, ...capture } }
          })
        )
      const preview = (await caller(uberUrl)).structuredContent
      expect(preview).toMatchObject({
        pegolottiSupplierResult: { kind: 'restaurant-menu-import', itemCount: 1 }
      })
      expect(restaurantMenu.list()).toEqual([])
      expect(
        restaurantMenu.pendingAgentImport(uberUrl, { ...owner, botId: 'another-agent' })
      ).toBeUndefined()
      expect(
        restaurantMenu.pendingAgentImport(uberUrl, { ...owner, sessionId: 'another-session' })
      ).toBeUndefined()
      expect(restaurantMenu.pendingAgentImport(deliverooUrl, owner)).toBeUndefined()
      const authorizationId = restaurantMenu.pendingAgentImport(uberUrl, owner)
      const card = pegolottiRestaurantMenuImportCard.parse(preview?.pegolottiSupplierResult)
      const saved = restaurantMenu.completeAgentImport(
        card.previewId,
        authorizationId!,
        () => undefined
      )
      expect(saved?.menu).toMatchObject({
        url: uberUrl,
        coverage: 'partial'
      })
      expect(restaurantMenu.list().map(({ restaurantName }) => restaurantName)).toEqual([
        'Restaurant Démo'
      ])

      const alternative = (
        await caller(uberUrl, { ...publishedMenu, name: 'Nouvelle observation non autorisée' })
      ).structuredContent
      const alternativeCard = pegolottiRestaurantMenuImportCard.parse(
        alternative?.pegolottiSupplierResult
      )
      expect(
        restaurantMenu.completeAgentImport(
          alternativeCard.previewId,
          authorizationId!,
          () => undefined
        )
      ).toBeNull()
      expect(restaurantMenu.list().map(({ restaurantName }) => restaurantName)).toEqual([
        'Restaurant Démo'
      ])
    } finally {
      await client.close()
      await server.close()
      db.close()
    }
  })
})
