import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  initializePegolottiCommercialModules,
  PegolottiCommercialModulesStore
} from './commercial-module-store'
import { loadPegolottiDispatchCommercialEvidence } from './gpt-basket-commercial-evidence'
import { createGptDispatchRegistry, type GptDispatchScenario } from './gpt-dispatch/engine'
import { initializeRestaurantStoreSchema } from './restaurant-store-schema'
import { initializeSupplierSchema } from './supplier-schema'

it('retains the current native settings and command history when detaching an old configuration', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeRestaurantStoreSchema(db)
    const store = new PegolottiCommercialModulesStore((work) => work(db))
    expect(await store.read()).toMatchObject({
      status: 'ready',
      stock: null,
      treasury: null,
      physicalStock: null
    })
    const activeBinding = 'b'.repeat(64)
    const otherBinding = 'c'.repeat(64)
    db.exec(`
      PRAGMA user_version = 6;
      CREATE TABLE restaurantBasketArchive (id INTEGER PRIMARY KEY, directory TEXT, binding TEXT);
      CREATE TABLE offerInboxDecisions (record TEXT);
      CREATE TABLE localSupplierOfferVersions (record TEXT);
    `)
    db.prepare('INSERT INTO restaurantBasketArchive VALUES (1, ?, ?)').run(
      'missing-external-profile-do-not-open',
      activeBinding
    )
    const createdAt = '2026-11-25T12:34:56.000Z'
    const zones = [
      {
        id: 'reserve',
        name: 'Réserve du restaurant',
        capacity: 48,
        occupied: 5,
        storageRegime: 'ambient' as const,
        unit: 'kg' as const
      }
    ]
    const insert = db.prepare('INSERT INTO restaurantCommercialSettings VALUES (?, ?, ?, ?, ?)')
    insert.run(
      activeBinding,
      'stock',
      5,
      createdAt,
      JSON.stringify({
        zones,
        offerFootprints: [{ offerId: 'inherited', zoneId: 'reserve', perPack: 6 }],
        productStorage: [{ productId: 'inherited', allowedZoneIds: ['reserve'] }]
      })
    )
    insert.run(
      otherBinding,
      'stock',
      10,
      createdAt,
      JSON.stringify({
        zones: [{ ...zones[0], capacity: 58 }],
        offerFootprints: [],
        productStorage: []
      })
    )
    insert.run(
      activeBinding,
      'treasury',
      8,
      createdAt,
      JSON.stringify({
        availableAmount: 170,
        reserveAmount: 30,
        taxBasis: 'TTC'
      })
    )
    db.prepare('INSERT INTO restaurantCommercialCommands VALUES (?, ?, ?, ?)').run(
      activeBinding,
      'stock',
      'existing-command',
      'existing-fingerprint'
    )
    await store.saveTreasury({
      expectedRevision: 0,
      commandId: 'local-budget',
      availableAmount: 410,
      reserveAmount: 50
    })
    initializeSupplierSchema(db)
    initializeSupplierSchema(db)
    expect(await store.readSettings()).toMatchObject({
      stock: {
        revision: 5,
        updatedAt: createdAt,
        settings: { zones, offerFootprints: [], productStorage: [] }
      },
      treasury: { revision: 1, settings: { availableAmount: 410, reserveAmount: 50 } }
    })
    expect(
      db
        .prepare('SELECT binding FROM restaurantCommercialCommands WHERE id = ?')
        .get('existing-command')?.binding
    ).toBe('restaurant-local')
    expect(
      db
        .prepare(`SELECT name FROM sqlite_schema
      WHERE name IN ('restaurantBasketArchive', 'offerInboxDecisions', 'localSupplierOfferVersions')`)
        .all()
    ).toEqual([])
  } finally {
    db.close()
  }
})

