import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import {
  readObservedRestaurantStock,
  readRestaurantInventory,
  recordRestaurantInventory
} from './restaurant-stock-inventory'
import { initializeRestaurantInventory } from './restaurant-stock-register-schema'

it('preserves an attested zero inventory, rejects a stale write and replays the same observation', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`CREATE TABLE restaurantProducts (id TEXT PRIMARY KEY, name TEXT, searchName TEXT, unit TEXT, createdAt TEXT);
      INSERT INTO restaurantProducts VALUES ('fries', 'Frites', 'frites', 'kg', '2026-10-12T07:00:00.000Z');`)
    initializeRestaurantInventory(db)
    const before = readRestaurantInventory(db, 'fries')
    expect(before).toMatchObject({ observation: null, revision: 0 })

    const now = new Date('2026-11-22T08:00:00.000Z')
    const first = {
      productId: 'fries',
      identity: before.identity,
      expectedRevision: 0,
      commandId: '3e6ba101-aa18-41bb-97be-9fe06025aaf0',
      unit: 'kg',
      quantity: 0,
      occurredAt: '2026-11-22T06:55:00.000Z',
      confirmedByUser: true,
      attestation: 'Comptage de la réserve froide'
    } as const
    expect(recordRestaurantInventory(db, first, now)).toMatchObject({ quantity: 0, revision: 1 })
    const secondId = 'f5019554-e162-431a-8ef5-dd4d7b4ba4fd'
    expect(() => recordRestaurantInventory(db, { ...first, commandId: secondId }, now)).toThrow()
    expect(() => recordRestaurantInventory(db, { ...first, quantity: 2 }, now)).toThrow()
    expect(() =>
      recordRestaurantInventory(db, { ...first, occurredAt: '2026-11-22T08:03:00.000Z' }, now)
    ).toThrow('La date du constat doit être passée ou actuelle.')
    const old = {
      ...first,
      commandId: secondId,
      expectedRevision: 1,
      occurredAt: '2026-11-20T06:55:00.000Z',
      quantity: 6.5
    }
    expect(recordRestaurantInventory(db, old, now)).toMatchObject({ quantity: 6.5, revision: 2 })
    expect(recordRestaurantInventory(db, first, now)).toMatchObject({ quantity: 0, revision: 1 })
    expect(readRestaurantInventory(db, 'fries')).toMatchObject({
      revision: 2,
      observation: { quantity: 0, occurredAt: '2026-11-22T06:55:00.000Z' }
    })
    expect(readObservedRestaurantStock(db)).toEqual([
      {
        productId: 'fries',
        name: 'Frites',
        unit: 'kg',
        quantity: 0,
        revision: 2,
        observedAt: '2026-11-22T06:55:00.000Z',
        status: 'known',
        identityStatus: 'linked'
      }
    ])

    db.exec("UPDATE restaurantProducts SET unit = 'piece' WHERE id = 'fries'")
    const newIdentity = readRestaurantInventory(db, 'fries')
    expect(newIdentity).toMatchObject({ observation: null, revision: 0, unit: 'piece' })
    expect(readObservedRestaurantStock(db)).toEqual([])
    expect(() => recordRestaurantInventory(db, first, now)).toThrow()
    expect(
      db.prepare('SELECT COUNT(*) AS size FROM restaurantInventoryObservations').get()?.size
    ).toBe(2)
  } finally {
    db.close()
  }
})

