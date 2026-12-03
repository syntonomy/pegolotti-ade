import { createHash } from 'node:crypto'
import { normalizeStockResourcesV25 } from '../../../vendor/pegolotti-gpt/commercial/storage-settings-v25.mjs'
import { normalizeTreasurySettings } from '../../../vendor/pegolotti-gpt/commercial/treasury-settings.mjs'
import type {
  PegolottiCommercialModules,
  PegolottiCommercialRecord,
  PegolottiCommercialSettings,
  PegolottiRecordInventory,
  PegolottiSaveStorageZones,
  PegolottiSaveTreasury
} from '../../shared/pegolotti-commercial-modules'
import type Database from '../sqlite/sync-database'
import type { PegolottiTreasuryBudgetView } from '../../shared/pegolotti-treasury-budget'
import {
  readObservedRestaurantStock,
  readRestaurantInventory,
  recordRestaurantInventory
} from './restaurant-stock-inventory'
import {
  assertPegolottiTreasuryView,
  projectPegolottiTreasuryBudget,
  type TreasuryBudgetGuard
} from './treasury-budget'

type ModuleKey = 'stock' | 'treasury'
type ModuleRecord<K extends ModuleKey> = NonNullable<PegolottiCommercialSettings[K]>
const localRestaurantBinding = 'restaurant-local'

