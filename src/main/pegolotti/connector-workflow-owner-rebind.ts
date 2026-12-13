import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import { connectorManifestOrderEntry } from './connector-ordering-capability'
import { invalidateConnectorCartReview } from './connector-cart-qualification'
import { connectorWorkflowStep, refreshConnectorWorkflowPlan } from './connector-workflow-plan'
import { connectorWorkflowPortalProofReusable } from './connector-workflow-portal-proof'

/** Hands a dossier to a new agent session; only a reusable portal proof survives the change. */
export function rebindConnectorWorkflowOwner(
  record: ConnectorWorkflowRecord,
  owner: ConnectorWorkflowOwner,
  now = Date.now()
): void {
  if (
    record.owner.dispatchId === owner.dispatchId &&
    record.owner.sessionId === owner.sessionId &&
    record.owner.fence === owner.fence
  ) {
    return
  }
  const portal = connectorWorkflowStep(record, 'recette-portail')
  let interruptedCart =
    portal.state === 'waiting-user' && portal.diagnosticCode === 'cart-restoration-unverified'
  if (portal.state === 'running' && record.cartProbeStarted !== false) {
    try {
      const draft = connectorDeliveryManifestSchema.safeParse(
        JSON.parse(record.draft?.manifest ?? 'null')
      )
      interruptedCart = draft.success && connectorManifestOrderEntry(draft.data) !== 'unavailable'
    } catch {
      interruptedCart = record.roles.some((role) => role.role === 'cart')
    }
  }
  const keptPortal = !interruptedCart && connectorWorkflowPortalProofReusable(record, now)
  record.owner = owner
  invalidateConnectorCartReview(record)
  delete record.cartProbeStarted
  if (!keptPortal) {
    delete record.portal
  }
  for (const step of [...record.steps, ...record.roles.flatMap((entry) => entry.steps)]) {
    if (step.phase === 'recette-fictive' && step.state === 'running') {
      Object.assign(step, { state: 'ready', blockedBy: [] })
    }
    if (
      ['recette-portail', 'activer', 'importer'].includes(step.phase) &&
      step.state !== 'unsupported' &&
      !(keptPortal && step.phase === 'recette-portail')
    ) {
      step.state = 'locked'
      step.blockedBy = [
        step.phase === 'recette-portail'
          ? 'recette-fictive'
          : step.phase === 'activer'
            ? 'recette-portail'
            : 'activer'
      ]
      delete step.proofKind
      delete step.diagnosticCode
    }
  }
  if (interruptedCart) {
    Object.assign(portal, {
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    })
  }
  refreshConnectorWorkflowPlan(record)
}
