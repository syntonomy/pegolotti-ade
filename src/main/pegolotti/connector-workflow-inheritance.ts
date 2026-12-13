import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorWorkflowStep } from './connector-workflow-plan'
import { rebindConnectorWorkflowOwner } from './connector-workflow-owner-rebind'

/**
 * Opens a supplier's new request on its previous dossier: the draft, discovery evidence and
 * fixture proof carry over, a reusable portal proof too, and an unverified cart lock stays.
 */
export function inheritConnectorWorkflow(
  previous: ConnectorWorkflowRecord,
  taskId: string,
  owner: ConnectorWorkflowOwner,
  now = Date.now()
): ConnectorWorkflowRecord {
  const record = structuredClone(previous)
  record.taskId = taskId
  record.revision = 0
  record.updatedAt = now
  delete record.recovery
  if (record.cartRecovery) {
    record.cartRecovery.taskId = taskId
  }
  rebindConnectorWorkflowOwner(record, owner)
  if (record.cartRecovery && record.cartRecovery.verifiedAt === undefined) {
    Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    })
  }
  return record
}
