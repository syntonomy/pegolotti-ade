import { z } from 'zod'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import { pegolottiInvoiceDelegationRef } from '../../shared/pegolotti-invoice-delegation-link'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { PegolottiNativeDelegationAssignment } from './pegolotti-native-delegation'
import { readBoundSupplierAccount } from './supplier-account-binding'

const sessionId = z.custom<OrcaSessionId>(
  (value) => typeof value === 'string' && isOrcaSessionId(value)
)
const assignmentSchema = pegolottiInvoiceDelegationRef.extend({
  marker: z.string().min(1).max(240),
  operationId: z.string().regex(/^\d{13,15}-[a-f0-9]{32}$/),
  senderBotId: z.string().min(1).max(160),
  senderSessionId: sessionId,
  coordinatorSessionId: sessionId,
  recipientBotId: z.string().min(1).max(160),
  recipientRootSessionId: sessionId,
  recipientSessionId: sessionId,
  recipientWorktreeId: z.string().min(1).max(384),
  supplierId: pegolottiLiveSupplierIdSchema
})

function initializeInvoiceDelegationAssignments(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS supplierInvoiceDelegationAssignments (
    profileId TEXT NOT NULL,
    dispatchId TEXT NOT NULL,
    supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    accountKey TEXT,
    assignment TEXT NOT NULL,
    PRIMARY KEY(profileId, dispatchId)
  )`)
}

type InvoiceDelegationRef = z.infer<typeof pegolottiInvoiceDelegationRef>

export type StoredInvoiceDelegation = z.infer<typeof assignmentSchema> & {
  accountKey: string | null
}

function decodeAssignment(
  row: Record<string, unknown> | undefined
): StoredInvoiceDelegation | null {
  if (
    !row ||
    typeof row.assignment !== 'string' ||
    (row.accountKey !== null && typeof row.accountKey !== 'string')
  ) {
    return null
  }
  const assignment = assignmentSchema.parse(JSON.parse(row.assignment))
  return assignment.supplierId === row.supplierId &&
    assignment.profileId === row.profileId &&
    assignment.dispatchId === row.dispatchId
    ? { ...assignment, accountKey: row.accountKey }
    : null
}

export function supplierInvoiceDelegationAssignments(
  withDatabase: <T>(fn: (db: Database) => T) => T
) {
  return {
    initialize: initializeInvoiceDelegationAssignments,
    record(
      supplierId: PegolottiLiveSupplierId,
      assignment: PegolottiNativeDelegationAssignment
    ): boolean {
      const validated = assignmentSchema.parse({ ...assignment, supplierId })
      const { profileId, dispatchId } = validated
      const document = JSON.stringify(validated)
      return withDatabase((db) => {
        const written = db
          .prepare(`INSERT INTO supplierInvoiceDelegationAssignments(profileId,dispatchId,supplierId,accountKey,assignment)
          VALUES(?,?,?,(SELECT accountKey FROM supplierAccounts WHERE supplierId = ?),?)
          ON CONFLICT(profileId,dispatchId) DO NOTHING`)
          .run(profileId, dispatchId, supplierId, supplierId, document)
        const row = db
          .prepare(`SELECT assignment FROM supplierInvoiceDelegationAssignments
          WHERE profileId = ? AND dispatchId = ? AND supplierId = ? AND accountKey IS
            (SELECT accountKey FROM supplierAccounts WHERE supplierId = ?)`)
          .get(profileId, dispatchId, supplierId, supplierId)
        if (row?.assignment !== document) {
          throw new Error('La preuve d’affectation ne correspond plus à cette tâche.')
        }
        return written.changes !== 0
      })
    },
    read(ref: InvoiceDelegationRef): StoredInvoiceDelegation | null {
      return withDatabase((db) => {
        const row = db
          .prepare(`SELECT profileId, dispatchId, supplierId, accountKey, assignment FROM supplierInvoiceDelegationAssignments
          WHERE profileId = ? AND dispatchId = ?`)
          .get(ref.profileId, ref.dispatchId)
        const assignment = decodeAssignment(row)
        return assignment?.runId === ref.runId &&
          assignment.taskId === ref.taskId &&
          (readBoundSupplierAccount(db, assignment.supplierId) ?? null) === assignment.accountKey
          ? assignment
          : null
      })
    },
    latest(profileId: string): StoredInvoiceDelegation | null {
      return withDatabase((db) =>
        decodeAssignment(
          db
            .prepare(`
        SELECT receipt.profileId, receipt.dispatchId, receipt.supplierId, receipt.accountKey, receipt.assignment
        FROM supplierInvoiceDelegationAssignments AS receipt
        LEFT JOIN supplierAccounts AS account ON account.supplierId = receipt.supplierId
        WHERE receipt.profileId = ? AND receipt.accountKey IS account.accountKey
        ORDER BY receipt.rowid DESC LIMIT 1
      `)
            .get(profileId)
        )
      )
    }
  }
}
