import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { connectorWorkerWorkflowContext } from './pegolotti-codex-connector-workflow'
import {
  recordConnectorWorkflowObservation,
  recordConnectorWorkflowSource
} from '../pegolotti/connector-workflow-authoring'
import { readConnectorPortalStatus } from '../pegolotti/connector-portal-onboarding'
import { connectorSiteUrl } from '../pegolotti/connector-portal-origin-scope'
import { connectorObservedProgressCapabilities } from '../pegolotti/connector-progress-events'
import { connectorProgressRecord } from '../pegolotti/connector-progress-report'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'

type Scope = NonNullable<Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>>
const capabilityRoles: Record<string, ConnectorProgramRole> = {
  catalogue: 'catalogue',
  prices: 'catalogue',
  orders: 'orders',
  invoices: 'invoices',
  cart: 'cart',
  orderRequirements: 'orderConditions',
  offer: 'offer'
}

export async function checkpointConnectorPortalObservation(
  scope: Scope,
  origin: CodexStructuredDynamicToolOrigin,
  input: unknown,
  value: unknown,
  options: { authenticated?: true } = {}
): Promise<void> {
  const action = connectorProgressRecord(input)
  const result = connectorProgressRecord(value)
  if (scope.request.repair?.diagnosis || action?.sitePublic || !result || !scope.isCurrent()) {
    return
  }
  const proven = new Map<ConnectorProgramRole, 'verified' | 'unsupported'>()
  // An unverified session is the agent's to judge: only its own observations prove the account.
  if (
    (result.state === 'connected' || result.state === 'resume-failed') &&
    result.session !== 'unverified'
  ) {
    proven.set('account', 'verified')
  }
  for (const capability of connectorObservedProgressCapabilities(input, result)) {
    if (capability.phases.discovery !== 'verified' && capability.state !== 'unsupported') {
      continue
    }
    proven.set('account', 'verified')
    const role = capabilityRoles[capability.id]
    if (role) {
      proven.set(role, capability.state === 'unsupported' ? 'unsupported' : 'verified')
    }
  }
  const context = connectorWorkerWorkflowContext(scope, origin)
  const portal = readConnectorPortalStatus(scope.profileId, scope.request.taskId)
  const authenticated =
    options.authenticated || portal === 'connected' || portal === 'resume-failed'
  const source =
    !action?.script &&
    (typeof result.path === 'string'
      ? URL.parse(result.path.startsWith('/') ? scope.request.origin + result.path : result.path)
          ?.href
      : action?.pageRendue && typeof result.url === 'string'
        ? result.url
        : undefined)
  if (
    source &&
    authenticated &&
    result.status !== 'needs-login' &&
    connectorSiteUrl(source, scope.request.origin)
  ) {
    // A page whose address the workflow cannot key is still read: only its source record is skipped.
    await recordConnectorWorkflowSource({ ...context, sourceUrl: source, authenticated }).catch(
      (error: unknown) => {
        if (!(error instanceof Error) || error.message !== 'connector-workflow-source-unverified') {
          throw error
        }
      }
    )
  }
  const saved = await context.store.readWorkflow(context.taskId, context.origin)
  for (const [role, state] of proven) {
    if (!scope.isCurrent()) {
      throw new Error('connector-workflow-changed')
    }
    if (
      saved?.owner.dispatchId === scope.dispatchId &&
      saved.owner.sessionId === scope.workerSessionId &&
      saved.owner.fence === origin.fence &&
      saved.roles.some(
        (entry) =>
          entry.role === role &&
          entry.steps.some((step) => step.phase === 'decouvrir' && step.state === state)
      )
    ) {
      continue
    }
    await recordConnectorWorkflowObservation({ ...context, role, state })
  }
}
