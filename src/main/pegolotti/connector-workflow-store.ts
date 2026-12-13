import { mkdirSync } from 'node:fs'
import {
  connectorWorkflowRecordSchema,
  type ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorRegistryPath, withRegistryTable } from './connector-activation-schema'
import { connectorWorkflowSchema, connectorWorkflowsTable } from './connector-workflow-schema'
import { refreshConnectorWorkflowPlan } from './connector-workflow-plan'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'

function parseConnectorWorkflowRecord(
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
            ? parseConnectorWorkflowRecord(row.record, row.taskId, origin)
            : null
        return record ? [record] : []
      })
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
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return withPegolottiRequestDatabase(connectorRegistryPath(root), { timeout: 1000 }, (db) => {
    db.exec(connectorWorkflowSchema)
    if (expectedRevision === 0) {
      const saved = db
        .prepare(
          `INSERT OR IGNORE INTO ${connectorWorkflowsTable} (taskId,origin,revision,record) VALUES (?,?,?,?)`
        )
        .run(next.taskId, next.origin, next.revision, JSON.stringify(next))
      return saved.changes === 1 ? next : null
    }
    const saved = db
      .prepare(
        `UPDATE ${connectorWorkflowsTable} SET revision=?,record=? WHERE taskId=? AND origin=? AND revision=?`
      )
      .run(next.revision, JSON.stringify(next), next.taskId, next.origin, expectedRevision)
    return saved.changes === 1 ? next : null
  })
}
