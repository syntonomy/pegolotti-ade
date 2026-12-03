import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  createPosRepository,
  createPosService,
  type PosDatabase,
  type PosStatement
} from '../../../vendor/pegolotti-gpt/pos/pos-runtime.mjs'
import { publishFileWithoutOverwrite } from '../filesystem/atomic-file-publication'
import {
  getOrcaProfileDirectory,
  getOrcaProfilesDirectory
} from '../orca-profiles/profile-storage-paths'
import type Database from '../sqlite/sync-database'

const applicationId = 0x50505342
const schemaVersion = 1
const maxPayloadBytes = 1_800_000
const migration = `CREATE TABLE pos_states (
  owner_id TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  updated_at TEXT NOT NULL
)`

export type PosSandboxScope = { profileId: string; userDataPath: string; assertAccess: () => void }
type PosSandboxOperation =
  | 'get_pos'
  | 'report'
  | 'export_csv'
  | 'pos_import'
  | 'pos_pay'
  | 'pos_void'
  | 'pos_refund'
  | 'pos_cash'
  | 'pos_close'
type SqlValue = string | number | null
type StoredRow = { payload: string; revision: number }

function incompatible(): never {
  throw new Error('Le stockage de la caisse sandbox est incompatible ou indisponible.')
}

function entry(path: string): ReturnType<typeof lstatSync> | undefined {
  return lstatSync(path, { throwIfNoEntry: false })
}

function verifyFile(path: string): boolean {
  const info = entry(path)
  if (info && (!info.isFile() || info.nlink !== 1)) {
    incompatible()
  }
  return Boolean(info)
}

function resolveDatabase(scope: PosSandboxScope, write: boolean): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(scope.profileId)) {
    incompatible()
  }
  const root = realpathSync(scope.userDataPath)
  const profile = getOrcaProfileDirectory(scope.profileId, root)
  const nativeDirectory = join(profile, 'pegolotti-ade')
  for (const directory of [getOrcaProfilesDirectory(root), profile, nativeDirectory]) {
    if (!entry(directory)) {
      if (!write) {
        return null
      }
      mkdirSync(directory, { mode: 0o700 })
    }
    if (!entry(directory)?.isDirectory()) {
      incompatible()
    }
  }
  const file = join(nativeDirectory, 'pos-sandbox.sqlite3')
  for (const suffix of ['-journal', '-wal', '-shm']) {
    verifyFile(`${file}${suffix}`)
  }
  if (verifyFile(file)) {
    return file
  }
  if (!write) {
    return null
  }

  const draft = join(dirname(file), `pos-sandbox-${randomUUID()}.sqlite3.tmp`)
  closeSync(openSync(draft, 'wx', 0o600))
  try {
    withPegolottiRequestDatabase(draft, { fileMustExist: true }, (db) => {
      db.exec(`PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion}`)
      db.exec(migration)
    })
    scope.assertAccess()
    publishFileWithoutOverwrite(draft, file)
  } finally {
    rmSync(draft, { force: true })
  }
  return verifyFile(file) ? file : incompatible()
}

function verifyPayload(payload: unknown, revision: unknown): asserts payload is string {
  if (typeof payload !== 'string' || Buffer.byteLength(payload, 'utf8') > maxPayloadBytes) {
    incompatible()
  }
  const data = JSON.parse(payload)
  const pos = data?.pos
  if (
    !Number.isSafeInteger(revision) ||
    data?.revision !== revision ||
    pos?.schema !== schemaVersion ||
    pos?.environment !== 'sandbox' ||
    pos?.currency !== 'EUR' ||
    pos?.timezone !== 'Europe/Paris' ||
    pos?.connection?.provider !== 'simulateur'
  ) {
    incompatible()
  }
}

function verifyDatabase(db: Database, owner: string): void {
  if (
    db.pragma('application_id', { simple: true }) !== applicationId ||
    db.pragma('user_version', { simple: true }) !== schemaVersion
  ) {
    incompatible()
  }
  const rows = db
    .prepare(`SELECT owner_id, revision,
      CASE WHEN length(CAST(payload AS BLOB)) <= ? THEN payload END AS payload
      FROM pos_states LIMIT 2`)
    .all(maxPayloadBytes)
  if (rows.length === 0) {
    return
  }
  if (rows.length !== 1 || rows[0].owner_id !== owner) {
    incompatible()
  }
  verifyPayload(rows[0].payload, rows[0].revision)
}

export function openPosSandboxStore(
  scope: PosSandboxScope
): (operation: PosSandboxOperation, input: unknown) => Promise<unknown> {
  const owner = createHash('sha256')
    .update(`pegolotti-pos-sandbox\0${scope.profileId}`)
    .digest('hex')

  function withDatabase<T>(write: boolean, access: (db: Database) => T): T | null {
    scope.assertAccess()
    const path = resolveDatabase(scope, write)
    if (!path) {
      return null
    }
    return withPegolottiRequestDatabase(
      path,
      { readonly: !write, fileMustExist: true, timeout: 1_000 },
      (db) => {
        try {
          db.exec('PRAGMA trusted_schema = OFF')
          if (write) {
            db.exec('BEGIN IMMEDIATE')
          }
          verifyDatabase(db, owner)
          scope.assertAccess()
          const result = access(db)
          if (write) {
            db.exec('COMMIT')
          }
          return result
        } finally {
          if (db.isTransaction) {
            db.exec('ROLLBACK')
          }
        }
      }
    )
  }

  class SandboxStatement implements PosStatement {
    constructor(
      private readonly sql: string,
      private readonly values: SqlValue[] = []
    ) {}

    bind(...values: SqlValue[]): PosStatement {
      return new SandboxStatement(this.sql, values)
    }

    async first(): Promise<StoredRow | null> {
      return withDatabase(false, (db) => {
        const row = db.prepare(this.sql).get(...this.values)
        return typeof row?.payload === 'string' && typeof row.revision === 'number'
          ? { payload: row.payload, revision: row.revision }
          : null
      })
    }

    apply(db: Database): { meta: { changes: number } } {
      return { meta: { changes: Number(db.prepare(this.sql).run(...this.values).changes) } }
    }
  }

  const database: PosDatabase = {
    prepare: (sql) => new SandboxStatement(sql),
    async batch(statements) {
      return (
        withDatabase(true, (db) => {
          const result = statements.map((statement) => {
            if (!(statement instanceof SandboxStatement)) {
              incompatible()
            }
            return statement.apply(db)
          })
          verifyDatabase(db, owner)
          return result
        }) ?? incompatible()
      )
    }
  }
  const service = createPosService({
    repository: createPosRepository(database),
    readMenu: async () => {
      throw new Error('Les données de vente de la carte restent à relier à cette simulation.')
    }
  })
  return async (operation, input) => {
    scope.assertAccess()
    const result = await service.execute(owner, operation, input, 'Simulation Pegolotti')
    scope.assertAccess()
    return result
  }
}
