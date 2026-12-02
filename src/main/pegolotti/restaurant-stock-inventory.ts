import { createHash } from 'node:crypto'
import * as z from 'zod'
import {
  stockDelta,
  stockMeasure
} from '../../../vendor/pegolotti-gpt/commercial/product-stock.mjs'
import type Database from '../sqlite/sync-database'
import { readRestaurantStockBalances } from './restaurant-stock-balance'
import { restaurantStockEventColumns as eventColumns } from './restaurant-stock-register-schema'

const identity = z.object({
  id: z.string(),
  name: z.string(),
  unit: z.enum(['kg', 'l', 'piece']),
  createdAt: z.string()
})

const microsPerUnit = 1_000_000
const clockToleranceMs = 120_000
const eventKind = z.enum(['inventory', 'receipt', 'consumption', 'loss', 'correction'])

export const restaurantInventoryInput = z.strictObject({
  productId: z.string().min(1).max(240),
  identity: z.hash('sha256'),
  expectedRevision: z.int().nonnegative(),
  commandId: z.uuid(),
  kind: eventKind.default('inventory'),
  quantity: z.number().min(-1_000_000).max(1_000_000),
  unit: z.enum(['kg', 'g', 'l', 'ml', 'piece']),
  correctsEventId: z.uuid().nullable().optional(),
  occurredAt: z.iso.datetime({ offset: true }),
  confirmedByUser: z.literal(true),
  attestation: z.string().trim().min(2).max(500)
})

type InventoryInput = z.input<typeof restaurantInventoryInput>

const eventReceipt = z.object({
  commandId: z.uuid(),
  revision: z.int().positive(),
  quantityMicros: z.int().nonnegative(),
  deltaMicros: z.int(),
  kind: eventKind,
  correctsEventId: z.uuid().nullable(),
  occurredAt: z.iso.datetime(),
  recordedAt: z.iso.datetime(),
  attestation: z.string()
})

function productIdentity(product: z.infer<typeof identity>): string {
  return createHash('sha256')
    .update(JSON.stringify([product.id, product.unit, product.createdAt]))
    .digest('hex')
}

function getProduct(db: Database, id: string) {
  const query = db.prepare('SELECT * FROM restaurantProducts WHERE id = ?')
  const existing = query.get(id)
  const row = typeof existing?.mergedInto === 'string' ? query.get(existing.mergedInto) : existing
  const product = identity.safeParse(row)
  if (!product.success) {
    throw new Error('Cet article est indisponible dans Mon magasin.')
  }
  return {
    ...product.data,
    hash: productIdentity(product.data)
  }
}

function getInventoryRevision(db: Database, productId: string, hash: string): number {
  const row = db
    .prepare(`SELECT MAX(revision) AS revision FROM restaurantStockEvents
    WHERE productId = ? AND identity = ?`)
    .get(productId, hash)
  return z
    .int()
    .nonnegative()
    .parse(row?.revision ?? 0)
}

function observationView(row: z.infer<typeof eventReceipt>) {
  return {
    commandId: row.commandId,
    revision: row.revision,
    quantity: (row.kind === 'correction' ? row.deltaMicros : row.quantityMicros) / microsPerUnit,
    occurredAt: row.occurredAt,
    recordedAt: row.recordedAt,
    kind: row.kind,
    attestation: row.attestation,
    correctsEventId: row.correctsEventId
  }
}

export function readRestaurantInventory(db: Database, requestedId: string, before?: number) {
  const product = getProduct(db, requestedId)
  const productId = product.id
  const balance = readRestaurantStockBalances(db, productId).find(
    ({ identity }) => identity === product.hash
  )
  const anchor = balance?.inventoryRevision
  const row =
    anchor === null || anchor === undefined
      ? undefined
      : db
          .prepare(`SELECT ${eventColumns} FROM restaurantStockEvents
      WHERE productId = ? AND identity = ? AND revision = ?`)
          .get(productId, product.hash, anchor)
  const rows = db
    .prepare(`SELECT ${eventColumns} FROM restaurantStockEvents
    WHERE productId = ? AND identity = ? ${before === undefined ? '' : 'AND revision < ?'}
    ORDER BY revision DESC LIMIT 51`)
    .all(productId, product.hash, ...(before === undefined ? [] : [before]))
  const events = z.array(eventReceipt).parse(rows.slice(0, 50)).map(observationView)
  return {
    productId,
    name: product.name,
    unit: product.unit,
    identity: product.hash,
    revision: balance?.revision ?? 0,
    observation: row ? observationView(eventReceipt.parse(row)) : null,
    balance: {
      quantity: balance?.quantity ?? null,
      status: balance?.status ?? ('no_inventory' as const),
      consumed: balance?.consumed ?? null,
      lost: balance?.lost ?? null
    },
    events,
    nextBefore: rows.length > 50 ? (events.at(-1)?.revision ?? null) : null
  }
}

