import { mkdirSync } from 'node:fs'
import type Database from '../sqlite/sync-database'
import {
  connectorRecoveryBuildSchema,
  connectorWorkflowRecordSchema,
  type ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorRegistryPath, withRegistryTable } from './connector-activation-schema'
import { connectorRegistryTableExists } from './connector-registry-table'
import { connectorWorkflowSchema, connectorWorkflowsTable } from './connector-workflow-schema'
import { refreshConnectorWorkflowPlan } from './connector-workflow-plan'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'

// Kept out of the record, whose strict schema an older installed build would otherwise reject.
const recoveryBuildsTable = 'pegolottiConnectorRecoveryBuilds'
const recoveryBuildsSchema = `
  CREATE TABLE IF NOT EXISTS ${recoveryBuildsTable} (
    taskId TEXT NOT NULL, origin TEXT NOT NULL, revision INTEGER NOT NULL,
    build TEXT NOT NULL, PRIMARY KEY (taskId, origin)
  );
`

/** The marker applies only to the revision written with it, not to a later one an older build saved. */
function readRecoveryBuild(db: Database, record: ConnectorWorkflowRecord): string | undefined {
  if (!connectorRegistryTableExists(db, recoveryBuildsTable)) {
    return undefined
  }
  const row = db
    .prepare(`SELECT revision, build FROM ${recoveryBuildsTable} WHERE taskId=? AND origin=?`)
    .get(record.taskId, record.origin)
  const build = connectorRecoveryBuildSchema.safeParse(row?.build)
  return row?.revision === record.revision && build.success ? build.data : undefined
}

function parseConnectorWorkflowRecord(
  db: Database,
  raw: unknown,
  taskId: string,
  origin: string
): ConnectorWorkflowRecord | null {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    const parsed = connectorWorkflowRecordSchema.safeParse(JSON.parse(raw))
    if (!parsed.success || parsed.data.taskId !== taskId || parsed.data.origin !== origin) {
      return null
    }
    const build = parsed.data.recovery && readRecoveryBuild(db, parsed.data)
    if (build) {
      parsed.data.recovery!.build = build
    }
    refreshConnectorWorkflowPlan(parsed.data)
    return parsed.data
  } catch {
    return null
  }
}

export function readConnectorWorkflowRecord(
  root: string,
  taskId: string,
  origin: string
): ConnectorWorkflowRecord | null {
  return withRegistryTable(connectorRegistryPath(root), connectorWorkflowsTable, null, (db) =>
    parseConnectorWorkflowRecord(
      db,
      db
        .prepare(`SELECT record FROM ${connectorWorkflowsTable} WHERE taskId=? AND origin=?`)
        .get(taskId, origin)?.record,
      taskId,
      origin
    )
  )
}

export function readOriginConnectorWorkflowRecords(
  root: string,
  origin: string
): ConnectorWorkflowRecord[] {
  return withRegistryTable(connectorRegistryPath(root), connectorWorkflowsTable, [], (db) =>
    db
      .prepare(`SELECT taskId, record FROM ${connectorWorkflowsTable} WHERE origin=?`)
      .all(origin)
      .flatMap((row) => {
        const record =
          typeof row.taskId === 'string'
            ? parseConnectorWorkflowRecord(db, row.record, row.taskId, origin)
            : null
        return record ? [record] : []
      })
  )
}

/** The pause of each origin's latest dossier, read from storage whether or not this run saw it. */
export function readConnectorRecoveryPauses(
  root: string
): { origin: string; state: 'blocked' | 'waiting-user'; code: string }[] {
  return withRegistryTable(connectorRegistryPath(root), connectorWorkflowsTable, [], (db) =>
    db
      .prepare(
        `SELECT origin, json_extract(record, '$.recovery.state') AS state,
           json_extract(record, '$.recovery.code') AS code,
           MAX(json_extract(record, '$.updatedAt')) AS updatedAt
         FROM ${connectorWorkflowsTable} WHERE json_valid(record) GROUP BY origin`
      )
      .all()
      .flatMap(({ origin, state, code }) =>
        typeof origin === 'string' &&
        (state === 'blocked' || state === 'waiting-user') &&
        typeof code === 'string'
          ? [{ origin, state, code }]
          : []
      )
  )
}