it('uses a treasury entered in a fresh profile as a TTC dispatch constraint independent of supplier agreements', async () => {
  const local = new Database(':memory:')
  try {
    initializePegolottiCommercialModules(local)
    initializeRestaurantStoreSchema(local)
    const open = () => new PegolottiCommercialModulesStore((work) => work(local))
    const store = open()
    const scenario: GptDispatchScenario = {
      format: 'offers-v4',
      asOf: '2026-11-22',
      items: [],
      offers: [],
      compatibilities: [],
      suppliers: [{ id: 'metro', name: 'METRO', agreementText: '' }]
    }
    const data = { scenario, registry: createGptDispatchRegistry(scenario) }
    const load = (owner: PegolottiCommercialModulesStore) =>
      loadPegolottiDispatchCommercialEvidence({
        moduleSettings: owner.readSettings(),
        verifyTreasury: true
      })
    const fresh = await load(store)
    expect(fresh.apply(data, scenario.asOf).blockers).toContain(
      'Trésorerie · Le budget disponible et la réserve restent à confirmer.'
    )
    const edit = {
      expectedRevision: 0,
      availableAmount: 0,
      reserveAmount: 25,
      commandId: 'first-treasury-input'
    }
    const profileId = 'restaurant'
    const { treasuryBudget } = await store.readTreasury(profileId)
    if (treasuryBudget.status !== 'unconfigured') {
      throw new Error('Le budget de recette doit être vierge.')
    }
    const guard = { profileId, expectedView: treasuryBudget.version }
    await expect(
      store.saveTreasury(edit, undefined, { ...guard, profileId: 'another-profile' })
    ).rejects.toThrow(/sa source a changé/u)
    await store.saveTreasury(edit, undefined, guard)
    await store.saveTreasury(edit, undefined, guard)
    const reopened = open()
    expect(await reopened.readSettings()).toMatchObject({
      status: 'ready',
      binding: null,
      treasury: {
        revision: 1,
        settings: { availableAmount: 0, reserveAmount: 25, taxBasis: 'TTC' }
      }
    })
    const declared = await load(reopened)
    expect(declared.revision).not.toBe(fresh.revision)
    expect(declared.apply(data, scenario.asOf)).toMatchObject({
      settings: {
        treasury: { enabled: true, availableAmount: 0, reserveAmount: 25, taxBasis: 'TTC' }
      },
      blockers: ['METRO · Déclare les conditions ou charge un exemple dans Fournisseurs.']
    })
    await expect(reopened.saveTreasury({ ...edit, commandId: 'stale-input' })).rejects.toThrow()
  } finally {
    local.close()
  }
})

it('projects locally recorded capacity after reopening even without a GPT archive', async () => {
  const db = new Database(':memory:')
  try {
    initializePegolottiCommercialModules(db)
    initializeRestaurantStoreSchema(db)
    const open = () => new PegolottiCommercialModulesStore((work) => work(db))
    const scenario: GptDispatchScenario = {
      format: 'offers-v4',
      asOf: '2026-11-22',
      items: [],
      offers: [],
      compatibilities: [],
      suppliers: []
    }
    const data = { scenario, registry: createGptDispatchRegistry(scenario) }
    const load = (store: PegolottiCommercialModulesStore) =>
      loadPegolottiDispatchCommercialEvidence({ moduleSettings: store.readSettings() })
    const store = open()
    const initial = await load(store)
    expect(initial.apply(data, scenario.asOf).settings.stock).toBeUndefined()
    const command = {
      expectedRevision: 0,
      commandId: 'local-capacity',
      zones: [
        {
          id: 'zone-1',
          name: 'Réserve principale',
          capacity: 48,
          occupied: 0,
          unit: 'kg',
          storageRegime: 'ambient'
        }
      ]
    } as const
    const edit = { ...command, zones: [...command.zones] }
    await store.saveStorageZones(edit)
    const reopened = open()
    await reopened.saveStorageZones(edit)
    const declared = await load(reopened)
    expect(declared.revision).not.toBe(initial.revision)
    expect(await reopened.read()).toMatchObject({ stock: { revision: 1 }, physicalStock: null })
    expect(declared.apply(data, scenario.asOf).settings.stock).toEqual({
      enabled: true,
      zones: [
        {
          id: 'zone-1',
          name: 'Réserve principale',
          capacity: 48,
          occupied: 0,
          unit: 'kg',
          storageRegime: 'ambient'
        }
      ],
      offerFootprints: [],
      productStorage: []
    })
    await expect(reopened.saveStorageZones({ ...edit, commandId: 'new-edit' })).rejects.toThrow()
  } finally {
    db.close()
  }
})