export function readObservedRestaurantStock(db: Database) {
  return readRestaurantStockBalances(db).flatMap((row) =>
    row.identity === productIdentity({ ...row, id: row.productId })
      ? [
          {
            productId: row.productId,
            name: row.name,
            unit: row.unit,
            quantity: row.quantity,
            revision: row.revision,
            observedAt: row.lastMovementAt,
            status: row.status,
            identityStatus: 'linked' as const
          }
        ]
      : []
  )
}

export function recordRestaurantInventory(db: Database, raw: InventoryInput, now = new Date()) {
  const input = restaurantInventoryInput.parse(raw)
  const occurredAt = new Date(input.occurredAt).toISOString()
  const measure = stockMeasure(input.quantity, input.unit)
  if (Date.parse(occurredAt) > now.getTime() + clockToleranceMs) {
    throw new Error('La date du constat doit être passée ou actuelle.')
  }
  const { kind } = input
  const correctsEventId = input.correctsEventId ?? null
  if ((kind === 'correction') !== (correctsEventId !== null)) {
    throw new Error('Une correction doit désigner le mouvement qu’elle corrige.')
  }
  if (
    !measure ||
    (kind === 'inventory'
      ? measure.micros < 0
      : kind === 'correction'
        ? measure.micros === 0
        : measure.micros <= 0)
  ) {
    throw new Error('Vérifie la quantité dans l’unité physique du produit.')
  }
  const quantityMicros = Math.abs(measure.micros)
  const deltaMicros = stockDelta(kind, measure.micros)
  db.exec('BEGIN IMMEDIATE')
  try {
    const product = getProduct(db, input.productId)
    if (
      product.id !== input.productId ||
      product.hash !== input.identity ||
      product.unit !== measure.unit
    ) {
      throw new Error('L’identité ou l’unité de cet article a changé. Recharge sa fiche.')
    }
    const existing = db
      .prepare(`SELECT productId, identity, ${eventColumns}
      FROM restaurantStockEvents WHERE commandId = ?`)
      .get(input.commandId)
    if (existing) {
      const event = eventReceipt.parse(existing)
      if (
        existing.productId !== input.productId ||
        existing.identity !== input.identity ||
        existing.attestation !== input.attestation ||
        event.revision !== input.expectedRevision + 1 ||
        event.quantityMicros !== quantityMicros ||
        event.deltaMicros !== deltaMicros ||
        event.occurredAt !== occurredAt ||
        event.kind !== kind ||
        event.correctsEventId !== correctsEventId
      ) {
        throw new Error('Cette commande a déjà enregistré un autre constat.')
      }
      db.exec('COMMIT')
      return observationView(event)
    }
    if (getInventoryRevision(db, input.productId, product.hash) !== input.expectedRevision) {
      throw new Error('Un autre constat a été enregistré. Recharge le stock avant de confirmer.')
    }
    if (correctsEventId) {
      const original = db
        .prepare(`SELECT kind, deltaMicros, occurredAt FROM restaurantStockEvents
        WHERE commandId = ? AND productId = ? AND identity = ?`)
        .get(correctsEventId, input.productId, product.hash)
      if (
        !original ||
        original.kind === 'inventory' ||
        original.kind === 'correction' ||
        original.occurredAt !== occurredAt
      ) {
        throw new Error('Corrige une réception, une consommation ou une perte à sa date d’origine.')
      }
      const adjustments = db
        .prepare(`SELECT COALESCE(SUM(deltaMicros), 0) AS total
        FROM restaurantStockEvents WHERE correctsEventId = ?`)
        .get(correctsEventId)
      const corrected = Number(original.deltaMicros) + Number(adjustments?.total) + deltaMicros
      if (
        !Number.isSafeInteger(corrected) ||
        (original.kind === 'receipt' ? corrected < 0 : corrected > 0)
      ) {
        throw new Error('Une correction ne peut pas inverser le mouvement d’origine.')
      }
    }
    const event = {
      commandId: input.commandId,
      revision: input.expectedRevision + 1,
      quantityMicros,
      deltaMicros,
      kind,
      correctsEventId,
      occurredAt,
      recordedAt: now.toISOString(),
      attestation: input.attestation
    }
    if (kind === 'inventory') {
      db.prepare(`INSERT INTO restaurantInventoryObservations
        (commandId, productId, identity, revision, quantityMicros, occurredAt, recordedAt, attestation)
        VALUES (?, ?, ?, COALESCE((SELECT MAX(revision) FROM restaurantInventoryObservations
          WHERE productId = ? AND identity = ?), 0) + 1, ?, ?, ?, ?)`).run(
        event.commandId,
        input.productId,
        product.hash,
        input.productId,
        product.hash,
        event.quantityMicros,
        event.occurredAt,
        event.recordedAt,
        event.attestation
      )
    } else {
      db.prepare(`INSERT INTO restaurantStockEvents (${eventColumns}, productId, identity)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        event.commandId,
        event.revision,
        event.quantityMicros,
        event.deltaMicros,
        event.kind,
        event.correctsEventId,
        event.occurredAt,
        event.recordedAt,
        event.attestation,
        input.productId,
        product.hash
      )
    }
    db.exec('COMMIT')
    return observationView(event)
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
