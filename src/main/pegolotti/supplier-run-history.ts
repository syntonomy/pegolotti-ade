import { z } from 'zod'
import type {
  PegolottiSupplierAutomation,
  PegolottiSupplierId,
  PegolottiSupplierRun
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierIdentity } from './supplier-adapter'
import { readSupplierState } from './supplier-snapshot'

const runRow = z.object({
  id: z.string(),
  // A few builds stored restart collections as 'startup'; newer ones flag them in their own column.
  trigger: z.enum(['manual', 'scheduled', 'startup']),
  status: z.enum(['running', 'done', 'partial', 'failed', 'needs_login', 'interrupted']),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  priceCount: z.number().nullable(),
  priceChanges: z.number().nullable(),
  invoiceCount: z.number().nullable(),
  message: z.string().nullable(),
  documentsOnly: z.number().nullish(),
  startup: z.number().nullish()
})

function readRunRow(row: unknown, supplierId: PegolottiSupplierId): PegolottiSupplierRun {
  const { documentsOnly, startup, trigger, ...run } = runRow.parse(row)
  return {
    ...run,
    supplierId,
    trigger: trigger === 'startup' ? 'scheduled' : trigger,
    ...(documentsOnly ? { documentsOnly: true } : {}),
    ...(startup || trigger === 'startup' ? { startup: true } : {})
  }
}

const selectRuns = `
  SELECT id, trigger, status, startedAt, finishedAt, priceCount, priceChanges, invoiceCount, message,
    documentsOnly, startup
  FROM supplierRuns WHERE supplierId = ?
`

export function listSupplierRuns(
  db: Database,
  supplierId: PegolottiSupplierId,
  limit: number
): PegolottiSupplierRun[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Nombre de collectes demandé invalide.')
  }
  return db
    .prepare(`${selectRuns} ORDER BY startedAt DESC, rowid DESC LIMIT ?`)
    .all(supplierId, limit)
    .map((row) => readRunRow(row, supplierId))
}

export function readSupplierRun(
  db: Database,
  supplierId: PegolottiSupplierId,
  runId: string
): PegolottiSupplierRun | null {
  const row = db.prepare(`${selectRuns} AND id = ?`).get(supplierId, runId)
  return row ? readRunRow(row, supplierId) : null
}

export function readSupplierAutomationState(
  db: Database,
  identity: SupplierIdentity,
  limit: number
): PegolottiSupplierAutomation {
  db.exec('BEGIN')
  const row = db
    .prepare(
      'SELECT lastSyncedAt, nextRunAt, monitoring, status, error FROM suppliers WHERE id = ?'
    )
    .get(identity.id)
  const supplier = readSupplierState(identity, row)
  const runs = listSupplierRuns(db, identity.id, limit)
  db.exec('COMMIT')
  return { supplier, runs }
}

export function recoverInterruptedSupplierRuns(
  db: Database,
  suppliers: readonly PegolottiSupplierId[],
  active: ReadonlySet<PegolottiSupplierId>
): void {
  db.exec('BEGIN IMMEDIATE')
  const interrupted = db.prepare(`
    UPDATE suppliers SET status = 'failed', error = ? WHERE id = ? AND status = 'running'
  `)
  const interruptedRuns = db.prepare(`
    UPDATE supplierRuns SET status = 'interrupted', finishedAt = ?, message = ?
    WHERE supplierId = ? AND status = 'running'
  `)
  const message = 'La dernière synchronisation a été interrompue.'
  const finishedAt = new Date().toISOString()
  for (const id of suppliers) {
    if (!active.has(id)) {
      interrupted.run(message, id)
      interruptedRuns.run(finishedAt, message, id)
    }
  }
  db.exec('COMMIT')
}

export function supplierRunHistoryReader(
  withDatabase: <T>(operation: (db: Database) => T) => T,
  supplierIds: () => readonly PegolottiSupplierId[]
) {
  return {
    runHistory: (supplierId: PegolottiSupplierId, limit: number) =>
      withDatabase((db) => listSupplierRuns(db, supplierId, limit)),
    run: (supplierId: PegolottiSupplierId, runId: string) =>
      withDatabase((db) => readSupplierRun(db, supplierId, runId)),
    readSupplierAutomation: (identity: SupplierIdentity, limit: number) =>
      withDatabase((db) => readSupplierAutomationState(db, identity, limit)),
    recoverInterrupted: (active: ReadonlySet<PegolottiSupplierId>): void =>
      withDatabase((db) => recoverInterruptedSupplierRuns(db, supplierIds(), active))
  }
}
