import { createHash, randomUUID } from 'node:crypto'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type {
  PegolottiBasketReceipt,
  PegolottiBasketReceiptRead,
  PegolottiBasketReceiptResult
} from '../../shared/pegolotti-basket-receipt'
import type Database from '../sqlite/sync-database'

type WithDatabase = <T>(work: (db: Database) => T) => T
type ReceiptInput = {
  draftRevision: string
  commercialRevision: string
  result: PegolottiBasketResult
}

export function initializePegolottiBasketReceipts(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantBasketReceipt (
    receiptId TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE,
    calculatedAt TEXT NOT NULL,
    document TEXT NOT NULL CHECK(json_valid(document))
  )`)
}

function withoutCartPlan(result: PegolottiBasketResult): PegolottiBasketReceiptResult {
  if ('cartPlanId' in result) {
    const { cartPlanId: _cartPlanId, ...quote } = result
    return quote
  }
  return result
}

export class PegolottiBasketReceiptStore {
  constructor(private readonly withDatabase: WithDatabase) {}

  record({ result, ...link }: ReceiptInput): PegolottiBasketReceipt {
    const document = { ...link, result: withoutCartPlan(result) }
    const content = JSON.stringify(document)
    const fingerprint = createHash('sha256').update(content).digest('hex')
    return this.withDatabase((db) => {
      db.prepare(`INSERT INTO restaurantBasketReceipt VALUES (?, ?, ?, ?)
        ON CONFLICT(fingerprint) DO NOTHING`).run(
        randomUUID(),
        fingerprint,
        new Date().toISOString(),
        content
      )
      const row = db
        .prepare(`SELECT receiptId, calculatedAt FROM restaurantBasketReceipt
        WHERE fingerprint=?`)
        .get(fingerprint)
      if (typeof row?.receiptId !== 'string' || typeof row.calculatedAt !== 'string') {
        throw new Error('Le résultat de la préparation est indisponible.')
      }
      return { receiptId: row.receiptId, calculatedAt: row.calculatedAt, ...document }
    })
  }

  find(receiptId: string): PegolottiBasketReceipt | null {
    return this.withDatabase((db) => {
      const row = db
        .prepare(`SELECT calculatedAt, document FROM restaurantBasketReceipt
        WHERE receiptId=?`)
        .get(receiptId)
      if (typeof row?.calculatedAt !== 'string' || typeof row.document !== 'string') {
        return null
      }
      const document = JSON.parse(row.document) as Omit<
        PegolottiBasketReceipt,
        'receiptId' | 'calculatedAt'
      >
      return { receiptId, calculatedAt: row.calculatedAt, ...document }
    })
  }

  latestTreasuryReceiptId(draftRevision: string): string | undefined {
    return this.withDatabase((db) => {
      const row = db
        .prepare(`
        SELECT receiptId FROM restaurantBasketReceipt
        WHERE json_extract(document, '$.draftRevision') = ?
          AND json_type(document, '$.result.treasuryProjection') = 'object'
        ORDER BY calculatedAt DESC, rowid DESC LIMIT 1
      `)
        .get(draftRevision)
      return typeof row?.receiptId === 'string' ? row.receiptId : undefined
    })
  }

  read(receiptId: string, currentDraftRevision: string): PegolottiBasketReceiptRead {
    const receipt = this.find(receiptId)
    if (!receipt) {
      return { status: 'unavailable' }
    }
    return receipt.draftRevision === currentDraftRevision
      ? { status: 'matched', receipt }
      : { status: 'draft-changed' }
  }
}
