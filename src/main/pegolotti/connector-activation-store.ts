import type Database from '../sqlite/sync-database'
import {
  hasOpenConnectorCartRecovery,
  readConnectorWorkflowRecord,
  readLatestConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
import {
  readNativeConnectorCandidate,
  saveNativeConnectorCandidate
} from './connector-native-candidate'
import { mkdirSync } from 'node:fs'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  pegolottiConnectorRecipeDiagnosticSchema,
  type PegolottiConnectorRecipeDiagnostic
} from '../../shared/pegolotti-connector-recipe-diagnostic'
import type {
  PegolottiConnectorReceipt,
  PegolottiConnectorRejection
} from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiActiveConnectorVersion } from '../../shared/pegolotti-connector-lifecycle'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import {
  connectorDeliveryManifestSchema,
  type ConnectorDeliveryManifest
} from './connector-delivery-manifest'
import {
  activatedReceipt,
  connectorActivationRejection,
  readActiveConnectorDelivery,
  readConnectorReceipt,
  type ActivatedPegolottiConnector,
  type ActiveConnectorDelivery,
  type ConnectorActivationProof
} from './connector-activation-record'
import {
  readConnectorDocumentRecoveries,
  recordConnectorDocumentRecoveries
} from './connector-document-recoveries'
import {
  connectorActivationSchema,
  connectorDeliveriesTable as deliveriesTable,
  connectorRegistryPath,
  connectorSchedulePausesTable,
  ensureConnectorReceiptColumns,
  withRegistryTable
} from './connector-activation-schema'
import type { SupplierDocumentOperation } from './supplier-adapter'
import { archiveReplacedConnectorDelivery } from './connector-catalogue-revision'
import {
  archiveConnectorDelivery,
  archivedConnectorIdentities,
  readConnectorSchedulePause,
  readPreviousConnectorDelivery
} from './connector-retirement'

export type { ActivatedPegolottiConnector } from './connector-activation-record'

type ConnectorCandidate = {
  taskId: string
  dispatchId: string
  commit: string
  replacesDispatchId?: string
  documentRecovery?: SupplierDocumentOperation
}

function activeConnectorDeliveries(db: Database): ActiveConnectorDelivery[] {
  const recoveries = readConnectorDocumentRecoveries(db)
  return db
    .prepare(`SELECT active.*,
      (SELECT COUNT(*) FROM pegolottiConnectorDeliveries AS archived
       WHERE archived.origin = active.origin AND archived.status = 'archived') AS revision
      FROM pegolottiConnectorDeliveries AS active WHERE active.status = 'activated'
      ORDER BY active.origin`)
    .all()
    .flatMap((row) => {
      const delivery = readActiveConnectorDelivery(row, recoveries(String(row.dispatchId)))
      return delivery ? [delivery] : []
    })
}

export class PegolottiConnectorActivationStore {
  private readonly path: string

  constructor(private readonly profileDirectory: string) {
    this.path = connectorRegistryPath(profileDirectory)
  }

  stageNativeCandidate(input: Parameters<typeof saveNativeConnectorCandidate>[1]): string {
    return saveNativeConnectorCandidate(this.profileDirectory, input)
  }

  nativeCandidate(dispatchId: string) {
    return readNativeConnectorCandidate(this.profileDirectory, dispatchId)
  }

  readWorkflow(taskId: string, origin: string) {
    return readConnectorWorkflowRecord(this.profileDirectory, taskId, origin)
  }

  readLatestWorkflow(origin: string, excludedTaskId: string) {
    return readLatestConnectorWorkflowRecord(this.profileDirectory, origin, excludedTaskId)
  }

  hasOpenCartRecovery(origin: string) {
    return hasOpenConnectorCartRecovery(this.profileDirectory, origin)
  }

  saveWorkflow(
    record: Parameters<typeof saveConnectorWorkflowRecord>[1],
    expectedRevision: number
  ) {
    return saveConnectorWorkflowRecord(this.profileDirectory, record, expectedRevision)
  }

  activated(): ActivatedPegolottiConnector[] {
    return readActivatedPegolottiConnectors(this.profileDirectory)
  }

  read(dispatchId: string): PegolottiConnectorReceipt | null {
    return withRegistryTable<PegolottiConnectorReceipt | null>(
      this.path,
      deliveriesTable,
      null,
      (db) =>
        readConnectorReceipt(
          db
            .prepare('SELECT * FROM pegolottiConnectorDeliveries WHERE dispatchId = ?')
            .get(dispatchId)
        )
    )
  }

  activeDelivery(id: PegolottiLiveSupplierId): ActiveConnectorDelivery | null {
    return withRegistryTable<ActiveConnectorDelivery | null>(
      this.path,
      deliveriesTable,
      null,
      (db) => activeConnectorDeliveries(db).find((delivery) => delivery.id === id) ?? null
    )
  }

  archived() {
    return withRegistryTable<ReturnType<typeof archivedConnectorIdentities>>(
      this.path,
      deliveriesTable,
      [],
      archivedConnectorIdentities
    )
  }

