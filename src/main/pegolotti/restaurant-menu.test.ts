import { describe, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { parseRestaurantMenuCapture } from './restaurant-menu-public'
import { restaurantMenuSource } from './restaurant-menu-source'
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

  it('consumes only the exact pending import from its native owner', () => {
    const db = new Database(':memory:')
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
      const store = new RestaurantMenuStore((work) => work(db))
      const owner = { botId: 'agent-recettes', sessionId: 'native-import' }
      expect(store.pendingAgentImport(uberUrl, owner)).toBeUndefined()
      const authorizationId = store.beginAgentImport(uberUrl, owner, () => undefined)
      const preview = store.stage(
        parseRestaurantMenuCapture(restaurantMenuSource(uberUrl), publishedMenu)
      )
      expect(store.list()).toEqual([])
      expect(
        store.pendingAgentImport(uberUrl, { ...owner, botId: 'another-agent' })
      ).toBeUndefined()
      expect(
        store.pendingAgentImport(uberUrl, { ...owner, sessionId: 'another-session' })
      ).toBeUndefined()
      expect(store.pendingAgentImport(deliverooUrl, owner)).toBeUndefined()
      const saved = store.completeAgentImport(preview.id, authorizationId, () => undefined)
      expect(saved?.menu).toMatchObject({ url: uberUrl, coverage: 'partial' })
      expect(store.list().map(({ restaurantName }) => restaurantName)).toEqual(['Restaurant Démo'])
      const alternative = store.stage(
        parseRestaurantMenuCapture(restaurantMenuSource(uberUrl), {
          ...publishedMenu,
          name: 'Nouvelle observation non autorisée'
        })
      )
      expect(store.completeAgentImport(alternative.id, authorizationId, () => undefined)).toBeNull()
      expect(store.list().map(({ restaurantName }) => restaurantName)).toEqual(['Restaurant Démo'])
    } finally {
      db.close()
    }
  })
})
