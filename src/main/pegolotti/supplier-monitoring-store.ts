import type Database from '../sqlite/sync-database'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import { readSupplierId } from './supplier-snapshot'

export class SupplierMonitoringStore {
  constructor(
    private readonly withDatabase: <T>(operation: (db: Database) => T) => T,
    private readonly supplierIds: () => readonly PegolottiSupplierId[]
  ) {}

  setMonitoring(id: PegolottiSupplierId, enabled: boolean, nextRunAt: string): void {
    const monitoring = enabled ? 1 : 0
    this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE suppliers SET monitoring = ?, nextRunAt =
        CASE WHEN ? THEN COALESCE(nextRunAt, ?) ELSE NULL END WHERE id = ?
    `)
        .run(monitoring, monitoring, nextRunAt, id)
    )
  }

  usesNativeScheduler(id: PegolottiSupplierId): boolean {
    const query = 'SELECT 1 FROM supplierSchedulerMigrations WHERE supplierId = ?'
    return this.withDatabase((db) => Boolean(db.prepare(query).get(id)))
  }

  usesDailyScheduleCadence(id: PegolottiSupplierId): boolean {
    const query =
      'SELECT 1 FROM supplierSchedulerMigrations WHERE supplierId = ? AND dailyCadence = 1'
    return this.withDatabase((db) => Boolean(db.prepare(query).get(id)))
  }

  markNativeScheduler(id: PegolottiSupplierId): void {
    this.withDatabase((db) =>
      db
        .prepare(`
        INSERT INTO supplierSchedulerMigrations (supplierId, dailyCadence) VALUES (?, 1)
        ON CONFLICT(supplierId) DO UPDATE SET dailyCadence = 1
      `)
        .run(id)
    )
  }

  resumeMonitoring(id: PegolottiSupplierId, nextRunAt: string): void {
    this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE suppliers SET nextRunAt = ? WHERE id = ? AND monitoring = 1 AND nextRunAt IS NULL
    `)
        .run(nextRunAt, id)
    )
  }

  scheduled(): { id: PegolottiSupplierId; nextRunAt: string }[] {
    return this.withDatabase((db) =>
      db
        .prepare(`
      SELECT id, nextRunAt FROM suppliers WHERE monitoring = 1 AND status <> 'running'
        AND nextRunAt IS NOT NULL AND id IN (${this.supplierIds()
          .map(() => '?')
          .join(', ')}) ORDER BY nextRunAt
    `)
        .all(...this.supplierIds())
        .map(({ id, nextRunAt }) => ({
          id: readSupplierId(id, this.supplierIds()),
          nextRunAt: String(nextRunAt)
        }))
    )
  }
}