it('keeps a dated register for the current product and applies corrections without rewriting the original', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE restaurantProducts (id TEXT PRIMARY KEY, name TEXT, searchName TEXT, unit TEXT, createdAt TEXT);
      INSERT INTO restaurantProducts VALUES ('flour', 'Farine', 'farine', 'kg', '2026-10-12T07:00:00.000Z');
      INSERT INTO restaurantProducts VALUES ('legacy-stock', 'Gants', 'gants', 'piece', '2026-10-12T07:00:00.000Z');
      CREATE TABLE restaurantInventoryObservations (
        commandId TEXT PRIMARY KEY, productId TEXT NOT NULL, identity TEXT NOT NULL, revision INTEGER NOT NULL,
        quantityMicros INTEGER NOT NULL CHECK(quantityMicros >= 0), occurredAt TEXT NOT NULL,
        recordedAt TEXT NOT NULL, attestation TEXT NOT NULL, UNIQUE(productId, identity, revision)
      );
      INSERT INTO restaurantInventoryObservations VALUES (
        '5965f58f-2ecf-4333-8094-d8d7d3abca33', 'legacy-stock',
        'eb60e0e6199b8ca4cd91f737af8cda80f02ac875ca19cf9b01fa1e326320edea',
        1, 0, '2026-11-22T06:00:00.000Z', '2026-11-22T06:01:00.000Z', 'Comptage antérieur confirmé');`)
    initializeRestaurantInventory(db)
    expect(readRestaurantInventory(db, 'legacy-stock')).toMatchObject({
      revision: 1,
      observation: { quantity: 0, kind: 'inventory' },
      balance: { status: 'known', quantity: 0 }
    })
    const { identity } = readRestaurantInventory(db, 'flour')
    const now = new Date('2026-11-22T10:00:00.000Z')
    const base = {
      productId: 'flour',
      identity,
      unit: 'kg',
      confirmedByUser: true,
      attestation: 'Mesure confirmée dans la réserve'
    } as const
    const receipt = recordRestaurantInventory(
      db,
      {
        ...base,
        expectedRevision: 0,
        commandId: '3d351a35-f733-4ccf-bd3e-391280be87fa',
        kind: 'receipt',
        quantity: 500,
        unit: 'g',
        occurredAt: '2026-11-22T06:00:00.000Z'
      },
      now
    )
    expect(receipt).toMatchObject({ kind: 'receipt', quantity: 0.5, revision: 1 })
    expect(readRestaurantInventory(db, 'flour').balance).toMatchObject({
      status: 'no_inventory',
      quantity: null
    })
    const day = '2026-11-22T07:00:00.000Z'
    recordRestaurantInventory(
      db,
      {
        ...base,
        expectedRevision: 1,
        commandId: '3042bb97-c668-4f8e-89a3-be37d311c1a9',
        kind: 'inventory',
        quantity: 3,
        occurredAt: day
      },
      now
    )
    const consumption = recordRestaurantInventory(
      db,
      {
        ...base,
        expectedRevision: 2,
        commandId: '8d2f8d43-5a60-4b2c-987d-c02c5d361528',
        kind: 'consumption',
        quantity: 4,
        occurredAt: day
      },
      now
    )
    expect(readRestaurantInventory(db, 'flour').balance).toMatchObject({
      status: 'invalid_balance',
      quantity: null,
      consumed: 4
    })
    const correction = {
      ...base,
      expectedRevision: 3,
      commandId: '942b51bd-61b2-4f09-9736-633505ac609d',
      kind: 'correction',
      correctsEventId: consumption.commandId,
      quantity: 2,
      occurredAt: day
    } as const
    expect(() => recordRestaurantInventory(db, { ...correction, quantity: 5 }, now)).toThrow()
    expect(() =>
      recordRestaurantInventory(db, { ...correction, occurredAt: now.toISOString() }, now)
    ).toThrow()
    expect(() =>
      recordRestaurantInventory(db, { ...correction, correctsEventId: receipt.commandId }, now)
    ).toThrow()
    const corrected = recordRestaurantInventory(db, correction, now)
    expect(recordRestaurantInventory(db, correction, now)).toEqual(corrected)
    const loss = recordRestaurantInventory(
      db,
      {
        ...base,
        expectedRevision: 4,
        commandId: '14e77d55-b810-43e2-81b5-248c584d69eb',
        kind: 'loss',
        quantity: 1,
        occurredAt: '2026-11-22T10:00:01.000Z'
      },
      now
    )
    const recent = readRestaurantInventory(db, 'flour')
    expect(recent.balance).toEqual({ status: 'known', quantity: 0, consumed: 2, lost: 1 })
    expect(recent.observation).toMatchObject({ kind: 'inventory', quantity: 3, revision: 2 })
    const firstPage = readRestaurantInventory(db, 'flour', loss.revision)
    expect(firstPage.balance).toEqual(recent.balance)
    expect(firstPage.events).toEqual([corrected, consumption, recent.observation, receipt])
    expect(
      readObservedRestaurantStock(db).find(({ productId }) => productId === 'flour')
    ).toMatchObject({ productId: 'flour', quantity: 0, revision: 5 })
    const legacyRead =
      db.prepare(`SELECT revision, quantityMicros FROM restaurantInventoryObservations
      WHERE productId='flour' ORDER BY occurredAt DESC, revision DESC LIMIT 1`)
    expect(legacyRead.get()).toEqual({ revision: 1, quantityMicros: 3_000_000 })
    const legacyCommand = 'd6c3890b-b3a0-4f79-b0de-cb76bb898aef'
    db.prepare(`INSERT INTO restaurantInventoryObservations
      (commandId, productId, identity, revision, quantityMicros, occurredAt, recordedAt, attestation)
      VALUES (?, 'flour', ?, 2, 5_000_000, ?, ?, 'Nouveau comptage dans la version précédente')`).run(
      legacyCommand,
      identity,
      '2026-11-22T11:00:00.000Z',
      '2026-11-22T11:01:00.000Z'
    )
    initializeRestaurantInventory(db)
    expect(legacyRead.get()).toEqual({ revision: 2, quantityMicros: 5_000_000 })
    expect(readRestaurantInventory(db, 'flour')).toMatchObject({
      revision: 6,
      observation: { commandId: legacyCommand, kind: 'inventory', revision: 6 },
      balance: { status: 'known', quantity: 5 }
    })
  } finally {
    db.close()
  }
})
