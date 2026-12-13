import type { Translate } from '@/i18n/use-translate'
import type { PegolottiConnectorRequestOverview } from '../../../../shared/pegolotti-connector-requests'
import {
  connectorWorkflowWaitsForCoordinator,
  connectorWorkflowNeedsAppCorrection,
  connectorWorkflowHasNativeCartRecovery
} from '../../../../shared/pegolotti-connector-workflow'

export function pegolottiConnectorWorkflowPending(
  request: PegolottiConnectorRequestOverview
): boolean {
  return Boolean(
    request.workflow &&
    request.workflow.steps.some(
      (step) =>
        step.phase === 'importer' && step.state !== 'verified' && step.state !== 'unsupported'
    )
  )
}

export function pegolottiConnectorRequestState(
  request: PegolottiConnectorRequestOverview,
  t: Translate
): {
  label: string
  variant: 'outline' | 'secondary' | 'warning'
  needsAttention: boolean
  verified?: boolean
} {
  const labels = {
    pending: t('pegolotti.connectorRequests.pending', 'Waiting to start'),
    ready: t('pegolotti.connectorRequests.ready', 'Ready to start'),
    dispatched: t('pegolotti.connectorRequests.dispatched', 'In progress'),
    completed: t('pegolotti.connectorRequests.completed', 'Agent work completed'),
    failed: t('pegolotti.connectorRequests.failed', 'Failed'),
    blocked: t('pegolotti.connectorRequests.blocked', 'Blocked'),
    cancelled: t('pegolotti.connectorRequests.cancelled', 'Cancelled')
  }
  if (request.state === 'cancelled') {
    return { label: labels.cancelled, variant: 'outline', needsAttention: false }
  }
  const failed = request.state === 'failed' || request.state === 'blocked'
  if (connectorWorkflowHasNativeCartRecovery(request.workflow)) {
    return {
      label: t('pegolotti.connectorWorkflow.recovery.scheduled', 'Automatic recovery scheduled'),
      variant: 'secondary',
      needsAttention: false
    }
  }
  if (!failed && connectorWorkflowWaitsForCoordinator(request.workflow)) {
    return {
      label: t('pegolotti.connectorWorkflow.waitingCoordinator', 'Waiting for the coordinator'),
      variant: 'secondary',
      needsAttention: false
    }
  }
  if (connectorWorkflowNeedsAppCorrection(request.workflow)) {
    return {
      label: t('pegolotti.connectorWorkflow.appCorrection', 'Pegolotti needs a fix'),
      variant: 'warning',
      needsAttention: true
    }
  }
  if (request.workflow?.recovery?.state === 'blocked') {
    return {
      label: t('pegolotti.connectorRequests.blocked', 'Blocked'),
      variant: 'warning',
      needsAttention: true
    }
  }
  if (
    request.workflow?.recovery &&
    ['scheduled', 'running'].includes(request.workflow.recovery.state)
  ) {
    return {
      label: t('pegolotti.connectorWorkflow.recovering', 'Automatic recovery'),
      variant: 'secondary',
      needsAttention: false
    }
  }
  if (
    request.workflow?.recovery?.state === 'waiting-user' ||
    request.workflow?.steps.some((step) => step.state === 'waiting-user')
  ) {
    return {
      label: t('pegolotti.connectorWorkflow.waitingUser', 'Your action is required'),
      variant: 'warning',
      needsAttention: true
    }
  }
  if (request.activationPending) {
    return {
      label: t('pegolotti.suppliers.f47983e39304', 'Checking'),
      variant: 'secondary',
      needsAttention: false
    }
  }
  if (request.state === 'completed' && pegolottiConnectorWorkflowPending(request)) {
    const needsFix = request.workflow?.steps.some(
      (step) => step.phase === 'importer' && step.state === 'needs-fix'
    )
    return {
      label: needsFix
        ? t('pegolotti.connectorWorkflow.importFailed', 'Import needs attention')
        : t('pegolotti.connectorWorkflow.importRunning', 'Initial import in progress'),
      variant: needsFix ? 'warning' : 'secondary',
      needsAttention: Boolean(needsFix)
    }
  }
  return {
    label: labels[request.state],
    variant: failed ? 'warning' : request.state === 'dispatched' ? 'secondary' : 'outline',
    needsAttention:
      failed ||
      request.state === 'pending' ||
      request.state === 'ready' ||
      (request.state === 'dispatched' &&
        request.portalStatus !== 'connected' &&
        request.portalStatus !== 'opening')
  }
}
