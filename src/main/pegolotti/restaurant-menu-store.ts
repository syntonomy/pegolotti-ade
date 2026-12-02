import { randomUUID } from 'node:crypto'
import type Database from '../sqlite/sync-database'
import {
  PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES,
  type PegolottiRestaurantMenu
} from '../../shared/pegolotti-restaurant-menu'
import { loadRestaurantMenuHtml, parseRestaurantMenuHtml } from './restaurant-menu-public'
import { restaurantMenuSource } from './restaurant-menu-source'

const importLifetimeMs = 60 * 60 * 1000

export type RestaurantMenuStoredResult = { menu: PegolottiRestaurantMenu; kept?: true }
type RestaurantMenuImportOwner = { botId: string; sessionId: string }

export function initializeRestaurantMenu(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantMenus (
    url TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, capturedAt TEXT NOT NULL, document TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS restaurantMenuImports (
    url TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, botId TEXT NOT NULL, expiresAt INTEGER NOT NULL,
    sessionId TEXT
  )`)
  if (
    !db
      .prepare('PRAGMA table_info(restaurantMenuImports)')
      .all()
      .some(({ name }) => name === 'sessionId')
  ) {
    db.exec('ALTER TABLE restaurantMenuImports ADD COLUMN sessionId TEXT')
  }
}

function menuDocument(document: unknown): PegolottiRestaurantMenu {
  return JSON.parse(String(document)) as PegolottiRestaurantMenu
}

function observedOptionCount(menu: PegolottiRestaurantMenu): number {
  return menu.categories.reduce(
    (count, category) =>
      count + category.items.reduce((n, item) => n + item.optionGroups.length, 0),
    0
  )
}

export function countRestaurantMenuItems(menu: PegolottiRestaurantMenu): number {
  return new Set(menu.categories.flatMap(({ items }) => items.map(({ id }) => id))).size
}

function menuTransaction<T>(db: Database, write: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = write()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function writeMenu(
  db: Database,
  menu: PegolottiRestaurantMenu,
  retainExisting: boolean
): RestaurantMenuStoredResult {
  const previous = db.prepare('SELECT document FROM restaurantMenus WHERE url = ?').get(menu.url)
  if (previous) {
    const current = menuDocument(previous.document)
    const lessComplete =
      menu.coverage === 'partial' &&
      (current.coverage === 'extracted' ||
        countRestaurantMenuItems(current) > countRestaurantMenuItems(menu) ||
        observedOptionCount(current) > observedOptionCount(menu))
    if (lessComplete) {
      if (retainExisting) {
        return { menu: current, kept: true }
      }
      throw new Error(
        'Cet aperçu est moins complet que la carte enregistrée. Demande à l’Agent Recettes de reprendre la lecture.'
      )
    }
    if (retainExisting && current.capturedAt > menu.capturedAt) {
      return { menu: current, kept: true }
    }
    if (current.id === menu.id) {
      return { menu: current }
    }
  }
  db.prepare(`INSERT INTO restaurantMenus(url, id, capturedAt, document) VALUES (?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET id = excluded.id, capturedAt = excluded.capturedAt,
      document = excluded.document`).run(menu.url, menu.id, menu.capturedAt, JSON.stringify(menu))
  return { menu }
}

export class RestaurantMenuStore {
  private readonly proposals = new Map<string, PegolottiRestaurantMenu>()

  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  list(): PegolottiRestaurantMenu[] {
    return this.withDatabase((db) =>
      db
        .prepare('SELECT document FROM restaurantMenus ORDER BY capturedAt DESC')
        .all()
        .map(({ document }) => menuDocument(document))
    )
  }

  stage(menu: PegolottiRestaurantMenu): PegolottiRestaurantMenu {
    if (Buffer.byteLength(JSON.stringify(menu), 'utf8') > PEGOLOTTI_RESTAURANT_MENU_MAX_BYTES) {
      throw new Error('Cette carte dépasse la taille maximale d’un import.')
    }
    this.proposals.delete(menu.id)
    if (this.proposals.size >= 6) {
      const oldest = this.proposals.keys().next()
      if (!oldest.done) {
        this.proposals.delete(oldest.value)
      }
    }
    this.proposals.set(menu.id, menu)
    return menu
  }

  async preview(url: string, assertCurrent: () => void): Promise<PegolottiRestaurantMenu> {
    const source = restaurantMenuSource(url)
    const html = await loadRestaurantMenuHtml(source)
    assertCurrent()
    return this.stage(parseRestaurantMenuHtml(source, html))
  }

  save(id: string, assertCurrent: () => void): PegolottiRestaurantMenu {
    return this.saveProposal(id, assertCurrent, false).menu
  }

  saveImport(id: string, assertCurrent: () => void): RestaurantMenuStoredResult {
    return this.saveProposal(id, assertCurrent, true)
  }

  beginAgentImport(
    url: string,
    { botId, sessionId }: RestaurantMenuImportOwner,
    assertCurrent: () => void
  ): string {
    return this.withDatabase((db) =>
      menuTransaction(db, () => {
        assertCurrent()
        const id = randomUUID()
        const now = Date.now()
        db.prepare('DELETE FROM restaurantMenuImports WHERE expiresAt <= ?').run(now)
        db.prepare(`INSERT INTO restaurantMenuImports(url, id, botId, expiresAt, sessionId) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(url) DO UPDATE SET id = excluded.id, botId = excluded.botId,
            expiresAt = excluded.expiresAt, sessionId = excluded.sessionId`).run(
          url,
          id,
          botId,
          now + importLifetimeMs,
          sessionId
        )
        return id
      })
    )
  }

  cancelAgentImport(id: string): void {
    this.withDatabase((db) => {
      db.prepare('DELETE FROM restaurantMenuImports WHERE id = ?').run(id)
    })
  }

  pendingAgentImport(
    url: string,
    { botId, sessionId }: RestaurantMenuImportOwner
  ): string | undefined {
    return this.withDatabase((db) => {
      const pending = db
        .prepare(
          'SELECT id FROM restaurantMenuImports WHERE url = ? AND botId = ? AND sessionId = ? AND expiresAt > ?'
        )
        .get(url, botId, sessionId, Date.now())
      return pending ? String(pending.id) : undefined
    })
  }

  completeAgentImport(
    id: string,
    authorizationId: string,
    assertCurrent: () => void
  ): RestaurantMenuStoredResult | null {
    const menu = this.proposals.get(id)
    if (!menu) {
      return null
    }
    const result = this.withDatabase((db) =>
      menuTransaction(db, () => {
        assertCurrent()
        const pending = db
          .prepare(
            'SELECT id FROM restaurantMenuImports WHERE url = ? AND id = ? AND sessionId IS NOT NULL AND expiresAt > ?'
          )
          .get(menu.url, authorizationId, Date.now())
        if (!pending) {
          return null
        }
        const saved = writeMenu(db, menu, true)
        db.prepare('DELETE FROM restaurantMenuImports WHERE url = ?').run(menu.url)
        return saved
      })
    )
    if (result) {
      this.proposals.delete(id)
    }
    return result
  }

  private saveProposal(
    id: string,
    assertCurrent: () => void,
    retainExisting: boolean
  ): RestaurantMenuStoredResult {
    const result = this.withDatabase((db) =>
      menuTransaction(db, () => {
        assertCurrent()
        const saved = db.prepare('SELECT document FROM restaurantMenus WHERE id = ?').get(id)
        const proposal = this.proposals.get(id)
        if (!proposal && !saved) {
          throw new Error('Cet aperçu est expiré. Relance la lecture de la carte.')
        }
        const result = proposal
          ? writeMenu(db, proposal, retainExisting)
          : { menu: menuDocument(saved?.document) }
        db.prepare('DELETE FROM restaurantMenuImports WHERE url = ?').run(result.menu.url)
        return result
      })
    )
    this.proposals.delete(id)
    return result
  }
}