/** Cart journals of the origin that no dossier holding a copy of them has verified. */
function openCartRecoveryIds(records: readonly ConnectorWorkflowRecord[]): Set<string> {
  const verified = new Set(
    records.flatMap((record) =>
      record.cartRecovery?.verifiedAt === undefined ? [] : [record.cartRecovery.id]
    )
  )
  return new Set(
    records.flatMap((record) =>
      record.cartRecovery && !verified.has(record.cartRecovery.id) ? [record.cartRecovery.id] : []
    )
  )
}

/** Whether any dossier of the supplier's portal still holds an unverified cart restoration. */
export function hasOpenConnectorCartRecovery(root: string, origin: string): boolean {
  return openCartRecoveryIds(readOriginConnectorWorkflowRecords(root, origin)).size > 0
}

/** For each portal, the latest dossier still holding a cart journal that no copy has verified. */
export function readOpenCartRecoveryWorkflows(root: string): ConnectorWorkflowRecord[] {
  const origins = withRegistryTable(
    connectorRegistryPath(root),
    connectorWorkflowsTable,
    [],
    (db) =>
      db
        .prepare(
          `SELECT DISTINCT origin FROM ${connectorWorkflowsTable}
         WHERE json_valid(record)
           AND json_extract(record, '$.cartRecovery.id') IS NOT NULL
           AND json_extract(record, '$.cartRecovery.verifiedAt') IS NULL`
        )
        .all()
        .flatMap((row) => (typeof row.origin === 'string' ? [row.origin] : []))
  )
  return origins.flatMap((origin) => {
    const records = readOriginConnectorWorkflowRecords(root, origin)
    const open = openCartRecoveryIds(records)
    const latest = records
      .filter((record) => record.cartRecovery && open.has(record.cartRecovery.id))
      .sort((left, right) => right.updatedAt - left.updatedAt)[0]
    return latest ? [latest] : []
  })
}

/**
 * The dossier a new request continues: the latest one holding an unverified cart restoration,
 * otherwise the supplier's most recently updated dossier.
 */
export function readLatestConnectorWorkflowRecord(
  root: string,
  origin: string,
  excludedTaskId: string
): ConnectorWorkflowRecord | null {
  const records = readOriginConnectorWorkflowRecords(root, origin)
  const open = openCartRecoveryIds(records)
  let latest: ConnectorWorkflowRecord | null = null
  const rank = (record: ConnectorWorkflowRecord) =>
    record.cartRecovery && open.has(record.cartRecovery.id) ? 1 : 0
  for (const record of records) {
    if (
      record.taskId !== excludedTaskId &&
      (!latest ||
        rank(record) > rank(latest) ||
        (rank(record) === rank(latest) && record.updatedAt > latest.updatedAt))
    ) {
      latest = record
    }
  }
  return latest
}

export function saveConnectorWorkflowRecord(
  root: string,
  record: ConnectorWorkflowRecord,
  expectedRevision: number
): ConnectorWorkflowRecord | null {
  const parsed = connectorWorkflowRecordSchema.parse(record)
  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    parsed.revision !== expectedRevision
  ) {
    return null
  }
  const next = { ...parsed, revision: expectedRevision + 1 }
  const build = next.recovery?.build
  const stored = structuredClone(next)
  delete stored.recovery?.build
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return withPegolottiRequestDatabase(connectorRegistryPath(root), { timeout: 1000 }, (db) => {
    db.exec(connectorWorkflowSchema)
    db.exec(recoveryBuildsSchema)
    const saved =
      expectedRevision === 0
        ? db
            .prepare(
              `INSERT OR IGNORE INTO ${connectorWorkflowsTable} (taskId,origin,revision,record) VALUES (?,?,?,?)`
            )
            .run(next.taskId, next.origin, next.revision, JSON.stringify(stored))
        : db
            .prepare(
              `UPDATE ${connectorWorkflowsTable} SET revision=?,record=? WHERE taskId=? AND origin=? AND revision=?`
            )
            .run(next.revision, JSON.stringify(stored), next.taskId, next.origin, expectedRevision)
    if (saved.changes !== 1) {
      return null
    }
    db.prepare(`DELETE FROM ${recoveryBuildsTable} WHERE taskId=? AND origin=?`).run(
      next.taskId,
      next.origin
    )
    if (build) {
      db.prepare(
        `INSERT INTO ${recoveryBuildsTable} (taskId,origin,revision,build) VALUES (?,?,?,?)`
      ).run(next.taskId, next.origin, next.revision, build)
    }
    return next
  })
}