  archiveOrigin(
    origin: string,
    expected: PegolottiActiveConnectorVersion,
    enabledAutomationIds: readonly string[] = []
  ): boolean {
    return withRegistryTable<boolean>(
      this.path,
      deliveriesTable,
      false,
      (db) => archiveConnectorDelivery(db, origin, expected, enabledAutomationIds),
      false
    )
  }

  previousDelivery(active: ActiveConnectorDelivery) {
    return withRegistryTable(this.path, deliveriesTable, null, (db) =>
      readPreviousConnectorDelivery(db, active)
    )
  }

  readSchedulePause(origin: string) {
    const read = (db: Database) => readConnectorSchedulePause(db, origin)
    return withRegistryTable(this.path, connectorSchedulePausesTable, null, read)
  }

  completeScheduleResume(origin: string, dispatchId: string): void {
    withRegistryTable<void>(
      this.path,
      connectorSchedulePausesTable,
      undefined,
      (db) => {
        db.prepare(
          'DELETE FROM pegolottiConnectorSchedulePauses WHERE origin = ? AND dispatchId = ?'
        ).run(origin, dispatchId)
      },
      false
    )
  }

  revisionForOrigin(origin: string): number {
    return withRegistryTable<number>(this.path, deliveriesTable, 0, (db) =>
      Number(
        db
          .prepare(
            "SELECT COUNT(*) AS revision FROM pegolottiConnectorDeliveries WHERE origin = ? AND status = 'archived'"
          )
          .get(origin)?.revision ?? 0
      )
    )
  }

  complete(
    candidate: ConnectorCandidate,
    result: ConnectorDeliveryManifest | PegolottiConnectorRejection,
    proof?: ConnectorActivationProof,
    diagnostic?: PegolottiConnectorRecipeDiagnostic
  ): PegolottiConnectorReceipt {
    mkdirSync(this.profileDirectory, { recursive: true, mode: 0o700 })
    return withPegolottiRequestDatabase(this.path, { timeout: 1000 }, (db) => {
      try {
        db.exec(connectorActivationSchema)
        db.exec('BEGIN IMMEDIATE')
        const prior = readConnectorReceipt(
          db
            .prepare('SELECT * FROM pegolottiConnectorDeliveries WHERE dispatchId = ?')
            .get(candidate.dispatchId)
        )
        if (prior) {
          return prior
        }
        const manifest =
          typeof result === 'string' ? null : connectorDeliveryManifestSchema.parse(result)
        const active =
          manifest &&
          db
            .prepare(`SELECT dispatchId FROM pegolottiConnectorDeliveries
            WHERE origin = ? AND status = 'activated'`)
            .get(manifest.origin)
        const staleReplacement =
          candidate.replacesDispatchId && active?.dispatchId !== candidate.replacesDispatchId
        const reason =
          typeof result === 'string'
            ? result
            : (connectorActivationRejection(result, candidate, proof) ??
              (staleReplacement
                ? 'replacement-stale'
                : active && !candidate.replacesDispatchId
                  ? 'origin-conflict'
                  : null))
        ensureConnectorReceiptColumns(db)
        const catalogueRevision =
          !reason && candidate.replacesDispatchId
            ? archiveReplacedConnectorDelivery(db, candidate.replacesDispatchId, manifest!)
            : null
        const failure =
          reason && diagnostic
            ? pegolottiConnectorRecipeDiagnosticSchema.parse(diagnostic)
            : undefined
        db.prepare(`INSERT INTO pegolottiConnectorDeliveries
        (dispatchId, taskId, commitHash, status, reason, origin, manifest, recipeProof, diagnostic,
          activatedAt, catalogueRevision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          candidate.dispatchId,
          candidate.taskId,
          candidate.commit,
          reason ? 'rejected' : 'activated',
          reason,
          reason ? null : manifest!.origin,
          reason ? null : JSON.stringify(manifest),
          reason || !proof ? null : JSON.stringify(proof),
          failure ? JSON.stringify(failure) : null,
          reason ? null : new Date().toISOString(),
          catalogueRevision
        )
        if (!reason && candidate.replacesDispatchId) {
          recordConnectorDocumentRecoveries(
            db,
            candidate.dispatchId,
            candidate.replacesDispatchId,
            candidate.documentRecovery
          )
        }
        db.exec('COMMIT')
        return reason
          ? { status: 'rejected', reason, ...(failure && { diagnostic: failure }) }
          : activatedReceipt(manifest!, candidate.commit, proof)
      } finally {
        if (db.isTransaction) {
          db.exec('ROLLBACK')
        }
      }
    })
  }
}

export function readActivatedPegolottiConnectors(
  profileDirectory: string
): ActivatedPegolottiConnector[] {
  return withRegistryTable<ActivatedPegolottiConnector[]>(
    connectorRegistryPath(profileDirectory),
    deliveriesTable,
    [],
    (db) =>
      activeConnectorDeliveries(db).map(
        ({ dispatchId: _dispatch, commit: _commit, activatedAt: _at, ...entry }) => entry
      )
  )
}
