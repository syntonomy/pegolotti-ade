import {
  pegolottiMetroInvoiceBackfillSchema,
  type PegolottiMetroInvoiceBackfill
} from '../../shared/pegolotti-metro-invoice-backfill'
import type Database from '../sqlite/sync-database'

export class MetroInvoiceBackfillStore {
  constructor(private readonly withDatabase: <T>(operation: (db: Database) => T) => T) {}

  static initialize(db: Database): void {
    db.exec(`
    CREATE TABLE IF NOT EXISTS metroInvoiceBackfill (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      jobId TEXT NOT NULL,
      value TEXT NOT NULL
    );
    `)
  }

  boundAccount(): string | null {
    return this.withDatabase((db) => {
      const row = db
        .prepare("SELECT accountKey FROM supplierAccounts WHERE supplierId = 'metro'")
        .get()
      return typeof row?.accountKey === 'string' ? row.accountKey : null
    })
  }

  read(): PegolottiMetroInvoiceBackfill | null {
    const row = this.withDatabase((db) =>
      db.prepare('SELECT value FROM metroInvoiceBackfill WHERE singleton = 1').get()
    )
    return typeof row?.value === 'string'
      ? pegolottiMetroInvoiceBackfillSchema.parse(JSON.parse(row.value))
      : null
  }

  start(value: PegolottiMetroInvoiceBackfill): void {
    this.withDatabase((db) =>
      db
        .prepare(`INSERT INTO metroInvoiceBackfill VALUES (1, ?, ?)
        ON CONFLICT (singleton) DO UPDATE SET jobId = excluded.jobId, value = excluded.value`)
        .run(value.jobId, JSON.stringify(value))
    )
  }

  update(value: PegolottiMetroInvoiceBackfill): boolean {
    return this.withDatabase((db) =>
      Boolean(
        db
          .prepare('UPDATE metroInvoiceBackfill SET value = ? WHERE singleton = 1 AND jobId = ?')
          .run(JSON.stringify(value), value.jobId).changes
      )
    )
  }
}