export function initializePegolottiCommercialModules(
  db: Database,
  previousSettingsBinding?: string
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantCommercialSettings (
      binding TEXT NOT NULL, module TEXT NOT NULL,
      revision INTEGER NOT NULL, updatedAt TEXT NOT NULL, settings TEXT NOT NULL,
      PRIMARY KEY (binding, module)
    );
    CREATE TABLE IF NOT EXISTS restaurantCommercialCommands (
      binding TEXT NOT NULL, module TEXT NOT NULL,
      id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      PRIMARY KEY (binding, module, id)
    );
  `)
  if (previousSettingsBinding && previousSettingsBinding !== localRestaurantBinding) {
    db.exec('SAVEPOINT local_commercial_settings')
    try {
      for (const key of ['stock', 'treasury'] as const) {
        const previous = savedSettings(db, previousSettingsBinding, key)
        if (!previous || savedSettings(db, localRestaurantBinding, key)) {
          continue
        }
        if (key === 'stock' && 'zones' in previous.settings) {
          // Only zones were editable in ADE. The other fields came from the linked archive.
          const settings = {
            zones: previous.settings.zones,
            offerFootprints: [],
            productStorage: []
          }
          db.prepare(`UPDATE restaurantCommercialSettings SET settings = ?
            WHERE binding = ? AND module = ?`).run(
            JSON.stringify(settings),
            previousSettingsBinding,
            key
          )
        }
        db.prepare(`UPDATE restaurantCommercialSettings SET binding = ?
          WHERE binding = ? AND module = ?`).run(
          localRestaurantBinding,
          previousSettingsBinding,
          key
        )
        db.prepare(`UPDATE OR IGNORE restaurantCommercialCommands SET binding = ?
          WHERE binding = ? AND module = ?`).run(
          localRestaurantBinding,
          previousSettingsBinding,
          key
        )
      }
      db.exec('RELEASE local_commercial_settings')
    } catch (error) {
      db.exec('ROLLBACK TO local_commercial_settings; RELEASE local_commercial_settings')
      throw error
    }
  }
}

function savedSettings<K extends ModuleKey>(db: Database, binding: string, key: K) {
  const row = db
    .prepare(`SELECT revision, updatedAt, settings FROM restaurantCommercialSettings
      WHERE binding = ? AND module = ?`)
    .get(binding, key)
  if (typeof row?.settings !== 'string') {
    return null
  }
  return {
    revision: Number(row.revision),
    updatedAt: String(row.updatedAt),
    settings: JSON.parse(row.settings)
  } as ModuleRecord<K>
}

function readCommercialSettings(db: Database): PegolottiCommercialSettings {
  const treasury = savedSettings(db, localRestaurantBinding, 'treasury')
  return {
    binding: null,
    capturedAt: null,
    status: 'ready',
    stock: savedSettings(db, localRestaurantBinding, 'stock'),
    treasury,
    ...(treasury && { treasuryOrigin: 'declared' })
  }
}

export class PegolottiCommercialModulesStore {
  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  async readSettings(): Promise<PegolottiCommercialSettings> {
    return this.withDatabase(readCommercialSettings)
  }

  async readTreasury(
    profileId: string
  ): Promise<PegolottiCommercialModules & { treasuryBudget: PegolottiTreasuryBudgetView }> {
    const settings = await this.readSettings()
    return {
      status: settings.status,
      capturedAt: settings.capturedAt,
      stock: null,
      treasury: settings.treasury,
      physicalStock: null,
      treasuryBudget: projectPegolottiTreasuryBudget(profileId, settings)
    }
  }

  readInventory(productId: string, before?: number) {
    return this.withDatabase((db) => readRestaurantInventory(db, productId, before))
  }

  recordInventory(input: PegolottiRecordInventory, assertWritable: () => void) {
    return this.withDatabase((db) => {
      assertWritable()
      return recordRestaurantInventory(db, input)
    })
  }

  async read(): Promise<PegolottiCommercialModules> {
    return this.withDatabase((db) => {
      const { status, capturedAt, stock, treasury } = readCommercialSettings(db)
      const observations = readObservedRestaurantStock(db)
      const physicalStock = observations.length
        ? observations.map((row) => ({ ...row, origin: 'local-observation' as const }))
        : null
      return { status, capturedAt, stock, treasury, physicalStock }
    })
  }

  saveTreasury(
    input: PegolottiSaveTreasury,
    assertActive?: () => void,
    guard?: TreasuryBudgetGuard
  ): Promise<PegolottiCommercialModules> {
    return this.save(
      'treasury',
      input,
      assertActive,
      () =>
        normalizeTreasurySettings({
          treasury: { availableAmount: input.availableAmount, reserveAmount: input.reserveAmount }
        }).treasury,
      guard
    )
  }

  saveStorageZones(
    input: PegolottiSaveStorageZones,
    assertActive?: () => void
  ): Promise<PegolottiCommercialModules> {
    return this.save('stock', input, assertActive, (current) => {
      const { stock, valid, errors } = normalizeStockResourcesV25({
        ...current?.settings,
        zones: input.zones
      })
      if (!valid) {
        throw new Error(errors.join('\n'))
      }
      return {
        zones: stock.zones,
        offerFootprints: current?.settings.offerFootprints ?? [],
        productStorage: current?.settings.productStorage ?? []
      }
    })
  }

  private async save<K extends ModuleKey>(
    key: K,
    input: { expectedRevision: number; commandId: string },
    assertActive: (() => void) | undefined,
    update: (current: PegolottiCommercialSettings[K]) => ModuleRecord<K>['settings'],
    guard?: TreasuryBudgetGuard
  ): Promise<PegolottiCommercialModules> {
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(guard ? { ...input, expectedView: guard.expectedView } : input))
      .digest('hex')
    this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        assertActive?.()
        this.saveCommand(db, localRestaurantBinding, key, input, fingerprint, update, () => {
          if (guard) {
            assertPegolottiTreasuryView(guard, readCommercialSettings(db))
          }
        })
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
    return guard ? this.readTreasury(guard.profileId) : await this.read()
  }

  private saveCommand<K extends ModuleKey>(
    db: Database,
    binding: string,
    key: K,
    input: { expectedRevision: number; commandId: string },
    fingerprint: string,
    update: (current: PegolottiCommercialSettings[K]) => ModuleRecord<K>['settings'],
    assertView: () => void
  ): void {
    const alreadySaved = db
      .prepare(`SELECT fingerprint FROM restaurantCommercialCommands
        WHERE binding = ? AND module = ? AND id = ?`)
      .get(binding, key, input.commandId)
    if (alreadySaved) {
      if (alreadySaved.fingerprint !== fingerprint) {
        throw new Error('Cette commande a déjà enregistré des valeurs différentes.')
      }
      return
    }
    assertView()
    const current = savedSettings(db, binding, key)
    const revision = current?.revision ?? 0
    if (revision !== input.expectedRevision) {
      throw new Error('Ces valeurs ont changé. Recharge le module avant de les enregistrer.')
    }
    const value: PegolottiCommercialRecord<ModuleRecord<K>['settings']> = {
      revision: revision + 1,
      updatedAt: new Date().toISOString(),
      settings: update(current)
    }
    db.prepare(`INSERT INTO restaurantCommercialSettings(binding, module, revision, updatedAt, settings)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(binding, module) DO UPDATE SET
      revision = excluded.revision, updatedAt = excluded.updatedAt, settings = excluded.settings`).run(
      binding,
      key,
      value.revision,
      value.updatedAt,
      JSON.stringify(value.settings)
    )
    db.prepare(`INSERT INTO restaurantCommercialCommands(binding, module, id, fingerprint)
      VALUES (?, ?, ?, ?)`).run(binding, key, input.commandId, fingerprint)
  }
}
