import type { PegolottiActiveConnectorVersion } from '../../shared/pegolotti-connector-lifecycle'
import type Database from '../sqlite/sync-database'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import {
  connectorManifestId,
  readStoredConnectorManifest,
  type ActiveConnectorDelivery
} from './connector-activation-record'
import { connectorActivationSchema } from './connector-activation-schema'
import { preservesConnectorRepairContract } from './connector-candidate-manifest'
import type { SupplierAdapter } from './supplier-adapter'

export function archiveConnectorDelivery(
  db: Database,
  origin: string,
  expected: PegolottiActiveConnectorVersion,
  enabledAutomationIds: readonly string[]
): boolean {
  db.exec(connectorActivationSchema)
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = db
      .prepare(`
      UPDATE pegolottiConnectorDeliveries SET status = 'archived'
      WHERE origin = ? AND dispatchId = ? AND commitHash = ? AND status = 'activated'
        AND json_extract(manifest, '$.version') IN (1, 2, 4)
        AND (SELECT COUNT(*) FROM pegolottiConnectorDeliveries
          WHERE origin = ? AND status = 'archived') = ?
    `)
      .run(origin, expected.dispatchId, expected.commit, origin, expected.revision)
    if (Number(result.changes) !== 1) {
      return false
    }
    db.prepare(`
      INSERT INTO pegolottiConnectorSchedulePauses (origin, dispatchId, enabledAutomationIds)
      VALUES (?, ?, ?)
      ON CONFLICT(origin) DO UPDATE SET dispatchId = excluded.dispatchId,
        enabledAutomationIds = excluded.enabledAutomationIds
    `).run(origin, expected.dispatchId, JSON.stringify(enabledAutomationIds))
    db.exec('COMMIT')
    return true
  } finally {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
  }
}

export function archivedConnectorIdentities(db: Database) {
  return db
    .prepare(`
    SELECT archived.origin, archived.manifest FROM pegolottiConnectorDeliveries AS archived
    WHERE archived.status = 'archived'
      AND archived.rowid = (SELECT MAX(newest.rowid) FROM pegolottiConnectorDeliveries AS newest
        WHERE newest.origin = archived.origin AND newest.status = 'archived')
      AND NOT EXISTS (SELECT 1 FROM pegolottiConnectorDeliveries AS active
        WHERE active.origin = archived.origin AND active.status = 'activated')
    ORDER BY archived.origin
  `)
    .all()
    .flatMap(({ origin, manifest: raw }) => {
      const manifest = readStoredConnectorManifest(raw)
      const archived = manifest && manifest.origin === origin && archivedConnectorIdentity(manifest)
      return archived ? [archived] : []
    })
}

export function archivedConnectorIdentity(manifest: ConnectorDeliveryManifest) {
  const { origin } = manifest
  const id = connectorManifestId(manifest)
  const orderSource = manifest.version === 4 ? 'portal' : manifest.orderSource
  const invoiceImport =
    manifest.version === 4
      ? 'manual'
      : manifest.version === 1
        ? (manifest.invoiceImport?.mode ?? 'portal')
        : 'portal'
  const adapter: SupplierAdapter = {
    id,
    name: manifest.name,
    description: 'Historique du fournisseur',
    connectorArchived: true,
    invoiceImport,
    orderSource,
    orderHistory: orderSource === 'portal'
  }
  return { id, origin, adapter }
}

export function readPreviousConnectorDelivery(db: Database, active: ActiveConnectorDelivery) {
  const rows = db
    .prepare(`
    SELECT dispatchId, taskId, commitHash, manifest FROM pegolottiConnectorDeliveries
    WHERE status = 'archived' AND origin = ? AND commitHash <> ?
    ORDER BY rowid DESC
  `)
    .iterate(active.manifest.origin, active.commit)
  for (const { dispatchId, taskId, commitHash, manifest: raw } of rows) {
    const manifest = readStoredConnectorManifest(raw)
    if (
      manifest &&
      manifest.version !== 4 &&
      manifest.version === active.manifest.version &&
      connectorManifestId(manifest) === active.id &&
      preservesConnectorRepairContract(active.manifest, manifest) &&
      typeof dispatchId === 'string' &&
      typeof taskId === 'string' &&
      typeof commitHash === 'string' &&
      /^(?:[a-f\d]{40}|[a-f\d]{64})$/u.test(commitHash)
    ) {
      return { manifest, dispatchId, taskId, commit: commitHash }
    }
  }
  return null
}

export function readConnectorSchedulePause(db: Database, origin: string) {
  const row = db
    .prepare(
      'SELECT dispatchId, enabledAutomationIds FROM pegolottiConnectorSchedulePauses WHERE origin = ?'
    )
    .get(origin)
  if (typeof row?.dispatchId !== 'string' || typeof row.enabledAutomationIds !== 'string') {
    return null
  }
  const ids: unknown = JSON.parse(row.enabledAutomationIds)
  return Array.isArray(ids) && ids.every((id): id is string => typeof id === 'string')
    ? { dispatchId: row.dispatchId, automationIds: ids }
    : null
}
