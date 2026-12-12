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

/** The supplier's most recently updated dossier from another request, which a new request continues. */
export function readLatestConnectorWorkflowRecord(
  root: string,
  origin: string,
  excludedTaskId: string
): ConnectorWorkflowRecord | null {
  return withRegistryTable(connectorRegistryPath(root), connectorWorkflowsTable, null, (db) => {
    let latest: ConnectorWorkflowRecord | null = null
    for (const row of db
      .prepare(`SELECT taskId, record FROM ${connectorWorkflowsTable} WHERE origin=? AND taskId<>?`)
      .all(origin, excludedTaskId)) {
      const record =
        typeof row.taskId === 'string'
          ? parseConnectorWorkflowRecord(row.record, row.taskId, origin)
          : null
      if (record && (!latest || record.updatedAt > latest.updatedAt)) {
        latest = record
      }
    }
    return latest
  })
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
