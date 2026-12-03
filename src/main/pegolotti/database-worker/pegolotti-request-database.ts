import Database from '../../sqlite/sync-database'
import { currentPegolottiDatabaseRequest } from './pegolotti-database-request'

class PegolottiRequestDatabase extends Database {
  private readonly savepoints: { name: string; transaction: boolean }[] = []
  private sequence = 0

  constructor(
    path: ConstructorParameters<typeof Database>[0],
    options: ConstructorParameters<typeof Database>[1],
    private readonly assertCommit: () => void
  ) {
    super(path, options)
    try {
      super.exec(options?.readonly ? 'BEGIN' : 'BEGIN IMMEDIATE')
    } catch (error) {
      super.close()
      throw error
    }
  }

  // Business cleanup must never roll back the request’s guarded outer transaction.
  override get isTransaction(): boolean {
    return this.savepoints.length > 0
  }

  override exec(sql: string): void {
    if (
      /^\s*BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?\s*;?\s*$/i.test(sql)
    ) {
      const name = `pegolotti_request_${++this.sequence}`
      super.exec(`SAVEPOINT ${name}`)
      this.savepoints.push({ name, transaction: true })
      return
    }
    if (/^\s*(?:COMMIT|END)(?:\s+TRANSACTION)?\s*;?\s*$/i.test(sql)) {
      this.endTransaction(false)
      return
    }
    if (/^\s*ROLLBACK(?:\s+TRANSACTION)?\s*;?\s*$/i.test(sql)) {
      this.endTransaction(true)
      return
    }
    super.exec(sql)
    const savepoint = /^\s*SAVEPOINT\s+(\w+)\s*;?\s*$/i.exec(sql)
    if (savepoint) {
      this.savepoints.push({ name: savepoint[1], transaction: false })
      return
    }
    const release = /(?:^|;)\s*RELEASE(?:\s+SAVEPOINT)?\s+(\w+)\s*;?\s*$/i.exec(sql)
    if (release) {
      const index = this.savepoints.findLastIndex(({ name }) => name === release[1])
      if (index !== -1) {
        this.savepoints.splice(index)
      }
    }
  }

  private endTransaction(rollback: boolean): void {
    let index = this.savepoints.findLastIndex(({ transaction }) => transaction)
    if (index < 0 && this.savepoints.length > 0) {
      index = 0
    }
    const savepoint = this.savepoints[index]
    if (!savepoint) {
      throw new Error('No Pegolotti business transaction is active')
    }
    if (rollback) {
      super.exec(`ROLLBACK TO ${savepoint.name}`)
    }
    super.exec(`RELEASE ${savepoint.name}`)
    this.savepoints.splice(index)
  }

  commitRequest(): void {
    if (this.savepoints.length > 0) {
      throw new Error('The Pegolotti operation left its transaction open')
    }
    this.assertCommit()
    super.exec('COMMIT')
  }
}

export function withPegolottiRequestDatabase<T>(
  path: ConstructorParameters<typeof Database>[0],
  options: ConstructorParameters<typeof Database>[1],
  operation: (database: Database) => T
): T {
  const authority = currentPegolottiDatabaseRequest()
  authority?.assertCurrent()
  const database = authority
    ? new PegolottiRequestDatabase(path, options, authority.assertCommit)
    : new Database(path, options)
  try {
    const result = operation(database)
    if (
      result &&
      (typeof result === 'object' || typeof result === 'function') &&
      'then' in result
    ) {
      throw new Error('A Pegolotti SQLite connection cannot outlive its synchronous operation')
    }
    if (database instanceof PegolottiRequestDatabase) {
      database.commitRequest()
    }
    return result
  } finally {
    database.close()
  }
}
